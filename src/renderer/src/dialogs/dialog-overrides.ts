// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useSyncExternalStore } from 'react'
import { versionNewer, type DialogSummary } from '../../../shared/model'
import type { DialogPinSnapshot } from '../../../shared/dialog-pins'
import type { ManualUnreadSnapshot } from '../../../shared/manual-unread'
import { effectiveUnreadCount } from '../../../shared/manual-unread'
import { desktop } from '../app/store'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { tr } from '../../../shared/i18n'

// Optimistic dialog flags: the row shows the requested state immediately and
// falls back to the server list when the write is rejected or observed.
// B104 (b): a flag is a request, not a second copy of the list. tdesktop applies changeDialogUnreadMark and a pin at
// once and lets the server's dialog list overwrite them (data_histories.cpp:516-527); here, once the server has
// answered (saved) and a copy newer than the one the request was made on has come, that copy is what the row shows,
// whatever it says. Every answer writes that copy: the chat for the mark (setMorseChatUnread tx.update), this
// account's dialogStates document for a pin (writeDialogPin) — so a newer copy always follows the answer.
interface Flag { value: boolean; id: string; version: string; answered?: boolean; at?: number }
interface Override { pinned?: Flag; unread?: Flag }
// Under the account that asked, as a message's waiting change is (history/message-overlay.ts): two of one computer may be in the same chat.
const overrides = new Map<string, Override>()
const keyOf = (accountUid: string, chatId: string): string => `${accountUid}\n${chatId}`
const checked = new Set<string>()
let version = 0
const listeners = new Set<() => void>()
function touch(): void { version++; for (const listener of [...listeners]) listener() }
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useDialogOverrides(): number { return useSyncExternalStore(subscribe, () => version) }

function clear(at: string, key: keyof Override, id?: string): void {
  const current = overrides.get(at)
  if (!current?.[key] || (id && current[key]!.id !== id)) return
  const next = { ...current }; delete next[key]
  if (next.pinned || next.unread) overrides.set(at, next); else overrides.delete(at)
  touch()
}

// The pin's copy is its dialogStates document (pinVersion, '' while there is none); the mark's is the chat.
const copy = (key: keyof Override, dialog: DialogSummary): string => key === 'pinned' ? dialog.pinVersion : dialog.version
function overtaken(override: Override | undefined, key: keyof Override, dialog: DialogSummary): boolean {
  const flag = override?.[key]
  return Boolean(flag?.answered && versionNewer(copy(key, dialog), flag.version))
}
function answered(at: string, key: keyof Override, id: string): void {
  const current = overrides.get(at), flag = current?.[key]
  if (!current || !flag || flag.id !== id || flag.answered) return
  overrides.set(at, { ...current, [key]: { ...flag, answered: true } }); touch()
}

export function dialogFlags(accountUid: string, dialog: DialogSummary): { pinned: boolean; unread: number; marked: boolean } {
  const override = overrides.get(keyOf(accountUid, dialog.id))
  const pinned = override?.pinned && !overtaken(override, 'pinned', dialog) ? override.pinned.value : dialog.pinned
  if (override?.unread && !overtaken(override, 'unread', dialog)) return { pinned, unread: override.unread.value ? dialog.unreadCount : 0, marked: override.unread.value && dialog.unreadCount === 0 }
  return { pinned, unread: dialog.unreadCount, marked: dialog.markedUnread && dialog.unreadCount === 0 }
}

// P2 gaps-40 R2 (data_histories.cpp:541 · :341-343): the unread a row shows, its «읽음 / 읽지 않음» override included — the folder
// counts, the unread tab and the archive badge read this, so they move with the row.
export function shownUnreadCount(accountUid: string, dialog: DialogSummary): number { const flags = dialogFlags(accountUid, dialog); return Math.max(flags.unread, flags.marked ? 1 : 0) }

export async function setPinned(accountUid: string, dialog: DialogSummary, pinned: boolean): Promise<void> {
  const id = crypto.randomUUID(), at = keyOf(accountUid, dialog.id)
  overrides.set(at, { ...overrides.get(at), pinned: { value: pinned, id, version: dialog.pinVersion, at: Date.now() / 1000 } }); touch()
  try { await window.morse.setDialogPin(accountUid, { id, chatId: dialog.id, pinned, version: dialog.pinVersion }) }
  catch (error) { clear(at, 'pinned', id); controller.toast(errorText(error, tr('고정 상태를 바꾸지 못했습니다.')), 'error') }
}

export async function setUnread(accountUid: string, dialog: DialogSummary, markedUnread: boolean): Promise<void> {
  const id = crypto.randomUUID(), at = keyOf(accountUid, dialog.id)
  overrides.set(at, { ...overrides.get(at), unread: { value: markedUnread, id, version: dialog.version } }); touch()
  try { await window.morse.setManualUnread(accountUid, { id, chatId: dialog.id, markedUnread, version: dialog.version }) }
  catch (error) { clear(at, 'unread', id); controller.toast(errorText(error, tr('읽음 표시를 바꾸지 못했습니다.')), 'error') }
}

// gaps-3 #8: a list's «모두 읽음으로 표시» reads its chats one at a time, each as the row's «읽음으로 표시» does (read to the
// newest, the mark gone), and stops at the first refusal with one toast — false then — rather than a toast a chat.
export async function markAllRead(accountUid: string, dialogs: DialogSummary[]): Promise<boolean> {
  for (const dialog of dialogs) {
    const id = crypto.randomUUID(), at = keyOf(accountUid, dialog.id)
    overrides.set(at, { ...overrides.get(at), unread: { value: false, id, version: dialog.version } }); touch()
    try { await window.morse.setManualUnread(accountUid, { id, chatId: dialog.id, markedUnread: false, version: dialog.version }) }
    catch (error) { clear(at, 'unread', id); controller.toast(errorText(error, tr('읽음 표시를 바꾸지 못했습니다.')), 'error'); return false }
  }
  return true
}

// #1189: the chosen chats pinned or let go, read or marked, one request after another (main takes one at a time) and all shown at once. In the order given: a
// later pin stands higher. A row this device keeps itself (a channel's, the notes) is a function, called when its turn comes, so that it keeps its place
// among them. What the server refused goes back and is answered; none of them says so by itself.
const together = new Set<string>()
export async function changeChats(accountUid: string, key: 'pinned' | 'unread', value: boolean, items: readonly (DialogSummary | (() => unknown))[]): Promise<string[]> {
  const now = Date.now() / 1000, failed: string[] = [], unknown: string[] = []
  const asked = items.map((item, index) => {
    if (typeof item === 'function') return item
    const id = crypto.randomUUID(), at = keyOf(accountUid, item.id)
    together.add(id); overrides.set(at, { ...overrides.get(at), [key]: { value, id, version: copy(key, item), at: now + index / 1000 } })
    return { id, at, given: item }
  })
  touch()
  for (const item of asked) {
    if (typeof item === 'function') { await item(); continue }
    // As the chat is at its turn: it may have had a message since.
    const { id, at, given } = item, dialog = desktop.value?.dialogs?.find(each => each.id === given.id) ?? given, current = overrides.get(at)
    if (current?.[key]?.id === id) overrides.set(at, { ...current, [key]: { ...current[key], version: copy(key, dialog) } })
    const request = { id, chatId: dialog.id, version: copy(key, dialog) }
    const state = await (key === 'pinned' ? window.morse.setDialogPin(accountUid, { ...request, pinned: value }) : window.morse.setManualUnread(accountUid, { ...request, markedUnread: value })).catch(() => 'rejected' as const)
    if (state === 'rejected') { clear(at, key, id); failed.push(dialog.id) }
    else if (state === 'uncertain') unknown.push(dialog.id)
    else answered(at, key, id)
  }
  // One whose answer was lost is asked about after the others: main reads nothing while it writes.
  for (const chatId of unknown) await (key === 'pinned' ? window.morse.checkDialogPin(accountUid, chatId) : window.morse.checkManualUnread(accountUid, chatId)).catch(() => {})
  for (const item of asked) if (typeof item !== 'function') { if (unknown.includes(item.given.id)) clear(item.at, key, item.id); together.delete(item.id) }
  return failed
}

// B502: a dropped order shows at once, the way a pin does: each chat stands at the rank it was given until a pin copy
// newer than the one the order was made on has come after the answer (or the chat is no longer pinned there).
interface Order { rank: number; id: string; version: string; answered?: boolean }
const orders = new Map<string, Order>()
function clearOrder(id: string): void {
  let changed = false
  for (const [at, order] of orders) if (order.id === id) { orders.delete(at); changed = true }
  if (changed) touch()
}
// Where a chat stands among the pinned rows, highest first, on the clock inquiry rows use (pinnedAt).
export function pinRank(accountUid: string, dialog: DialogSummary): number {
  const at = keyOf(accountUid, dialog.id), order = orders.get(at), override = overrides.get(at)
  if (order) return order.rank
  const flag = override?.pinned
  if (flag?.value && !dialog.pinned && !overtaken(override, 'pinned', dialog)) return flag.at ?? Infinity
  return dialog.pinRank ?? 0
}
// A pin or an order of this chat not yet settled keeps a new drag from starting over it.
export function pinUnsettled(accountUid: string, dialog: DialogSummary): boolean {
  const at = keyOf(accountUid, dialog.id)
  return Boolean(overrides.get(at)?.pinned || orders.has(at))
}
export async function setPinOrder(accountUid: string, chats: readonly { dialog: DialogSummary; rank: number }[]): Promise<void> {
  if (!chats.length) return
  const id = crypto.randomUUID()
  for (const { dialog, rank } of chats) orders.set(keyOf(accountUid, dialog.id), { rank, id, version: dialog.pinVersion })
  touch()
  try {
    await window.morse.setDialogPinOrder(accountUid, { id, chats: chats.map(({ dialog, rank }) => ({ chatId: dialog.id, version: dialog.pinVersion, rank })) })
    let changed = false
    for (const order of orders.values()) if (order.id === id && !order.answered) { order.answered = true; changed = true }
    if (changed) touch()
  } catch (error) { clearOrder(id); controller.toast(errorText(error, tr('고정 순서를 바꾸지 못했습니다.')), 'error') }
}

export function reconcileDialogs(accountUid: string, dialogs: readonly DialogSummary[]): void {
  for (const dialog of dialogs) {
    const at = keyOf(accountUid, dialog.id), order = orders.get(at)
    if (order && (!dialog.pinned || (order.answered && versionNewer(dialog.pinVersion, order.version)))) { orders.delete(at); touch() }
    const override = overrides.get(at)
    if (!override) continue
    if (override.pinned && (override.pinned.value === dialog.pinned || overtaken(override, 'pinned', dialog))) clear(at, 'pinned')
    if (override.unread && ((effectiveUnreadCount(dialog) > 0) === override.unread.value || overtaken(override, 'unread', dialog))) clear(at, 'unread')
  }
}

export function reconcilePin(accountUid: string, state: DialogPinSnapshot | null): void {
  const at = state ? keyOf(accountUid, state.chatId) : '', flag = state && overrides.get(at)?.pinned
  if (!state || !flag || flag.id !== state.id || together.has(state.id)) return
  if (state.state === 'rejected') { clear(at, 'pinned', state.id); controller.toast(state.message || tr('고정 상태를 바꾸지 못했습니다.'), 'error') }
  else if (state.state === 'observed') clear(at, 'pinned', state.id)
  else if (state.state === 'saved') answered(at, 'pinned', state.id)
  else if (state.state === 'uncertain' && !state.checking && !checked.has(state.id)) {
    checked.add(state.id)
    void window.morse.checkDialogPin(accountUid, state.chatId).catch(() => clear(at, 'pinned', state.id))
  }
}

export function reconcileUnread(accountUid: string, state: ManualUnreadSnapshot | null): void {
  const at = state ? keyOf(accountUid, state.chatId) : '', flag = state && overrides.get(at)?.unread
  if (!state || !flag || flag.id !== state.id || together.has(state.id)) return
  if (state.state === 'rejected') { clear(at, 'unread', state.id); controller.toast(state.message || tr('읽음 표시를 바꾸지 못했습니다.'), 'error') }
  else if (state.state === 'observed') clear(at, 'unread', state.id)
  else if (state.state === 'saved') answered(at, 'unread', state.id)
  else if (state.state === 'uncertain' && !state.checking && !checked.has(state.id)) {
    checked.add(state.id)
    void window.morse.checkManualUnread(accountUid, state.chatId).catch(() => clear(at, 'unread', state.id))
  }
}
