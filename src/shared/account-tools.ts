// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { identifier, object } from './validation'
import { tr } from './i18n'

export interface BlockedUser { uid: string; userId: string; displayName: string; blockedAt: number | null }
export interface BlockTarget { uid: string; userId: string; displayName: string }
// tdesktop HistoryWidget::isBlocked (history_widget.cpp:6844-6846 @42f8a36d4): the room is with a person this account
// blocked — a 1:1, and here a secret one too (tdesktop has none). Its field gives way to «차단 해제» (review 11-20 16:1x).
// A group, Saved Messages or a list not read yet has no one; a person who blocked this account is the server's.
// Review 11-20 18:5x (#8): isBlocked is the person's, not the room's (:6844) — a 1:1 not made yet (no dialog) is judged by
// the person it opens to (PendingDirect.peerUid).
export function blockedPeerOf(dialog: { kind: string; participantUids: readonly string[] } | null, accountUid: string, blocked: readonly string[] | null, pendingPeer: string | null = null): string | null {
  if (!blocked?.length) return null
  if (!dialog) return pendingPeer && pendingPeer !== accountUid && blocked.includes(pendingPeer) ? pendingPeer : null
  if (dialog.kind !== 'direct' && dialog.kind !== 'secret') return null
  const peers = [...new Set(dialog.participantUids)].filter(uid => uid !== accountUid)
  return peers.length === 1 && blocked.includes(peers[0]!) ? peers[0]! : null
}
// A6 §4: a row of the account's session list as Telegram shows one (tdesktop api_authorizations.cpp: the device model,
// «app version», the system, the last activity). A13 §2.2 · §3: a session a phone approved by QR says so and which phone
// approved it; and every session shows the IP it came from (Telegram settings_active_sessions.cpp:463-467) — seen only
// by the account itself (its own signInSessions). B206 (10-08): the server no longer writes the country the IP pointed
// to, so no place is shown.
export type SessionPlatform = 'iOS' | 'Android' | 'macOS' | 'Windows' | 'other'
export interface SessionQr { approvedBy: string; approverSessionId: string; approverGone: boolean }
export interface SignInSession {
  id: string; deviceModel: string; appName: string; appVersion: string; systemVersion: string; platform: SessionPlatform
  lastSeenAt: number | null; createdAt: number | null; current: boolean
  qr: SessionQr | null; ip: string
}
// The same words as Android §32: «QR 로그인 · {승인 기기}에서 승인», or the approving phone signed out since.
export function sessionQrLine(qr: SessionQr): string {
  return qr.approverGone ? tr('QR 로그인 · 승인 기기 로그아웃됨') : tr('QR 로그인 · {0}에서 승인', [qr.approvedBy])
}
// Telegram's «automatically terminate old sessions» choices (account.setAuthorizationTTL, telegram-refs R-14):
// 1 week, 3, 6 or 12 months; 6 months when the account has chosen none (A6 §3-2).
export const sessionTtlDayOptions = [7, 90, 183, 365] as const
export const defaultSessionTtlDays = 183
export interface SignInSessions { sessions: SignInSession[]; ttlDays: number }
export function sessionTtlDays(raw: unknown): number {
  if (!sessionTtlDayOptions.includes(raw as typeof sessionTtlDayOptions[number])) throw new Error(tr('기간을 다시 선택해 주세요.'))
  return raw as number
}
// One account privacy rule, as Telegram keeps each key of Api::UserPrivacy (api_user_privacy.h) in the same shape: the
// mode and the people made exceptions of. Stored at users/{uid}.privacy.<key> and saved through syncPrivacySettings'
// <key>Privacy (B263 §4: «forwards» is lastSeen's twin).
export type PrivacyMode = 'everybody' | 'contacts' | 'nobody'
// groupAdds (#171, contracts/group-add-privacy.md): who may put this account into a group — tdesktop Key::Invites.
// photo (#170 B, contracts/profile-photo-visibility.md §2; review 12-03 15:3x ★1): who sees this account's picture —
// tdesktop Key::ProfilePhoto, the same box with its two exception lists, as Android · iOS.
export type PrivacyKey = 'lastSeen' | 'forwards' | 'groupAdds' | 'photo'
export const privacyKeys: readonly PrivacyKey[] = ['lastSeen', 'forwards', 'groupAdds', 'photo']
// The picture rule keeps B153's word for everyone on the wire and in the document («everyone»: the server's
// syncPrivacySettings photoPrivacy · publicProfiles privacy.photo); the other keys say «everybody». The box speaks one way.
export function privacyModeOfWire(key: PrivacyKey, raw: unknown): PrivacyMode | null {
  if (key === 'photo') return raw === 'everyone' ? 'everybody' : raw === 'contacts' || raw === 'nobody' ? raw : null
  return raw === 'everybody' || raw === 'contacts' || raw === 'nobody' ? raw : null
}
export function privacyWireMode(key: PrivacyKey, mode: PrivacyMode): string { return key === 'photo' && mode === 'everybody' ? 'everyone' : mode }
// AccountSecurityView: «비공개 모드» (users.isPrivate) and «자동 회원 탈퇴» (privacy.autoDeleteAccountMonths).
// hideReadTime (#87, contracts/read-times.md §4): this account's read times are not kept for others, and it sees no one's.
export interface AccountPrivacy { isPrivate: boolean; autoDeleteMonths: number; inviteAddBack: boolean; hideReadTime: boolean; archiveAndMuteNewNonContacts: boolean }
// #172 (contracts/archive-unknown.md §3): new chats from strangers archived and muted — users/{uid}.privacy.
// archiveAndMuteNewNonContacts, off when nothing is stored (Telegram's archive_and_mute_new_noncontact_peers is off by default).
export function archiveAndMuteNewNonContactsOf(stored: boolean | undefined): boolean { return stored === true }
// Off when nothing is stored (Telegram's default, TI PrivacySettings.swift:412).
export function hideReadTimeOf(stored: boolean | undefined): boolean { return stored === true }
// #113 (contracts/invite-mutual-contact.md §4): whether the people who come in by this account's invite links go into its
// contacts too — users/{uid}.privacy.inviteAddBack, on when nothing is stored (the server adds them unless it is false).
export function inviteAddBackOf(stored: boolean | undefined): boolean { return stored !== false }
// A server before 1-19 does not know the field: syncPrivacySettings writes nothing and answers {ok, skipped: 'empty'}.
export function inviteAddBackAnswer(result: Record<string, unknown>): 'done' | 'unsupported' { return result.skipped === 'empty' ? 'unsupported' : 'done' }
// Privacy policy v2 (D4): an account with no stored choice is not deleted for being away — «끔», not six months.
export function autoDeleteMonthsOf(stored: number | undefined): number { return stored === undefined ? 0 : Math.trunc(stored) }
export const autoDeleteMonthOptions = [0, 1, 3, 6, 12] as const
export interface DataExport { downloadURL: string; expiresAt: number; fileSizeBytes: number }
export interface PrivacyRule { mode: PrivacyMode; alwaysShareWith: string[]; neverShareWith: string[] }
// #569: whether «in this room» may be told in a room with these others — everyone in it reads the mark, so each must be one this
// account shows its last seen to (never, always, then the mode) and has not blocked. Not while the rule or the blocks are not known.
export function roomMarkShown(rule: PrivacyRule | null, blocked: readonly string[] | null, others: readonly string[], contact: (uid: string) => boolean): boolean {
  if (!rule || !blocked) return false
  return others.every(uid => !blocked.includes(uid) && !rule.neverShareWith.includes(uid) &&
    (rule.alwaysShareWith.includes(uid) || rule.mode === 'everybody' || (rule.mode === 'contacts' && contact(uid))))
}
export const privacyModes: Record<PrivacyMode, string> = { everybody: tr('모든 사람'), contacts: tr('내 연락처'), nobody: tr('아무도 없음') }
// P2 gaps-5: a privacy row's value, as tdesktop's PrivacyString (settings_privacy_security.cpp:124-145): the audience, and
// the exceptions counted as «(-never, +always)» when there are any.
export function privacyRuleText(rule: PrivacyRule): string {
  const audience = rule.mode === 'everybody' ? tr('모두', [], 'privacy') : privacyModes[rule.mode]
  const never = privacyExceptionShown(rule.mode, 'never') ? rule.neverShareWith.length : 0
  const always = privacyExceptionShown(rule.mode, 'always') ? rule.alwaysShareWith.length : 0
  const add = [...(never ? [`-${never}`] : []), ...(always ? [`+${always}`] : [])]
  return add.length ? `${audience} (${add.join(', ')})` : audience
}

// P2 gaps 3 #7: the people a rule makes an exception for. The server keeps up to 200 a list (functions index.js:2797-2815)
// and the window's check takes the same (privacyRule below).
export type PrivacyException = 'always' | 'never'
// P2 gaps-29 (나) (tdesktop edit_privacy_box.cpp:700-711): «항상 공개» matters only when the audience is not everybody, «항상
// 숨김» only when it is not nobody — the other row is hidden and the row's text leaves it out. The lists are saved as they are
// (what to keep is the three apps' data, review 12-13 14:1x).
export function privacyExceptionShown(mode: PrivacyMode, which: PrivacyException): boolean {
  return which === 'always' ? mode !== 'everybody' : mode !== 'nobody'
}
export const privacyExceptionMax = 200
// tdesktop EditPrivacyBox::editExceptions (boxes/edit_privacy_box.cpp:668-680): the people put on one list leave the other.
export function withPrivacyExceptions(rule: PrivacyRule, which: PrivacyException, uids: readonly string[]): PrivacyRule {
  const list = [...new Set(uids.filter(Boolean))].slice(0, privacyExceptionMax), chosen = new Set(list)
  const other = (which === 'always' ? rule.neverShareWith : rule.alwaysShareWith).filter(uid => !chosen.has(uid))
  return which === 'always' ? { mode: rule.mode, alwaysShareWith: list, neverShareWith: other } : { mode: rule.mode, alwaysShareWith: other, neverShareWith: list }
}
// The same rule whatever order its people are in: «저장» has nothing to send.
export function samePrivacyRule(a: PrivacyRule, b: PrivacyRule): boolean {
  const same = (x: readonly string[], y: readonly string[]): boolean => x.length === y.length && new Set([...x, ...y]).size === new Set(x).size && new Set(x).size === new Set(y).size
  return a.mode === b.mode && same(a.alwaysShareWith, b.alwaysShareWith) && same(a.neverShareWith, b.neverShareWith)
}

export function blockTarget(raw: unknown): BlockTarget {
  const v = object(raw)
  if (Object.keys(v).some(key => !['uid', 'userId', 'displayName'].includes(key)) || typeof v.userId !== 'string' || v.userId.length > 160 ||
    typeof v.displayName !== 'string' || v.displayName.length > 512) throw new Error(tr('차단할 사용자를 다시 선택해 주세요.'))
  return { uid: identifier(v.uid), userId: v.userId, displayName: v.displayName }
}
export function privacyKey(raw: unknown): PrivacyKey {
  if (!privacyKeys.includes(raw as PrivacyKey)) throw new Error(tr('공개 범위를 다시 선택해 주세요.'))
  return raw as PrivacyKey
}
export function privacyRule(raw: unknown): PrivacyRule {
  const v = object(raw)
  const list = (value: unknown): string[] => { if (!Array.isArray(value) || value.length > 200) throw new Error(tr('예외 목록을 확인해 주세요.')); return value.map(item => identifier(item)) }
  if (Object.keys(v).some(key => !['mode', 'alwaysShareWith', 'neverShareWith'].includes(key)) || !['everybody', 'contacts', 'nobody'].includes(String(v.mode))) throw new Error(tr('공개 범위를 다시 선택해 주세요.'))
  return { mode: v.mode as PrivacyMode, alwaysShareWith: list(v.alwaysShareWith), neverShareWith: list(v.neverShareWith) }
}
export function signInSessionId(raw: unknown): string | null {
  if (raw === null) return null
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_.:-]{1,200}$/.test(raw)) throw new Error(tr('종료할 세션을 다시 선택해 주세요.'))
  return raw
}

export interface InviteLink { token: string; url: string; expiresAt: number }
// Backlog #109: what an invite says — one line with its link (Telegram-Android InviteText2, strings.xml:1888). The
// link's page offers the downloads, so the line asks to add the sender and promises none; it says how the link may be
// used — once, within inviteLinkHours — before the link, the link last (the three apps alike, Android 0522e356).
export const inviteShareText = (link: Pick<InviteLink, 'url'>): string => tr('Morse에서 같이 대화해요! 이 링크로 저를 친구로 추가해 주세요 ({1}시간 안에 한 번 쓸 수 있어요): {0}', [link.url, inviteLinkHours])
// How long a one-time invite link lasts: what Desktop asks for (main api/account-tools createInviteLink) and the server's
// default (talky-invite-link.js:43-44). The invite line says it (review 11-29 16:4x).
export const inviteLinkHours = 24
// photoURL: the maker's picture as the link answers it, written into the contact added from the link (review 11-30 15:3x ③).
export interface InviteCreator { uid: string; userId: string; displayName: string; bio: string; photoURL?: string }
// InviteLinkService.parseToken: https://host/i/{16-character token}; a bare token is also accepted.
export function inviteToken(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 2048) throw new Error(tr('초대 링크를 확인해 주세요.'))
  const value = raw.trim()
  let token = value
  if (value.includes('/')) {
    try { const parts = new URL(value).pathname.split('/'); token = parts[1] === 'i' && parts.length >= 3 ? parts[2] ?? '' : '' }
    catch { token = '' }
  }
  if (!/^[A-Za-z0-9_-]{16}$/.test(token)) throw new Error(tr('초대 링크를 확인해 주세요.'))
  return token
}

// P2 gaps-29 ★1 (tdesktop settings_privacy_security.cpp:742-756): the Blocked Users row says how many are blocked, or that
// there are none; before the list is read, what it opens.
export function blockedRowDetail(count: number | null): string {
  return count === null ? tr('차단 목록 보기와 해제') : count ? tr('{0}명', [count]) : tr('없음')
}

// #173 (contracts/message-privacy.md): who may start a 1:1 with this account — users/{uid}.privacy.messages.mode, two
// choices as tdesktop's EditMessagesPrivacyBox (the paid branch left out); anything but «contacts» is «everybody», the
// default the user decided (12-03 10:3x) and Telegram's. The server judges a new 1:1 only; one already going goes on.
export type MessagePrivacy = 'everybody' | 'contacts'
export const messagePrivacyChoices: readonly MessagePrivacy[] = ['everybody', 'contacts']
export function messagePrivacyValue(raw: unknown): MessagePrivacy { return raw === 'contacts' ? 'contacts' : 'everybody' }

// #173 preview lock (contracts/message-privacy.md §3 · 덧 12:0x): whether this account may start a 1:1 with a person —
// canStartDirect's answer: open, refused by the person's rule, or not known (a failure, an older server, any other
// answer), which locks nothing. Telegram locks the field before a send (TA ChatActivity users.getIsPremiumRequiredToContact).
export type DirectStart = 'open' | 'refused' | 'unknown'
export function directStartAnswer(raw: unknown): DirectStart {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  if (value.ok === true) return 'open'
  return value.ok === false && value.reason === 'MESSAGE_PRIVACY' ? 'refused' : 'unknown'
}
// An answer is kept 30 minutes; an unknown one a minute, then asked again.
export class DirectStartMemory {
  private readonly kept = new Map<string, { answer: DirectStart; until: number }>()
  constructor(private readonly now: () => number = Date.now) {}
  get(peerUid: string): DirectStart | null {
    const held = this.kept.get(peerUid)
    return held && this.now() < held.until ? held.answer : null
  }
  set(peerUid: string, answer: DirectStart): void {
    this.kept.delete(peerUid)
    this.kept.set(peerUid, { answer, until: this.now() + (answer === 'unknown' ? 60_000 : 30 * 60_000) })
    while (this.kept.size > 500) this.kept.delete(this.kept.keys().next().value!)
  }
}
