import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { useDesktop } from '../app/store'
import { subscriberRowId } from '../../../shared/channel-inquiries'

// iOS ChatListLocalStateStore: an inquiry row's notifications, pin, unread mark and archive are kept on
// the device that set them (UserDefaults there, this store here). The room document has no place for
// them — its fields are the conversation, shared with the other side — so these never leave this window.
// B502: pinnedAt is the moment the row was pinned (or the rank a drag gave it), in seconds, on the clock a chat's pin
// rank uses, so pinned chats and pinned inquiry rows stand in one order (iOS ChatListInquiryPinStore pinnedAt).
export interface InquiryRowState { muted: boolean; pinned: boolean; unread: boolean; archived: boolean; pinnedAt: number }
export const noInquiryRowState: InquiryRowState = { muted: false, pinned: false, unread: false, archived: false, pinnedAt: 0 }

const key = (accountUid: string): string => `morse.inquiryRows.${accountUid}`
const listeners = new Set<() => void>()
let cache: { account: string; value: Record<string, Partial<InquiryRowState>> } | null = null

function all(accountUid: string): Record<string, Partial<InquiryRowState>> {
  if (cache?.account === accountUid) return cache.value
  let value: Record<string, Partial<InquiryRowState>> = {}
  try {
    const raw = localStorage.getItem(key(accountUid))
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = parsed as typeof value
  } catch { /* A window with no storage simply keeps nothing. */ }
  cache = { account: accountUid, value }
  return value
}
// One frozen value per row, so a row that did not change is the same object it was.
const rows = new Map<string, InquiryRowState>()
function read(accountUid: string, id: string): InquiryRowState {
  const stored = all(accountUid)[id], mapKey = `${accountUid}\n${id}`
  const value: InquiryRowState = { ...noInquiryRowState, ...(stored ?? {}) }
  if (typeof value.pinnedAt !== 'number' || !Number.isFinite(value.pinnedAt) || !value.pinned) value.pinnedAt = 0
  const held = rows.get(mapKey)
  if (held && held.muted === value.muted && held.pinned === value.pinned && held.unread === value.unread && held.archived === value.archived && held.pinnedAt === value.pinnedAt) return held
  rows.set(mapKey, value)
  return value
}

export function inquiryRowState(accountUid: string, id: string): InquiryRowState { return read(accountUid, id) }

export function setInquiryRowState(accountUid: string, id: string, patch: Partial<InquiryRowState>): void {
  const value = { ...all(accountUid) }
  const next: Partial<InquiryRowState> = { ...(value[id] ?? {}), ...patch }
  // A row pinned now goes on top of the pinned rows; one let go keeps no time.
  if (patch.pinned === true && patch.pinnedAt === undefined && !value[id]?.pinned) next.pinnedAt = Date.now() / 1000
  if (!next.pinned) delete next.pinnedAt
  // Nothing stored for a row that is in its ordinary state.
  for (const name of ['muted', 'pinned', 'unread', 'archived', 'pinnedAt'] as const) if (!next[name]) delete next[name]
  if (Object.keys(next).length) value[id] = next; else delete value[id]
  cache = { account: accountUid, value }
  try { localStorage.setItem(key(accountUid), JSON.stringify(value)) } catch { /* per-device convenience only */ }
  for (const listener of [...listeners]) listener()
}

// B484 (tdesktop Session::deleteConversationLocally, data_session.cpp:1699-1726): a room that is gone takes what this
// device kept for its row — archive, pin, notifications, unread mark — so a room made again under the same id
// (a subscriber's room is always <channel>_<uid>) starts as a new one.
export function forgetInquiryRows(accountUid: string, ids: readonly string[]): void {
  const value = { ...all(accountUid) }
  let changed = false
  for (const id of ids) if (id in value) { delete value[id]; changed = true }
  if (!changed) return
  cache = { account: accountUid, value }
  try { localStorage.setItem(key(accountUid), JSON.stringify(value)) } catch { /* per-device convenience only */ }
  for (const listener of [...listeners]) listener()
}
// The account left this Desktop for good (account-window-values.ts).
export function forgetAllInquiryRows(accountUid: string): void {
  try { localStorage.removeItem(key(accountUid)) } catch { /* nothing kept, nothing to forget */ }
  if (cache?.account === accountUid) cache = null
  for (const listener of [...listeners]) listener()
}
// The asking side's rooms this device keeps row state for (owner rows are a channel's folder, not a room).
export function storedSubscriberRooms(accountUid: string): string[] {
  return Object.keys(all(accountUid)).flatMap(id => id.startsWith(subscriberRowPrefix) ? [id.slice(subscriberRowPrefix.length)] : [])
}
const subscriberRowPrefix = subscriberRowId('')

const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

// Decide-73 Q7 (notifications_manager.cpp skipNotification: a muted peer announces nothing): main shows inquiry
// notifications, so it is told which rows each signed-in account has muted here, and again whenever that changes.
export function mutedInquiryRowIds(accountUid: string): string[] { return rowIds(accountUid, 'muted') }
// The app's number is counted in main too: what stands behind a row put away is not in it (channel-inquiries.ts countedDialogs).
export function archivedInquiryRowIds(accountUid: string): string[] { return rowIds(accountUid, 'archived') }
function rowIds(accountUid: string, which: 'muted' | 'archived'): string[] {
  // Only well-formed row ids, so one odd stored key cannot keep the rest from main.
  return Object.entries(all(accountUid)).flatMap(([id, state]) => state[which] && /^(?:sub|own)_inq_[A-Za-z0-9_-]{1,400}$/.test(id) ? [id] : []).sort()
}
export function useInquiryMuteSync(): void {
  const uids = useDesktop(state => state?.accounts.map(account => account.uid).join('\n') ?? '')
  useEffect(() => {
    const accounts = uids ? uids.split('\n') : [], sent = new Map<string, string>(), sentAway = new Map<string, string>()
    const send = (): void => {
      for (const uid of accounts) {
        const ids = mutedInquiryRowIds(uid), told = ids.join('\n'), away = archivedInquiryRowIds(uid), toldAway = away.join('\n')
        if (sent.get(uid) !== told) { sent.set(uid, told); void window.morse.setInquiryMutes(uid, ids).catch(() => { sent.delete(uid) }) }
        if ((sentAway.get(uid) ?? '') !== toldAway) { sentAway.set(uid, toldAway); void window.morse.setInquiryArchiveState(uid, away).catch(() => { sentAway.delete(uid) }) }
      }
    }
    send()
    return subscribe(send)
  }, [uids])
}
export function useInquiryRowState(accountUid: string, id: string): InquiryRowState {
  return useSyncExternalStore(subscribe, () => read(accountUid, id))
}
// The rows the list is drawing, so it can order and place them without a hook per row.
export function useInquiryRowStates(accountUid: string): (id: string) => InquiryRowState {
  const kept = useSyncExternalStore(subscribe, () => all(accountUid))
  // #1035: the same function until a row's state changes — the list makes its rows anew with each new one, and was given one at every roll.
  return useCallback((id: string) => read(accountUid, id), [accountUid, kept])
}
