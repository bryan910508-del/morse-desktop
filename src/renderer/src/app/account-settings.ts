import { useSyncExternalStore } from 'react'
import { controller } from './ui'
import { errorText } from './format'
import { trackWrite } from './drafts'
import { tr } from '../../../shared/i18n'

// #832: a setting the account keeps on the server shows what was picked at once, as the phones' rows do, and never goes on showing what was not kept.
// Refused → what was kept before, with the reason. No answer → what the server has, which main reads once (account-tools.ts stands); not readable
// either → what was kept before, and that this is not known. Picks go one after another; one picked over meanwhile is not sent, and only the last
// pick's answer changes the screen.
interface Entry<T> { shown: T | null; kept: T | null; picks: number; writing: boolean; sending: Promise<void> }
export class AccountSetting<T extends string | number | boolean> {
  private readonly entries = new Map<string, Entry<T>>()
  private readonly listeners = new Set<() => void>()
  constructor(private readonly read: (accountUid: string) => Promise<T>, private readonly write: (accountUid: string, value: T) => Promise<T | 'unconfirmed'>,
    private readonly failed: () => string) {}
  private entry(accountUid: string): Entry<T> {
    let entry = this.entries.get(accountUid)
    if (!entry) { entry = { shown: null, kept: null, picks: 0, writing: false, sending: Promise.resolve() }; this.entries.set(accountUid, entry) }
    return entry
  }
  private show(entry: Entry<T>, value: T | null): void { entry.shown = value; for (const listener of [...this.listeners]) listener() }
  private readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  // null until it was read.
  use(accountUid: string): T | null { return useSyncExternalStore(this.subscribe, () => this.value(accountUid)) }
  value(accountUid: string): T | null { return this.entries.get(accountUid)?.shown ?? null }
  // Asked whenever a page or a window that shows it opens. A pick is newer than what was asked before it; a refused read leaves what is shown.
  async load(accountUid: string): Promise<void> {
    const entry = this.entry(accountUid), picks = entry.picks
    if (entry.writing) return
    let value: T
    try { value = await this.read(accountUid) } catch { return }
    if (picks === entry.picks) { entry.kept = value; this.show(entry, value) }
  }
  pick(accountUid: string, value: T): Promise<void> {
    const entry = this.entry(accountUid), mine = ++entry.picks
    entry.writing = true; this.show(entry, value)
    entry.sending = entry.sending.then(async () => {
      if (mine !== entry.picks) return
      let said = ''
      try {
        const stands = await this.write(accountUid, value)
        if (stands === 'unconfirmed') said = tr('저장됐는지 확인하지 못했어요. 연결된 뒤 이 설정을 다시 확인해 주세요.')
        else { entry.kept = stands; if (stands !== value) said = this.failed() }
      } catch (reason) { said = errorText(reason, this.failed()) }
      if (mine !== entry.picks) return
      entry.writing = false
      if (said) { this.show(entry, entry.kept); controller.toast(said, 'error') }
    })
    return entry.sending
  }
}

// AccountSecurityView «비공개 모드» (users.isPrivate).
export const privateMode = new AccountSetting<boolean>(async uid => (await window.morse.accountPrivacy(uid)).isPrivate, (uid, value) => trackWrite(window.morse.setPrivateMode(uid, value)),
  () => tr('비공개 모드를 바꾸지 못했습니다.'))
// AccountSecurityView «자동 회원 탈퇴» (privacy.autoDeleteAccountMonths).
export const autoDeleteMonths = new AccountSetting<number>(async uid => (await window.morse.accountPrivacy(uid)).autoDeleteMonths, (uid, months) => window.morse.setAutoDeleteMonths(uid, months),
  () => tr('자동 회원 탈퇴 기간을 저장하지 못했습니다.'))
// The account's default for new chats — users/{uid}/private/chatSettings, so every device signed into that account sees the same value (iOS
// MorseAccountAutoDeleteDefault; Telegram keeps its own with messages.get/setDefaultHistoryTTL).
export const autoDeleteDefault = new AccountSetting<number>(uid => window.morse.accountAutoDeleteDefault(uid), (uid, seconds) => window.morse.setAccountAutoDeleteDefault(uid, seconds),
  () => tr('자동 삭제 설정을 저장하지 못했습니다.'))
