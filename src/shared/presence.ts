// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { locale, tr } from './i18n'
import { discussionChatPrefix } from './channel-inquiries'
// Viewer-redacted presence (RTDB presenceRedacted/{viewer}/{target}, server morse-presence-redaction):
// { s: online | present (t: last seen, seconds) | lastWeek | lastMonth | longTimeAgo | hidden | none }. The server
// follows Telegram's buckets: lastMonth within a month, longTimeAgo beyond (Telegram's «a long time ago»).
export type PresenceCode = 'online' | 'present' | 'lastWeek' | 'lastMonth' | 'longTimeAgo' | 'hidden' | 'none'
// m: #78 (contracts/last-seen-reciprocity.md §3-1) — the server gave a rough value because this viewer hides their own last
// seen from the person (tdesktop user status by_me → LastseenStatus hiddenByMe, data_user.cpp:132-144). Only on «recently»
// (hidden), within a week and within a month, as Telegram's; never on the blocked one (a long time ago) or an exact status.
export interface PeerPresence { s: PresenceCode; t?: number; m?: true }
export interface PresenceText { text: string; online: boolean }

const codes: PresenceCode[] = ['online', 'present', 'lastWeek', 'lastMonth', 'longTimeAgo', 'hidden', 'none']

// MorseUserPresence.fromRedactedPayload
export function peerPresence(raw: unknown): PeerPresence {
  if (!raw || typeof raw !== 'object') return { s: 'none' }
  const value = raw as { s?: unknown; t?: unknown; m?: unknown }
  const code = codes.includes(value.s as PresenceCode) ? value.s as PresenceCode : 'none'
  if (value.m === 1 && (code === 'hidden' || code === 'lastWeek' || code === 'lastMonth')) return { s: code, m: true }
  if (code !== 'present') return { s: code }
  return typeof value.t === 'number' && Number.isFinite(value.t) && value.t > 0 ? { s: 'present', t: Math.floor(value.t) } : { s: 'hidden' }
}

// tdesktop LastseenStatus::isHiddenByMe (data_lastseen_status.h:54).
export function hiddenByMe(value: PeerPresence | null | undefined): boolean { return value?.m === true }

// B467 — a message that arrives live is its sender's activity at its time, as Telegram counts it (TI
// AccountStateManagementUtils.swift:4196-4206 recordPeerActivityTimestamp → UpdatePeers.swift:491-512
// updatePeerPresenceLastActivities; tdesktop History::addNewItem → UserData::madeAction, history.cpp:1692,
// data_user.cpp:548-561). The three apps' rule: only a last seen shown as a moment (present) older than the message moves
// to the message's time; online, a hidden («recently») or a rough value stays as the server wrote it, so the person's
// privacy setting still decides. Null: nothing to change.
export function presenceAfterMessage(value: PeerPresence | undefined, at: number): PeerPresence | null {
  const seconds = Math.floor(at / 1000)
  return value?.s === 'present' && value.t !== undefined && seconds > value.t ? { s: 'present', t: seconds } : null
}
// A copy from the server after a message moved a last seen forward (the server raises it too, B467b): two moments keep
// the later; any other status is the copy's.
export function presenceFromCopy(current: PeerPresence | undefined, copy: PeerPresence): PeerPresence {
  return current?.s === 'present' && copy.s === 'present' && current.t !== undefined && copy.t !== undefined && current.t > copy.t ? current : copy
}

const timeFormat = new Intl.DateTimeFormat(locale(), { timeStyle: 'short' })
const dateFormat = new Intl.DateTimeFormat(locale(), { dateStyle: 'short' })
function dayStart(ms: number): number { const date = new Date(ms); date.setHours(0, 0, 0, 0); return date.getTime() }

// B111: the three apps' words (contracts/B111 §3) on tdesktop's rules (data/data_peer_values.cpp). A list, a chat's
// title and the contacts read OnlineText (:470-498): just now, N minutes, N hours within 12, today/yesterday at a time,
// else the date. A profile reads OnlineTextFull (:507-527): today/yesterday at a time, else the date at a time. A
// hidden last seen reads «recently», as OnlineTextCommon does (:85-86); «a long time ago» is the server's longTimeAgo.
export function presenceText(presence: PeerPresence, now = Date.now(), full = false): PresenceText | null {
  switch (presence.s) {
    case 'online': return { text: tr('온라인'), online: true }
    case 'lastWeek': return { text: tr('일주일 이내 접속'), online: false }
    case 'lastMonth': return { text: tr('한 달 이내 접속'), online: false }
    case 'longTimeAgo': return { text: tr('오래 전에 접속함'), online: false }
    case 'hidden': return { text: tr('최근에 접속함'), online: false }
    case 'present': {
      if (!presence.t) return { text: tr('최근에 접속함'), online: false }
      const at = presence.t * 1000, seconds = Math.max(0, Math.floor((now - at) / 1000))
      if (!full) {
        const minutes = Math.floor(seconds / 60), hours = Math.floor(seconds / 3600)
        if (!minutes) return { text: tr('방금 접속함'), online: false }
        if (minutes < 60) return { text: tr('{0}분 전 접속', [minutes]), online: false }
        if (hours < 12) return { text: tr('{0}시간 전 접속', [hours]), online: false }
      }
      const today = dayStart(now)
      if (at >= today) return { text: tr('오늘 {0} 접속', [timeFormat.format(at)]), online: false }
      if (at >= today - 86400000) return { text: tr('어제 {0} 접속', [timeFormat.format(at)]), online: false }
      return { text: full ? tr('{0} {1} 접속', [dateFormat.format(at), timeFormat.format(at)]) : tr('{0} 접속', [dateFormat.format(at)]), online: false }
    }
    default: return null
  }
}

// #74 (reports/server/2026-11-27-group-member-presence.md §0 ①): only «online» draws and counts as online. «hidden» —
// Telegram's «recently», what someone who shares their last seen with contacts only shows others — never does, or an
// «N명 온라인» would give away when they are on.
export function countsOnline(presence: PeerPresence | null | undefined): boolean { return presence?.s === 'online' }

// #74 ② — a group's header «참여자 N명, M명 온라인» (tdesktop info_profile_status_label.cpp:39-62 ChatStatusText,
// history_view_top_bar_widget.cpp updateOnlineDisplay). tdesktop counts only a group it can read whole: above
// chatSizeMax (mtproto_config.h:17, 200) the count is 0 (edit_participants_box.cpp:1066-1072) and the header says the
// members alone. Morse's bound is how many people one account watches at once (main accounts/presence.ts maxWatched —
// MorseAppConfig.contactListPresenceMaxSubscriptions and resolvePeerPresences' 48 a call).
export const groupOnlineLimit = 48
// The other members whose status the open group's header counts: none when there are more than the bound.
// #74 ②4-1 (contracts/group-presence-next.md §4-1): a channel's discussion draws its owner as the channel — the server
// writes the room's createdBy as the channel's owner — so the owner's own presence is neither asked nor counted (iOS
// MorseGroupOnline.roomPeers `excluding`, Android GroupOnline.peers).
export function discussionOwner(dialog: { id: string; kind: string; discussion?: boolean; createdBy?: string }): string {
  return dialog.kind === 'group' && (dialog.discussion || dialog.id.startsWith(discussionChatPrefix)) ? dialog.createdBy ?? '' : ''
}
// `excluded`: a discussion's owner (discussionOwner), not counted against the bound either.
export function groupOnlinePeers(participantUids: readonly string[], me: string, excluded = ''): string[] {
  const peers = [...new Set(participantUids.filter(uid => uid && uid !== me && uid !== excluded))]
  return peers.length <= groupOnlineLimit ? peers : []
}
// How many are online: the others whose copy says «online» (never «hidden»), and this viewer with them.
export function groupOnlineCount(peers: readonly string[], presence: Readonly<Record<string, PeerPresence>> | null | undefined): number {
  const others = peers.filter(uid => countsOnline(presence?.[uid])).length
  return others ? others + 1 : 0
}
// ChatStatusText: the members and how many are online when more than one is and no more than the members.
export function groupStatusText(members: number, online: number): string {
  const count = tr('참여자 {0}명', [members])
  return online > 1 && online <= members ? tr('{0}, {1}', [count, tr('{0}명 온라인', [online])]) : count
}
// #74 ②4-2 (contracts/group-online-count.md §6 · 덧, server groupOnlineCount): a group with more others than the watch
// bound is counted by the server — the open group alone, while it is in front (main accounts/presence.ts GroupOnlineCount).
export interface GroupServerOnline { chatId: string; online: number }
export function groupCountedByServer(participantUids: readonly string[], me: string, excluded = ''): boolean {
  return new Set(participantUids.filter(uid => uid && uid !== me && uid !== excluded)).size > groupOnlineLimit
}
// The answer's others online (§1): a whole number; anything else is no count (null: 48 or fewer others, above 1000 members).
export function groupOnlineAnswer(raw: unknown): number | null {
  if (!raw || typeof raw !== 'object' || (raw as { ok?: unknown }).ok !== true) return null
  const online = (raw as { online?: unknown }).online
  return typeof online === 'number' && Number.isSafeInteger(online) && online >= 0 ? online : null
}
// What the header counts from it: the others online and this viewer with them; none when nobody else is (§6).
export function servedGroupOnline(value: GroupServerOnline | null | undefined, chatId: string): number {
  return value && chatId && value.chatId === chatId && value.online >= 1 ? value.online + 1 : 0
}

// #74 ① (contracts/group-presence-next.md §3): a member's place in the list, from the copy hidden for this viewer alone —
// what the row already says (tdesktop SortByOnlineValue, data_peer_values.cpp:460-476). «hidden» (Telegram's recently)
// stands three days back whatever the person is doing, so the place gives nothing more away than the line. Seconds.
const daySeconds = 86400
export function memberSortValue(presence: PeerPresence | null | undefined, now: number): number {
  switch (presence?.s) {
    case 'online': return now
    case 'present': return presence.t ?? 0
    case 'hidden': return now - 3 * daySeconds
    case 'lastWeek': return now - 7 * daySeconds
    case 'lastMonth': return now - 30 * daySeconds
    default: return 0
  }
}
// The viewer first (TI PeerInfoMembers.swift:111-132), then by that value; ties keep the list's own order. Only while every
// other member is known — no more than the bound, a discussion's owner (drawn as the channel, sorting as unknown) aside.
export function sortMembersByPresence<T extends { uid: string }>(members: readonly T[], me: string, presence: Readonly<Record<string, PeerPresence>> | null | undefined, now: number, excluded = ''): T[] {
  const others = new Set(members.map(member => member.uid).filter(uid => uid && uid !== me && uid !== excluded))
  if (others.size > groupOnlineLimit) return [...members]
  const rows = members.map((member, index) => ({ member, index, value: member.uid === excluded ? 0 : memberSortValue(presence?.[member.uid], now) }))
  rows.sort((a, b) => {
    const mine = Number(b.member.uid === me) - Number(a.member.uid === me)
    return mine || b.value - a.value || a.index - b.index
  })
  return rows.map(row => row.member)
}
// tdesktop sorts again a second after a status changes (edit_participants_box.cpp:56 kSortByOnlineDelay, :1059-1063).
export const memberSortDelayMs = 1000
// #74 ③ (§5): who is watched — what is open (a chat, the share box, a profile, member rows) keeps `cap` places and the
// lists (chat rows, contacts) `cap` of their own, so an open group never takes a list row's dot; one person once.
export function presenceTargets(open: readonly (readonly string[])[], lists: readonly (readonly string[])[], cap = 48): string[] {
  const take = (groups: readonly (readonly string[])[], skip: ReadonlySet<string>): string[] => {
    const out: string[] = []
    for (const group of groups) for (const id of group) if (id && !skip.has(id) && !out.includes(id)) out.push(id)
    return out.slice(0, cap)
  }
  const kept = take(open, new Set())
  return [...kept, ...take(lists, new Set(kept))]
}

// When the text changes next (Telegram OnlineChangeTimeout, 1 s .. 1 day): each minute within the hour, each hour within
// twelve, then at the next day.
export function presenceChangeIn(presence: PeerPresence, now = Date.now()): number | null {
  if (presence.s !== 'present' || !presence.t) return null
  const seconds = Math.max(0, Math.floor((now - presence.t * 1000) / 1000))
  if (seconds < 3600) return (60 - (seconds % 60) + 1) * 1000
  if (seconds < 12 * 3600) return (3600 - (seconds % 3600) + 1) * 1000
  const nextDay = dayStart(now) + 86400000
  return Math.min(86400000, Math.max(1000, nextDay - now + 1000))
}

// gaps-4 #10: contacts by last seen. tdesktop ContactsBoxController::sortByOnline (peer_list_controllers.cpp:794-806) puts
// an online person first (now + 1) and a moment by its time; the rough values go in Telegram-Android's order
// (ContactsAdapter.java:118-163): «recently», within a week, within a month, then a long time ago — and one this viewer has
// no copy of after that (reports/server/2026-11-28-desktop-gaps4-server.md §3-2). Larger comes first.
const roughOrder: Partial<Record<PresenceCode, number>> = { hidden: -1, lastWeek: -2, lastMonth: -3, longTimeAgo: -4 }
export function presenceOrderKey(value: PeerPresence | undefined, nowSeconds: number): number {
  if (value?.s === 'online') return nowSeconds + 1
  if (value?.s === 'present' && value.t) return Math.min(value.t, nowSeconds)
  return (value && roughOrder[value.s]) ?? -5
}
// A stable sort: people of one key keep the order they came in (the list's names, tdesktop's and Telegram-Android's).
export function contactsByPresence<T extends { uid: string }>(items: readonly T[], presence: Readonly<Record<string, PeerPresence>> | undefined, nowSeconds: number): T[] {
  return items.map((item, index) => ({ item, index, key: presenceOrderKey(presence?.[item.uid], nowSeconds) }))
    .sort((a, b) => b.key - a.key || a.index - b.index).map(entry => entry.item)
}

// #142 (review 12-01 11:4x): «온라인시 보내기» is offered as Telegram-iOS offers «Send When Online» — for a person whose exact
// last seen is shown and who is not online now (ChatMessageDisplaySendMessageOptions.swift:198-207 @f1dd7a2dbd: a
// .present(until) status whose moment has passed), never the notifications account (777000 — Morse's official accounts,
// the caller's to leave out with Saved Messages, groups, secret chats and a withdrawn person). tdesktop's
// CanScheduleUntilOnline (history_view_schedule_box.cpp:299-307 @42f8a36d4) takes an online person too; the offer here is
// the iOS one, so it is never shown for someone who would get the message at once.
export function sendWhenOnlineOffered(presence: PeerPresence | null | undefined): boolean {
  return presence?.s === 'present' && Boolean(presence.t)
}
