// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { safeStorage } from 'electron'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { uptime } from 'node:os'
import { autoLockChoices, type AppLockSnapshot, type PasscodeResult } from '../../shared/app-lock'
import { tr } from '../../shared/i18n'

// badTries · nextTryAt (review 11-30 15:3x): the wrong passcodes in a row and when the next try may come, kept here so a
// restart does not give the tries back; a record written before them has none.
// waitBootAt · waitMs (release security pass 12-01, review 20:3x): when the wait began on the machine's own clock (os.uptime,
// ms) and how long it is, so a restart counts what is left on that clock, not on the wall clock someone can set.
interface Stored { version: 1; salt: string; hash: string; autoLock: number; systemUnlock: boolean; badTries?: number; nextTryAt?: number; waitBootAt?: number; waitMs?: number }
// core_settings.h: _autoLock = 3600.
const defaultAutoLock = 3600

function derive(passcode: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(passcode, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)))
}

// Core::Application local passcode for this installation. Only a scrypt hash is kept, in
// OS-encrypted storage. The lock hides the window and blocks its data requests, and, as Telegram Desktop's
// Domain::setPasscode, the passcode also wraps the key of the local databases (local-data-key.ts protect), so the
// account stores open only with it.

// Review 11-30 15:3x (security map): iOS's PINLockoutManager (PINLockoutManager.swift:13-21 · :56-71) — every fifth wrong
// passcode in a row waits 1 minute, then 5, then 15, then an hour; the tries between go at once. Milliseconds, 0 for none.
const passcodeWaits = [60_000, 300_000, 900_000, 3_600_000]
export function passcodeWait(badTries: number): number {
  if (badTries < 5 || badTries % 5 !== 0) return 0
  return passcodeWaits[Math.min(badTries / 5 - 1, passcodeWaits.length - 1)]!
}
export class AppLock {
  private stored: Stored | null = null
  private unreadable = false
  private lockedNow = false
  private enteredThisRun = false
  private badTries = 0
  private nextTryAt = 0
  // Review 12-01 12:3x (security app #4): in a run the wait is measured on a steady clock (performance.now), as tdesktop's
  // passcodeCanTry measures crl::now() - cPasscodeLastTry() (settings.h:112-123), so setting the system clock forward or
  // back does not end or stretch it. nextTryAt (wall time) is kept for a restart only; load turns what is left of it, at
  // most the longest wait, into this.
  private waitUntil = 0
  private waitBoot: { at: number; wait: number } | null = null
  private tail: Promise<unknown> = Promise.resolve()
  private readonly file: string
  // bootClock: the machine's time since it started, ms — it goes on while the app is quit and cannot be set (tests give their own).
  constructor(private readonly directory: string, private readonly bootClock: () => number = () => uptime() * 1000) { this.file = join(directory, 'app-lock.bin') }

  get enabled(): boolean { return Boolean(this.stored) || this.unreadable }
  get locked(): boolean { return this.lockedNow }
  get autoLockSeconds(): number { return this.stored?.autoLock ?? defaultAutoLock }
  // PasscodeLockWidget: system unlock is offered only after the passcode was entered once this run.
  get systemUnlockAllowed(): boolean { return this.enteredThisRun && Boolean(this.stored?.systemUnlock) }
  snapshot(touchId: boolean): AppLockSnapshot {
    return { enabled: this.enabled, locked: this.lockedNow, autoLock: this.autoLockSeconds, systemUnlock: touchId ? 'touch-id' : 'none',
      systemUnlockEnabled: Boolean(this.stored?.systemUnlock), systemUnlockAllowed: this.enteredThisRun }
  }

  // Application::startDomain: a set passcode is required at every start. A record that cannot be
  // read stays locked; signing out from the lock screen is the way back, as in Telegram Desktop.
  async load(): Promise<void> {
    let raw: Buffer
    try { raw = await readFile(this.file) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      this.unreadable = true; this.lockedNow = true; return
    }
    try {
      if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Encryption unavailable')
      const value = JSON.parse((await safeStorage.decryptStringAsync(raw)).result) as Partial<Stored>
      if (value.version !== 1 || typeof value.salt !== 'string' || typeof value.hash !== 'string' || typeof value.systemUnlock !== 'boolean' ||
        Buffer.from(value.salt, 'base64').length !== 16 || Buffer.from(value.hash, 'base64').length !== 32) throw new Error('Invalid app lock')
      this.stored = { version: 1, salt: value.salt, hash: value.hash, systemUnlock: value.systemUnlock,
        autoLock: (autoLockChoices as readonly number[]).includes(value.autoLock as number) ? value.autoLock as number : defaultAutoLock }
      this.badTries = Number.isSafeInteger(value.badTries) && (value.badTries as number) > 0 ? value.badTries as number : 0
      this.nextTryAt = Number.isSafeInteger(value.nextTryAt) && (value.nextTryAt as number) > 0 ? Math.min(value.nextTryAt as number, Date.now() + passcodeWaits[passcodeWaits.length - 1]!) : 0
      const longest = passcodeWaits[passcodeWaits.length - 1]!, at = value.waitBootAt, ms = value.waitMs
      this.waitBoot = this.nextTryAt && typeof at === 'number' && Number.isFinite(at) && at >= 0 && Number.isSafeInteger(ms) && (ms as number) > 0 && (ms as number) <= longest ? { at, wait: ms as number } : null
      // Release security pass 12-01 (review 20:3x): what is left is counted on the machine's clock — since the wait began, or,
      // when that clock began again (the machine restarted), since it began: never less than what really is left. A record
      // from before has only the wall-clock time, read as it was.
      const up = this.bootClock()
      const left = this.waitBoot ? Math.max(0, this.waitBoot.wait - (up >= this.waitBoot.at ? up - this.waitBoot.at : up))
        : this.nextTryAt ? Math.max(0, this.nextTryAt - Date.now()) : 0
      this.waitUntil = left ? performance.now() + Math.min(left, longest) : 0
    } catch { this.unreadable = true }
    finally { raw.fill(0) }
    this.lockedNow = true
  }

  // The wait after the last fifth wrong try (passcodeWait); a clock set back does not shorten it past an hour (load).
  private canTry(): boolean { return performance.now() >= this.waitUntil }
  // #865: what is left of it, ms, for the window to say.
  get waitLeft(): number { return Math.max(0, this.waitUntil - performance.now()) }
  // The count and the wait go into the sealed record with each change, so a restart keeps them.
  // wait: a new wait now (ms), 0 for none — a wrong try between fifths keeps the wait that was (it has ended: canTry).
  private async keepTries(badTries: number, wait: number): Promise<void> {
    const nextTryAt = wait ? Date.now() + wait : badTries ? this.nextTryAt : 0
    const waitBoot = wait ? { at: this.bootClock(), wait } : badTries ? this.waitBoot : null
    this.waitUntil = wait ? performance.now() + wait : badTries ? this.waitUntil : 0
    this.badTries = badTries; this.nextTryAt = nextTryAt; this.waitBoot = waitBoot
    if (!this.stored) return
    const { badTries: _tries, nextTryAt: _at, waitBootAt: _boot, waitMs: _ms, ...rest } = this.stored
    await this.write({ ...rest, ...(badTries ? { badTries } : {}), ...(nextTryAt ? { nextTryAt } : {}), ...(waitBoot ? { waitBootAt: waitBoot.at, waitMs: waitBoot.wait } : {}) }).catch(() => {})
  }
  private async matches(passcode: string): Promise<boolean> {
    if (!this.stored) return false
    const key = await derive(passcode, Buffer.from(this.stored.salt, 'base64'))
    try { return timingSafeEqual(key, Buffer.from(this.stored.hash, 'base64')) } finally { key.fill(0) }
  }
  // window_lock_widgets.cpp TryPasscode
  // Release security pass 12-01 P3: one passcode at a time — tries that come together wait their turn and each sees the
  // count and the wait the one before left (the look at the wait comes before the slow hash). Its own chain: the record's
  // writes (tail) go on inside a try.
  private checking: Promise<unknown> = Promise.resolve()
  check(passcode: string): Promise<PasscodeResult> {
    const run = this.checking.then(() => this.checkOne(passcode))
    this.checking = run.catch(() => {})
    return run
  }
  private async checkOne(passcode: string): Promise<PasscodeResult> {
    if (!passcode) return 'empty'
    if (!this.canTry()) return 'flood'
    if (!await this.matches(passcode)) {
      const badTries = this.badTries + 1, wait = passcodeWait(badTries)
      await this.keepTries(badTries, wait)
      return 'wrong'
    }
    if (this.badTries || this.nextTryAt) await this.keepTries(0, 0)
    return 'correct'
  }
  async unlock(passcode: string): Promise<PasscodeResult> {
    const result = await this.check(passcode)
    if (result === 'correct') { this.lockedNow = false; this.enteredThisRun = true }
    return result
  }
  unlockBySystem(): void { this.lockedNow = false; if (this.badTries || this.nextTryAt) void this.keepTries(0, 0) }
  lock(): boolean {
    if (!this.enabled) return false
    this.lockedNow = true
    return true
  }
  async create(passcode: string, systemUnlock: boolean): Promise<void> {
    if (this.enabled) throw new Error(tr('앱 잠금 암호가 이미 설정되어 있습니다.'))
    await this.save(passcode, defaultAutoLock, systemUnlock)
    this.enteredThisRun = true
  }
  // The passcode the data opened with, taken as the lock's own (unlockBoth).
  async adopt(passcode: string): Promise<void> {
    await this.save(passcode, this.autoLockSeconds, this.stored?.systemUnlock ?? false).catch(() => {})
    this.badTries = 0; this.nextTryAt = 0; this.waitUntil = 0; this.waitBoot = null
    this.lockedNow = false; this.enteredThisRun = true
  }
  private before: Stored | null = null
  // The record change() replaced, put back.
  async undoChange(): Promise<void> { const before = this.before; this.before = null; if (before) await this.write(before) }
  async change(passcode: string): Promise<'saved' | 'same'> {
    const current = this.requireStored()
    if (await this.matches(passcode)) return 'same'
    await this.save(passcode, current.autoLock, current.systemUnlock)
    this.before = current
    return 'saved'
  }
  setAutoLock(seconds: number): Promise<void> { return this.write({ ...this.requireStored(), autoLock: seconds }) }
  setSystemUnlock(enabled: boolean): Promise<void> { return this.write({ ...this.requireStored(), systemUnlock: enabled }) }
  remove(): Promise<void> {
    return this.serial(async () => {
      await rm(this.file, { force: true })
      this.stored = null; this.unreadable = false; this.lockedNow = false
      // #663: the wait of the passcode taken away goes with it, or a new one was refused, right, for up to an hour.
      this.badTries = 0; this.nextTryAt = 0; this.waitUntil = 0; this.waitBoot = null
    })
  }
  private requireStored(): Stored {
    if (!this.stored) throw new Error(tr('앱 잠금 암호를 먼저 설정해 주세요.'))
    return this.stored
  }
  private async save(passcode: string, autoLock: number, systemUnlock: boolean): Promise<void> {
    const salt = randomBytes(16), key = await derive(passcode, salt)
    try { await this.write({ version: 1, salt: salt.toString('base64'), hash: key.toString('base64'), autoLock, systemUnlock }) }
    finally { key.fill(0) }
  }
  private write(next: Stored): Promise<void> {
    return this.serial(async () => {
      if (!['darwin', 'win32'].includes(process.platform) || !await safeStorage.isAsyncEncryptionAvailable()) throw new Error(tr('이 기기에서는 앱 잠금 암호를 안전하게 저장할 수 없습니다.'))
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(next))
      try {
        const pending = `${this.file}.pending`, handle = await open(pending, 'w', 0o600)
        try { await handle.writeFile(encrypted); await handle.sync() } finally { await handle.close() }
        await rename(pending, this.file)
      } finally { encrypted.fill(0) }
      this.stored = next; this.unreadable = false
    })
  }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const job = this.tail.then(work)
    this.tail = job.catch(() => {})
    return job
  }
}

// #587: the passcode is in two files, this lock's and the data key's (local-data-key.ts); tdesktop has one, the key's own
// (Storage::Domain::checkPasscode opens it with what was typed). A change cut between the two left neither passcode working after a restart.
// So the key decides: one that opens it is the passcode, and the lock's record follows. 'sealed': the lock's own passcode does not open the
// data — the change stopped before the key, and the one from before does.
interface SealedKey { readonly ready: boolean; unlock(passcode: string): Promise<boolean>; protect(passcode: string | null): Promise<void> }
export async function unlockBoth(lock: AppLock, key: SealedKey, passcode: string): Promise<PasscodeResult | 'sealed'> {
  const result = await lock.unlock(passcode)
  if (key.ready) return result
  if (result === 'wrong' && await key.unlock(passcode)) { await lock.adopt(passcode); return 'correct' }
  if (result === 'correct' && !await key.unlock(passcode)) { lock.lock(); return 'sealed' }
  return result
}
// #865: the lock stood while the window said the passcode was not saved: a passcode whose key was not sealed is taken back. One that did seal it stays, or
// nothing would open the data; and where the lock cannot be taken back it seals the key the next time it is entered (index.ts app-lock-unlock).
export async function createBoth(lock: AppLock, key: SealedKey & { readonly protectedByPasscode: boolean }, passcode: string, systemUnlock: boolean): Promise<void> {
  await lock.create(passcode, systemUnlock)
  try { await key.protect(passcode) }
  catch (error) { if (!key.protectedByPasscode) await lock.remove().catch(() => {}); throw error }
}
// 'same' seals the key again too: the same new passcode given once more after an error finishes the change.
export async function changeBoth(lock: AppLock, key: SealedKey, passcode: string): Promise<'saved' | 'same'> {
  const result = await lock.change(passcode)
  try { await key.protect(passcode) }
  catch (error) { if (result === 'saved') await lock.undoChange().catch(() => {}); throw error }
  return result
}
