import { comparePosition, compareTop, type DialogSummary, type HistorySnapshot, type MessagePosition } from '../../../shared/model'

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

// Taken once. #479: a room with something unread, or whose newest message came after the page (B606), is drawn from it too,
// marked keptStale — as tdesktop draws the History it holds in the frame it opens (history_widget.cpp:3839-3842): kept only
// of a room left at its bottom, so what came since is right below; nothing is read from it and the entry (its first unread)
// is decided on the first current snapshot (history-widget.tsx applyHistory). Not when a notice's message is to be
// opened at (B598), nor a page newer than the room's newest (its newest may be gone). Nor where what was kept may be gone by now: the newest message not named (it expired, or was deleted for
// this account alone), the history cleared, the room closed, or its messages deleting themselves — main leaves those out.
export function takeKeptView(accountUid: string, chatId: string, room: Pick<DialogSummary, 'unreadCount' | 'top' | 'topMessageId' | 'topCleared' | 'restricted' | 'autoDeleteSeconds'> | null, entryMessage: boolean): KeptView | null {
  const key = keyOf(accountUid, chatId), view = views.get(key)
  if (!view) return null
  views.delete(key)
  const newest = newestOf(view.history)
  if (!room || entryMessage || !room.topMessageId || room.topCleared || room.restricted || room.autoDeleteSeconds || !newest || compareTop(room, newest) < 0) return null
  const stale = room.unreadCount > 0 || compareTop(room, newest) > 0
  return { ...view, history: { ...view.history, revision: -1, kept: true, keptStale: stale, focusMessageId: undefined, focusSeq: undefined, entry: undefined, unreadWait: undefined } }
}

// A kept room drawn before main said anything of it stays while main only says it is loading: tdesktop does not empty a
// History it shows to load it. Main's first page replaces it, and so does anything main says instead (a failure, a lost room).
export function staysDrawn(drawn: HistorySnapshot, next: HistorySnapshot): boolean {
  return drawn.kept === true && drawn.revision === -1 && next.status === 'loading' && !next.messages.length
}

export function forgetKeptViews(): void { views.clear() }
