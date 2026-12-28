import { canForwardMessage } from './forward'
import { maxForwardMessages } from './forward-batch'
import { selectedMessagesText } from './message-copy'
import type { ChatMessage } from './model'
import { tr } from './i18n'

// What can be done with the chosen messages, written once for the selection bar and the menu on a chosen message.
export interface SelectionActions { copy: boolean; forward: boolean; delete: boolean }
// `removable`: whether the room lets a message be deleted at all (B327b — not someone else's in a discussion room).
// `contentAllowed`: false in a protected room, which neither copies nor forwards (backlog #80, tdesktop
// hasCopyRestrictionForSelected, history_inner_widget.cpp:3946, and its forward's !allowsForwarding()).
export function selectionActions(messages: ChatMessage[], removable: (message: ChatMessage) => boolean = () => true, contentAllowed = true): SelectionActions {
  const some = messages.length > 0
  return {
    copy: some && contentAllowed && selectedMessagesText(messages, () => '') !== '',
    forward: some && messages.length <= maxForwardMessages && messages.every(message => canForwardMessage(message, !contentAllowed)),
    delete: some && messages.length <= 100 && messages.every(message => Boolean(message.version) && removable(message))
  }
}
// Review 20:4x (tdesktop history_view_top_bar_widget.cpp @42f8a36d4): the selection bar's buttons — «Forward» then «Delete»
// (:120-123 · :1170-1180), each only when every chosen message can do it (:1488-1490 · :1333-1336), with the count inside
// (:1515-1517). None: the bar does not come (showSelectedState, :1482-1485). No copy button: Cmd/Ctrl+C and the menu copy.
// tdesktop's «Send now» is for its scheduled messages' screen; Desktop's scheduled list has no selection.
export type SelectionBarButton = { kind: 'forward' | 'delete'; label: string }
export function selectionBarButtons(can: Pick<SelectionActions, 'forward' | 'delete'>, count: number): SelectionBarButton[] {
  if (count < 1) return []
  return [...(can.forward ? [{ kind: 'forward' as const, label: tr('전달 {0}', [count]) }] : []),
    ...(can.delete ? [{ kind: 'delete' as const, label: tr('삭제 {0}', [count]) }] : [])]
}
// Whether the bar stands: tdesktop's rule for a selection of something (a button every chosen message can use), and —
// self-review B1 · B2 — for a selection of nothing (the menu's «메시지 선택», iOS's entry, or the chosen ones gone) the bar
// with «취소» alone, the way out of it (tdesktop has no selection of nothing).
export function selectionBarShown(selecting: boolean, count: number, buttons: readonly SelectionBarButton[]): boolean {
  return selecting && (count === 0 || buttons.length > 0)
}
// B61 (Telegram history_inner_widget.cpp:3541-3551, 3732-3759): the menu on a chosen message, in Telegram's order —
// copy, forward when every chosen message can go, delete when every one can be deleted, and clearing the selection.
// Telegram's translate, unpin and download rows are left out: the selection bar has none of them.
export type SelectionMenuRow = 'copy' | 'forward' | 'delete' | 'clear'
export function selectionMenuRows(can: SelectionActions): SelectionMenuRow[] {
  return [...(can.copy ? ['copy' as const] : []), ...(can.forward ? ['forward' as const] : []), ...(can.delete ? ['delete' as const] : []), 'clear']
}
// P2 gaps-4 #6: tdesktop's «Select up to here» (history_inner_widget.cpp:3236-3287): from the chosen message nearest to
// `target` up to it, every message between (ids: the ones that can be chosen, in the history's order), as many as fit
// under MaxSelectedItems 100 (config.h:13); null when there is nothing to add.
export const maxSelectedMessages = 100
// P2 gaps-35 S2: a click on a message chooses it or takes it off; the 101st is not added, as drag and «여기까지 선택» stop at
// 100 and tdesktop's every way does (history_inner_widget.cpp:6021-6039, MaxSelectedItems, config.h:13).
export function toggleSelection(list: readonly string[] | null, id: string): string[] {
  const chosen = list ?? []
  if (chosen.includes(id)) return chosen.filter(item => item !== id)
  return chosen.length < maxSelectedMessages ? [...chosen, id] : [...chosen]
}
export function selectUpTo(ids: readonly string[], selected: readonly string[], target: string): string[] | null {
  const to = ids.indexOf(target)
  if (to < 0 || !selected.length || selected.includes(target)) return null
  let nearest = -1
  for (const id of selected) { const at = ids.indexOf(id); if (at >= 0 && (nearest < 0 || Math.abs(at - to) < Math.abs(nearest - to))) nearest = at }
  if (nearest < 0) return null
  const room = maxSelectedMessages - selected.length
  if (room <= 0) return null
  // In the history's order from the upper end, as tdesktop's collectBetween(start, end, left) takes them.
  const between = nearest < to ? ids.slice(nearest + 1, to + 1) : ids.slice(to, nearest)
  const added = between.filter(id => !selected.includes(id)).slice(0, room)
  return added.length ? [...selected, ...added] : null
}
