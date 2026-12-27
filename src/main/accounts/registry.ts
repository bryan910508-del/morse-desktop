import type { AccountProfile, ConnectionState } from '../../shared/model'
import type { AccountAuthorization } from '../messaging/outbox'
import { join } from 'node:path'
import { rm } from 'node:fs/promises'
import { AccountSession, type AccountEvents } from './session'
import { tr } from '../../shared/i18n'

// Main::Domain accounts: every signed-in account keeps its session (lists, sends, notifications);
// the window shows the active one.
export class AccountRegistry {
  private readonly sessions = new Map<string, AccountSession>()
  private activeUid: string | null = null
  private readonly closing = new Map<string, Promise<void>>()
  // #716: per account — one that could not be closed does not keep another from opening.
  private readonly closeFailed = new Set<string>()
  private readonly folders = new Map<string, string>()
  constructor(private readonly events: (uid: string) => AccountEvents) {}
  get active(): AccountSession | null { return this.activeUid ? this.sessions.get(this.activeUid) ?? null : null }
  get all(): AccountSession[] { return [...this.sessions.values()] }
  get profiles(): AccountProfile[] { return this.all.map(session => session.account) }
  get(uid: string): AccountSession | null { return this.sessions.get(uid) ?? null }
  // Only verified authentication calls activation. IPC cannot create sessions.
  activate(profile: AccountProfile, credentials: AccountAuthorization, directory: string, makeActive: boolean): void {
    this.close(profile.uid, true)
    const previous = (this.closing.get(profile.uid) ?? Promise.resolve()).then(() => { if (this.closeFailed.has(profile.uid)) throw new Error(tr('이전 계정 저장소를 닫지 못했습니다.')) })
    const folder = join(directory, profile.uid)
    this.folders.set(profile.uid, folder)
    const session = new AccountSession(profile, credentials, this.events(profile.uid), folder, previous)
    this.sessions.set(profile.uid, session)
    session.setConnection('ready')
    if (makeActive || !this.active) this.activeUid = profile.uid
  }
  setActive(uid: string): void {
    if (!this.sessions.has(uid)) throw new Error(tr('연결된 계정을 찾을 수 없습니다.'))
    // B87: the account that leaves the window forgets the chats it kept in memory (kept-histories.ts); B607: its open
    // chat closes with it (AccountSession.leaveWindow).
    const same = this.activeUid === uid
    if (this.activeUid && !same) this.sessions.get(this.activeUid)?.leaveWindow()
    this.activeUid = uid
    // #989: what waited in its rooms is read now that it is the one shown.
    if (!same) this.sessions.get(uid)?.enterWindow()
  }
  // A15-5: an open account is usable whatever its message server's socket does (setConnection('ready') above); the
  // socket's state is only shown («연결 중…») and decides nothing else.
  connection(uid: string, state: ConnectionState): void { this.sessions.get(uid)?.setSocket(state) }
  select(uid: string): void { this.requireActive(uid) }
  requireActive(uid: string): AccountSession {
    const session = this.active
    if (!session || session.profile.uid !== uid) throw new Error(tr('계정이 변경되었습니다. 대화를 다시 선택해 주세요.'))
    return session
  }
  close(uid: string, purge = false): void {
    const old = this.sessions.get(uid)
    if (!old) return
    this.sessions.delete(uid)
    if (this.activeUid === uid) this.activeUid = this.sessions.keys().next().value ?? null
    // Signed out with a store that would not empty itself (#716, a damaged one): the folder goes, as for an account not open.
    const closing = old.close(purge).catch(async (error: unknown) => {
      const folder = this.folders.get(uid)
      if (!purge || !folder) throw error
      await rm(folder, { recursive: true, force: true })
    })
    this.closing.set(uid, Promise.all([this.closing.get(uid), closing]).then(() => {}).catch(() => { this.closeFailed.add(uid) }))
  }
  // Release security pass 12-01 (C ⓒ): an account signed out, or forgotten after deletion, that was not open this run has no
  // session to purge its stores on close — its folder goes instead (drafts, the send queue, caches). After any close of it;
  // a sign-in again waits for this (activate's `previous`). Only an account id names a folder here.
  purgeStored(uid: string, directory: string): void {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid) || /^[.-]/.test(uid) || this.sessions.has(uid)) return
    const before = this.closing.get(uid) ?? Promise.resolve()
    this.closing.set(uid, before.catch(() => {}).then(() => this.sessions.has(uid) ? undefined : rm(join(directory, uid), { recursive: true, force: true })).then(() => {}, () => {}))
  }
  closeAll(): void { for (const uid of [...this.sessions.keys()]) this.close(uid) }
  async flush(): Promise<void> {
    await Promise.all(this.closing.values())
    if (this.closeFailed.size) throw new Error(tr('계정의 전송 저장소를 정상적으로 닫지 못했습니다.'))
  }
}
