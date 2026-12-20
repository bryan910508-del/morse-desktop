import { comparePosition, type HistorySnapshot, type MessagePosition } from '../../../shared/model'

// #294 (가)-1 (review 12-17 00:3x): what this window keeps of a room it left at its bottom — the page it showed, its rows'
// measured heights and its scroll — so the room opened again with nothing new is drawn in the frame it opens, settled, as
// tdesktop draws a History it holds (history_widget.cpp:3564-3568 → historyLoaded, the scroll top counted from the
// heights its views keep). Main's answer still comes and is applied over it (revision -1); the page is marked kept, not a
// current snapshot of the listen (B610-D). In memory only, at most 20 rooms; the lock and an account change forget them.
// `heights`: the virtual list's measured sizes by row key (its keys are the entries' string keys; tanstack types them Key = string | number | bigint, so read only).
export interface KeptView { history: HistorySnapshot; heights: ReadonlyMap<unknown, number>; scrollTop: number; width: number; height: number }

const keptRooms = 20
const views = new Map<string, KeptView>()
const keyOf = (accountUid: string, chatId: string): string => `${accountUid}\n${chatId}`

export function keepView(accountUid: string, chatId: string, view: KeptView): void {
  const key = keyOf(accountUid, chatId)
  views.delete(key)
  views.set(key, view)
  while (views.size > keptRooms) {
    const oldest = views.keys().next().value
    if (oldest === undefined) break
    views.delete(oldest)
  }
}

const newestOf = (history: HistorySnapshot): MessagePosition | null =>
  history.messages.reduce<MessagePosition | null>((newest, message) => !newest || comparePosition(message.position, newest) > 0 ? message.position : newest, null)

// Taken once. Not when anything is unread (the room opens at its first unread), the room's newest message is not the
// page's (something came while it was closed — B606's kept page waits for the listen), or a notice's message is to be
// opened at (B598).
export function takeKeptView(accountUid: string, chatId: string, owner: { unreadCount: number; top: MessagePosition | null }, entryMessage: boolean): KeptView | null {
  const key = keyOf(accountUid, chatId), view = views.get(key)
  if (!view) return null
  views.delete(key)
  const newest = newestOf(view.history)
  if (owner.unreadCount > 0 || entryMessage || !owner.top || !newest || comparePosition(owner.top, newest) !== 0) return null
  return { ...view, history: { ...view.history, revision: -1, kept: true, keptStale: false, focusMessageId: undefined, focusSeq: undefined, entry: undefined, unreadWait: undefined } }
}

export function forgetKeptViews(): void { views.clear() }
