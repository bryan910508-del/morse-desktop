// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { createHash } from 'node:crypto'
import { safeStorage } from 'electron'
import { mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { identifier, object } from '../../shared/validation'
import { AuthenticationFailure, maxEarlierScopes, type SavedCredential } from './contracts'
import { rotationRecord, type RefusedMark, type Rotation } from './backup-code-rotation'
import type { EndingSession } from './session-enders'

function decodeCredential(value: unknown): SavedCredential {
  const record = object(value)
  const profile = object(record.profile)
  if (record.version !== 1 || typeof record.refreshToken !== 'string' || !record.refreshToken || record.refreshToken.length > 16384 ||
      !Number.isSafeInteger(record.authTime) || Number(record.authTime) <= 0 ||
      typeof profile.userId !== 'string' || typeof profile.displayName !== 'string' || profile.displayName.length > 512 || profile.userId.length > 160) {
    throw new AuthenticationFailure('storage')
  }
  const earlierScopes = (Array.isArray(record.earlierScopes) ? record.earlierScopes : []).filter((scope): scope is string => typeof scope === 'string' && /^[^:]{1,200}:\d{1,16}$/.test(scope)).slice(0, maxEarlierScopes)
  return { version: 1, profile: { uid: identifier(profile.uid), userId: profile.userId, displayName: profile.displayName },
    sessionId: identifier(record.sessionId), refreshToken: record.refreshToken, authTime: Number(record.authTime),
    // How this device signed in, sent with every session start (contracts.ts SavedCredential.provider) — all three kinds.
    ...(record.provider === 'apple.com' || record.provider === 'google.com' || record.provider === 'qr' ? { provider: record.provider } : {}),
    ...(earlierScopes.length ? { earlierScopes } : {}) }
}
// #579: a recovery code shown in its box and not yet said to be written down (BackupCodeBox): `previous` and `expired` as the
// change's own answer (model.ts BackupCodeChange), `userId` for an account just made, which may not be on this device yet.
// `unsure` (#830): kept before the server was asked for the account; until it answers, nobody knows whether there is one, nor its uid.
export interface ShownCode { uid: string; code: string; userId?: string; previous?: string; expired?: boolean; unsure?: boolean }
function shownList(value: unknown): ShownCode[] {
  const code = (item: unknown): item is string => typeof item === 'string' && /^[A-Z0-9-]{1,64}$/.test(item)
  return (Array.isArray(value) ? value : []).flatMap((raw): ShownCode[] => {
    if (!raw || typeof raw !== 'object') return []
    const item = raw as Record<string, unknown>
    if (typeof item.uid !== 'string' || !uidPattern.test(item.uid) || !code(item.code)) return []
    return [{ uid: item.uid, code: item.code, ...(typeof item.userId === 'string' && item.userId.length <= 160 ? { userId: item.userId } : {}),
      ...(code(item.previous) ? { previous: item.previous } : {}), ...(item.expired === true ? { expired: true } : {}), ...(item.unsure === true ? { unsure: true } : {}) }]
  }).slice(-16)
}
// Contract 697: the mark of a kept code the server refused, and which code it was by its digest.
const codeDigest = (code: string): string => createHash('sha256').update(code).digest('hex')
function refusedList(value: unknown): (RefusedMark & { code: string })[] {
  return (Array.isArray(value) ? value : []).flatMap((raw): (RefusedMark & { code: string })[] => {
    if (!raw || typeof raw !== 'object') return []
    const { code, answer, at } = raw as Record<string, unknown>
    if (typeof code !== 'string' || !/^[a-f0-9]{64}$/.test(code) || (answer !== 'wrong-code' && answer !== 'not-configured') || !Number.isSafeInteger(at) || Number(at) <= 0) return []
    return [{ code, answer, at: Number(at) }]
  }).slice(0, 1)
}
// The stored list of sessions to end: well-formed entries only, at most 64 (the oldest go first).
export function endingList(value: unknown): EndingSession[] {
  if (!Array.isArray(value)) return []
  const list: EndingSession[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const { uid, sessionId, refreshToken, authTime } = item as Record<string, unknown>
    if (typeof uid !== 'string' || !uidPattern.test(uid) || typeof sessionId !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(sessionId) ||
        typeof refreshToken !== 'string' || !refreshToken || refreshToken.length > 16384 || !Number.isSafeInteger(authTime) || Number(authTime) <= 0) continue
    if (list.some(entry => entry.sessionId === sessionId)) continue
    list.push({ uid, sessionId, refreshToken, authTime: Number(authTime) })
  }
  return list.slice(-64)
}
interface AccountIndex { version: 1; order: string[]; active: string | null; unread?: true }
// The keychain does not answer at this moment (Electron: «safeStorage.decryptStringAsync is temporarily unavailable. Please try again.»): what is
// sealed is as good as before, and is asked for again. Anything else it says of a record is that record's own damage.
const notNow = (error: unknown): boolean => error instanceof Error && /temporarily unavailable/i.test(error.message)
const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT'
const uidPattern = /^[A-Za-z0-9_-]{1,160}$/

// Main::Domain keeps each account's own credential: one encrypted file per account. The
// index holds only the account order and the account shown last. The single file of earlier
// versions becomes the first account the first time the vault is used.
export class CredentialVault {
  private tail: Promise<unknown> = Promise.resolve()
  private migrated = false
  private readonly legacy: string
  private readonly accounts: string
  private readonly indexFile: string
  private readonly codes: string
  private readonly rotations: string
  private readonly ending: string
  private readonly shown: string
  constructor(private readonly directory: string) {
    this.legacy = join(directory, 'desktop-credential.bin'); this.accounts = join(directory, 'accounts'); this.indexFile = join(directory, 'accounts.json')
    this.codes = join(directory, 'backup-codes')
    this.rotations = join(directory, 'backup-code-rotations')
    this.ending = join(directory, 'ending-sessions.bin')
    this.shown = join(directory, 'shown-codes.bin')
  }

  private async requireEncryption(): Promise<void> {
    if (!['darwin', 'win32'].includes(process.platform) || !await safeStorage.isAsyncEncryptionAvailable()) {
      throw new AuthenticationFailure('storage')
    }
  }
  private ordered<T>(operation: () => Promise<T>): Promise<T> {
    const task = this.tail.then(operation)
    this.tail = task.catch(() => {})
    return task
  }
  get location(): string { return this.directory }
  async ready(): Promise<void> { await this.requireEncryption() }
  private file(uid: string): string { return join(this.accounts, `${identifier(uid)}.bin`) }
  private async readIndex(): Promise<AccountIndex> {
    let contents: string
    // One that is there and cannot be read now is not written anew (writeIndex).
    try { contents = await readFile(this.indexFile, 'utf8') } catch (error) { return { version: 1, order: [], active: null, ...(missing(error) ? {} : { unread: true as const }) } }
    try {
      const raw = object(JSON.parse(contents))
      const order = Array.isArray(raw.order) ? [...new Set(raw.order.filter((value): value is string => typeof value === 'string' && uidPattern.test(value)))] : []
      return { version: 1, order, active: typeof raw.active === 'string' && order.includes(raw.active) ? raw.active : null }
    } catch { return { version: 1, order: [], active: null } }
  }
  private async writeIndex(index: AccountIndex): Promise<void> {
    if (index.unread) return
    try {
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      const pending = `${this.indexFile}.pending`, file = await open(pending, 'w', 0o600)
      try { await file.writeFile(JSON.stringify(index)); await file.sync() } finally { await file.close() }
      await rename(pending, this.indexFile)
    } catch { /* The order is a convenience; credentials stay authoritative. */ }
  }
  private async decrypt(path: string): Promise<SavedCredential | null> {
    let encrypted: Buffer
    try { encrypted = await readFile(path) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw new AuthenticationFailure('storage')
    }
    try {
      // No encryption on this computer at all is the computer's storage ('storage'); a record that does not open with it
      // is this record's (review 11-21 23:1x: 'vault-unreadable' — removed and signed in anew, not tried again).
      try { await this.requireEncryption() } catch { throw new AuthenticationFailure('storage') }
      let credential: SavedCredential, reencrypt: boolean
      try {
        if (encrypted.byteLength > 131072) throw new Error('too large')
        const decoded = await safeStorage.decryptStringAsync(encrypted)
        credential = decodeCredential(JSON.parse(decoded.result)); reencrypt = decoded.shouldReEncrypt
      } catch (error) { throw new AuthenticationFailure(notNow(error) ? 'storage' : 'vault-unreadable') }
      // It opened: sealing it anew waits for the next write (#587, a full disk).
      if (reencrypt) await this.writeNow(credential).catch(() => {})
      return credential
    } finally { encrypted.fill(0) }
  }
  private async migrate(): Promise<void> {
    if (this.migrated) return
    this.migrated = true
    const legacy = await this.decrypt(this.legacy).catch(() => null)
    if (!legacy) return
    await this.writeNow(legacy)
    const index = await this.readIndex()
    if (!index.order.includes(legacy.profile.uid)) index.order.unshift(legacy.profile.uid)
    index.active ??= legacy.profile.uid
    await this.writeIndex(index)
    for (const file of [this.legacy, `${this.legacy}.pending`]) await unlink(file).catch(() => {})
  }
  private async present(): Promise<string[]> {
    const index = await this.readIndex()
    const files = (await readdir(this.accounts).catch(() => [] as string[])).filter(name => name.endsWith('.bin')).map(name => name.slice(0, -4)).filter(uid => uidPattern.test(uid))
    return [...index.order.filter(uid => files.includes(uid)), ...files.filter(uid => !index.order.includes(uid))]
  }
  list(): Promise<string[]> { return this.ordered(async () => { await this.migrate(); return this.present() }) }
  active(): Promise<string | null> { return this.ordered(async () => { await this.migrate(); return (await this.readIndex()).active }) }
  setActive(uid: string): Promise<void> {
    return this.ordered(async () => {
      const index = await this.readIndex()
      if (!index.order.includes(uid)) index.order.push(identifier(uid))
      index.active = uid
      await this.writeIndex(index)
    }).catch(() => {})
  }
  read(uid: string): Promise<SavedCredential | null> {
    return this.ordered(async () => {
      await this.migrate()
      const credential = await this.decrypt(this.file(uid))
      if (credential && credential.profile.uid !== uid) throw new AuthenticationFailure('storage')
      return credential
    })
  }
  save(credential: SavedCredential): Promise<void> {
    return this.ordered(async () => {
      await this.migrate()
      const value = decodeCredential(credential)
      await this.writeNow(value)
      const index = await this.readIndex()
      if (!index.order.includes(value.profile.uid)) { index.order.push(value.profile.uid); await this.writeIndex(index) }
    })
  }
  private async writeNow(credential: SavedCredential): Promise<void> {
    try {
      await this.requireEncryption()
      await mkdir(this.accounts, { recursive: true, mode: 0o700 })
      const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(credential))
      try {
        const target = this.file(credential.profile.uid), pending = `${target}.pending`
        const file = await open(pending, 'w', 0o600)
        try { await file.writeFile(encrypted); await file.sync() }
        finally { await file.close() }
        await rename(pending, target)
      } finally { encrypted.fill(0) }
    } catch { throw new AuthenticationFailure('storage') }
  }
  // iOS SavedAccount.backupCode: the recovery code made on this device for an Apple sign-up, which is never
  // shown then, stays with the account's login so a new code can be made from settings.
  saveBackupCode(uid: string, code: string): Promise<void> {
    return this.ordered(async () => {
      if (!/^[A-Z0-9-]{1,64}$/.test(code)) throw new AuthenticationFailure('storage')
      try {
        await this.requireEncryption()
        await mkdir(this.codes, { recursive: true, mode: 0o700 })
        const encrypted = await safeStorage.encryptStringAsync(code)
        try {
          const target = join(this.codes, `${identifier(uid)}.bin`), pending = `${target}.pending`
          const file = await open(pending, 'w', 0o600)
          try { await file.writeFile(encrypted); await file.sync() }
          finally { await file.close() }
          await rename(pending, target)
        } finally { encrypted.fill(0) }
      } catch { throw new AuthenticationFailure('storage') }
      await this.writeList(this.refusedMark(uid), []).catch(() => {})
    })
  }
  backupCode(uid: string): Promise<string | null> { return this.ordered(() => this.keptCode(uid)) }
  private async keptCode(uid: string): Promise<string | null> {
    let encrypted: Buffer
    try { encrypted = await readFile(join(this.codes, `${identifier(uid)}.bin`)) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw new AuthenticationFailure('storage') }
    try {
      await this.requireEncryption()
      const code = (await safeStorage.decryptStringAsync(encrypted)).result
      return /^[A-Z0-9-]{1,64}$/.test(code) ? code : null
    } catch { throw new AuthenticationFailure('storage') }
    finally { encrypted.fill(0) }
  }
  // Contract 697 §3 · §7: the server refused the kept code. The code's own file stays as it is — the only copy, and what a version up to
  // 0.241.61 reads — and the mark lies beside it, tied to that code: another code kept since, by any version, has none.
  private refusedMark(uid: string): string { return join(this.codes, `${identifier(uid)}.refused.bin`) }
  refuseBackupCode(uid: string, code: string, mark: RefusedMark): Promise<void> {
    return this.ordered(async () => {
      if (await this.keptCode(uid) !== code) return
      await this.writeList(this.refusedMark(uid), refusedList([{ ...mark, code: codeDigest(code) }]))
    })
  }
  backupCodeRefused(uid: string): Promise<RefusedMark | null> {
    return this.ordered(async () => {
      const [mark] = await this.readList(this.refusedMark(uid), refusedList)
      if (!mark) return null
      const kept = await this.keptCode(uid)
      return kept !== null && codeDigest(kept) === mark.code ? { answer: mark.answer, at: mark.at } : null
    })
  }
  // A3 §4: a recovery code change on its way — the code it proves ownership with and the new one — kept encrypted from
  // the moment the new code is made until the server answers, so it can be sent again after a restart and neither code
  // is lost meanwhile. One per account. A change made by the account's identity has no old code (A3 §9, byProvider).
  savePendingRotation(uid: string, rotation: Rotation): Promise<void> {
    return this.ordered(async () => {
      const record = rotationRecord(rotation)
      if (!record) throw new AuthenticationFailure('storage')
      try {
        await this.requireEncryption()
        await mkdir(this.rotations, { recursive: true, mode: 0o700 })
        const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(record))
        try {
          const target = join(this.rotations, `${identifier(uid)}.bin`), pending = `${target}.pending`
          const file = await open(pending, 'w', 0o600)
          try { await file.writeFile(encrypted); await file.sync() }
          finally { await file.close() }
          await rename(pending, target)
        } finally { encrypted.fill(0) }
      } catch { throw new AuthenticationFailure('storage') }
    })
  }
  pendingRotation(uid: string): Promise<Rotation | null> {
    return this.ordered(async () => {
      let encrypted: Buffer
      try { encrypted = await readFile(join(this.rotations, `${identifier(uid)}.bin`)) }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw new AuthenticationFailure('storage') }
      try {
        await this.requireEncryption()
        return rotationRecord(JSON.parse((await safeStorage.decryptStringAsync(encrypted)).result))
      } catch { throw new AuthenticationFailure('storage') }
      finally { encrypted.fill(0) }
    })
  }
  clearPendingRotation(uid: string): Promise<void> {
    return this.ordered(async () => {
      const target = join(this.rotations, `${identifier(uid)}.bin`)
      for (const file of [target, `${target}.pending`]) {
        try { await unlink(file) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new AuthenticationFailure('storage') }
      }
    })
  }
  // auth/session-enders.ts: sessions this device still has to end, each with its own credential (tdesktop writes its
  // keys to destroy with the others). Not an account: nothing here is ever restored. Damaged reads as none.
  endingSessions(): Promise<EndingSession[]> { return this.ordered(() => this.readList(this.ending, endingList)) }
  saveEndingSessions(list: EndingSession[]): Promise<void> { return this.ordered(() => this.writeList(this.ending, endingList(list))) }
  // #579: kept from before the server is asked until the person presses the box's button (dropShown), so a lock, another account
  // or a quit in between does not take the only copy. One per account: a newer code replaces it.
  shownCodes(): Promise<ShownCode[]> { return this.ordered(() => this.readList(this.shown, shownList)) }
  keepShown(entry: ShownCode): Promise<void> {
    return this.ordered(async () => {
      const [value] = shownList([entry])
      if (!value) throw new AuthenticationFailure('storage')
      await this.writeList(this.shown, [...(await this.readList(this.shown, shownList)).filter(item => item.uid !== value.uid), value])
    })
  }
  dropShown(leaves: (entry: ShownCode) => boolean): Promise<void> { return this.ordered(() => this.dropShownNow(leaves)) }
  private async dropShownNow(leaves: (entry: ShownCode) => boolean): Promise<void> {
    const list = await this.readList(this.shown, shownList), left = list.filter(item => !leaves(item))
    if (left.length !== list.length) await this.writeList(this.shown, left)
  }
  private async readList<T>(path: string, checked: (value: unknown) => T[]): Promise<T[]> {
    let encrypted: Buffer
    try { encrypted = await readFile(path) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw new AuthenticationFailure('storage') }
    // Its writers write the whole list again: one that cannot be read now must not be taken for an empty one. Only a damaged one is none.
    try {
      await this.requireEncryption()
      return checked(JSON.parse((await safeStorage.decryptStringAsync(encrypted)).result))
    } catch (error) { if (error instanceof AuthenticationFailure || notNow(error)) throw new AuthenticationFailure('storage'); return [] }
    finally { encrypted.fill(0) }
  }
  private async writeList(path: string, value: readonly unknown[]): Promise<void> {
    try {
      if (!value.length) {
        for (const file of [path, `${path}.pending`]) {
          try { await unlink(file) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
        }
        return
      }
      await this.requireEncryption()
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(value))
      try {
        const pending = `${path}.pending`, file = await open(pending, 'w', 0o600)
        try { await file.writeFile(encrypted); await file.sync() }
        finally { await file.close() }
        await rename(pending, path)
      } finally { encrypted.fill(0) }
    } catch { throw new AuthenticationFailure('storage') }
  }
  // `keepShownCode`: an account just made whose first connection was stopped — its sign-in leaves this device, its code does not.
  remove(uid: string, keepShownCode = false): Promise<void> {
    return this.ordered(async () => {
      if (!keepShownCode) await this.dropShownNow(item => item.uid === uid).catch(() => {})
      // Delete both encrypted records and a kept recovery code; a leftover pending file is never restored.
      const target = this.file(uid), code = join(this.codes, `${identifier(uid)}.bin`), rotation = join(this.rotations, `${identifier(uid)}.bin`)
      const refused = this.refusedMark(uid)
      for (const file of [target, `${target}.pending`, code, `${code}.pending`, refused, `${refused}.pending`, rotation, `${rotation}.pending`]) {
        try { await unlink(file) }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new AuthenticationFailure('storage') }
      }
      const index = await this.readIndex()
      index.order = index.order.filter(value => value !== uid)
      if (index.active === uid) index.active = index.order[0] ?? null
      await this.writeIndex(index)
    })
  }
  async flush(): Promise<void> { await this.tail }
}
