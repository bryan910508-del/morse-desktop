import { callIsNews } from './call-line'
import { compareTop, wholeMilliseconds, type ChatMessage, type DialogSummary } from './model'
import { readCovers, readCursor, type PostReadMark, type ReadCursor } from './read-receipts'

// F-MB-003: where a room with unread messages opens — tdesktop's ShowAtUnreadMsgId. The first unread message goes to the
// top under «읽지 않은 메시지» only when the read boundary is in the loaded page; otherwise tdesktop reads the page around
// it (HistoryWidget::firstLoadMessages, loadAroundId, history_widget.cpp:4998-5009), which here is 'around'. A room with
// no read position counts back within its page, or reads from its start when the page holds fewer (B602 · B604 덧).
export type UnreadEntry = { kind: 'message'; id: string } | { kind: 'bottom' } | { kind: 'around' }

// B604 (contracts/B604-first-unread-candidates.md): the first unread is a message the server counts — readEligible, the
// server's rule (firestore-values.ts decodeMessage: someone's message, and of the service lines a channel post copy, an
// auto-delete notice and a member line) — whatever its kind, as tdesktop takes the first message not sent by this
// account (History::calculateFirstUnreadMessage, history.cpp:2131-2152). Leaving every service line out put the divider
// a line late, or nowhere, in a room whose first unread was a member line.
// B604 덧 (reports/server/2026-11-12-b602-b604-apps-crosscheck.md §4, review 12:2x): #5 a message with no sender is not
// counted (talky-shared morse-read-marker.js isUnreadForReader), and #1 in a channel's discussion room a post copy the
// channel post read mark covers was read in the channel (postCovered).
// #420: a call's line is counted only when the one called missed it (the same isUnreadForReader); one answered, declined or failed is read past.
export function unreadCandidate(message: ChatMessage, cursor: ReadCursor | null | undefined, self: string, postMark?: PostReadMark | null): boolean {
  return Boolean(message.senderId) && message.senderId !== self && message.readEligible && (message.kind !== 'call' || callIsNews(message.call)) && !postCovered(message, postMark) &&
    !readCovers(cursor, readCursor(message.position))
}

// B604 덧 #1: talky-shared morse-channel-post-read.js isChannelPostCovered — a post copy (chpost_{postId}) at or before
// the mark: its own post always, else earlier in ms, or the same ms with a smaller post id. Android ChannelPostMark.covers
// and iOS postReadMark keep the same rule.
export function postCovered(message: ChatMessage, mark: PostReadMark | null | undefined): boolean {
  if (!mark || message.kind !== 'channelPost') return false
  const postId = message.channelPost?.postId || (message.id.startsWith('chpost_') ? message.id.slice('chpost_'.length) : '')
  // B623 pair (review 10:0x): in whole milliseconds, as isChannelPostCovered (toMillis).
  return Boolean(postId) && markCovers(mark, postId, wholeMilliseconds(message.position))
}
// The same, of the post itself (#818: a banner told from the channel, main/accounts/channel-new-posts.ts).
export function markCovers(mark: PostReadMark, postId: string, at: number): boolean {
  return postId === mark.postId || at < mark.at || (at === mark.at && postId < mark.postId)
}

export function unreadEntry(page: { messages: ChatMessage[]; hasMore: boolean }, unreadCount: number, cursor: ReadCursor | null | undefined, self: string,
  postMark?: PostReadMark | null, row?: Pick<DialogSummary, 'top' | 'topMessageId'> | null): UnreadEntry {
  if (!page.messages.length) return { kind: 'bottom' }
  if (cursor) {
    // B610-D: with a read position the messages decide, not the count. The list's count is bumped by the server after
    // the message is written and comes in another stream; a count still at 0 opened at the bottom a room whose page held
    // the new message (tdesktop: History::calculateFirstUnreadMessage from the held messages and the read position).
    const first = page.messages.find(message => unreadCandidate(message, cursor, self, postMark))
    // The boundary is loaded when a loaded message is covered by the read position, or the page is the whole history.
    const reaches = !page.hasMore || page.messages.some(message => readCovers(cursor, readCursor(message.position)))
    if (!reaches) return unreadCount > 0 || first ? { kind: 'around' } : { kind: 'bottom' }
    return first ? { kind: 'message', id: first.id } : { kind: 'bottom' }
  }
  if (!(unreadCount > 0)) {
    // #408: 0 speaks of the row's newest line and what is before it (one room document); what the page holds after that line
    // came since and is unread — tdesktop adds one to the count with each message it adds (History::newItemAdded,
    // history.cpp:1719-1727). A row that is up to date has nothing after it: all read, or a talk from before one was added.
    const since = row ? page.messages.find(message => compareTop(row, message.position) < 0 && unreadCandidate(message, null, self, postMark)) : undefined
    return since ? { kind: 'message', id: since.id } : { kind: 'bottom' }
  }
  // No read position: within the page the count picks the message — counted over the messages the server counts
  // (B604 덧 #2, iOS firstUnreadIdWithoutReadPosition), not over my own or service lines it does not count. B602: more
  // unread than the page holds used to open at the bottom; the first unread is read from before the room's first
  // message (noReadPosition), as tdesktop and TA read from the start when there is no inbox boundary — the main jump
  // (session.ts jumpUnread). The whole history with fewer than the count: its first unread.
  const unread = page.messages.filter(message => unreadCandidate(message, null, self, postMark))
  if (unread.length >= unreadCount) return { kind: 'message', id: unread[unread.length - unreadCount]!.id }
  if (page.hasMore) return { kind: 'around' }
  return unread.length ? { kind: 'message', id: unread[0]!.id } : { kind: 'bottom' }
}

// With one topic chosen a room opens at that topic's own first unread: of the messages from `id` on, the first the topic shows and that counts — none: at its
// end (null). The topic the person chose is never changed by opening the room. A message this page does not hold is left as it is.
export function entryInTopic(messages: readonly ChatMessage[], id: string, shown: (message: ChatMessage) => boolean, counts: (message: ChatMessage) => boolean = () => true): string | null {
  const from = messages.findIndex(message => message.id === id)
  if (from < 0) return id
  return messages.slice(from).find(message => shown(message) && (message.id === id || counts(message)))?.id ?? null
}
// Whether the chosen topic hides something still unread: the room at its end is not read whole then (visible-read.ts).
export function unreadHidden(messages: readonly ChatMessage[], shown: (message: ChatMessage) => boolean, counts: (message: ChatMessage) => boolean): boolean {
  return messages.some(message => !shown(message) && counts(message))
}

// B598: where a room opened for a notice's message (this account's own message, or the one a reaction was put on) opens
// — tdesktop's showHistory(peer, showAtMsgId): a message the loaded history already holds is shown at once
// (History::isReadyFor, history.cpp:3090-3091 → countInitialScrollTop, history_widget.cpp:8448-8459); any other is read
// around first and nothing is drawn before it (firstLoadMessages / delayedShowAt, :3259-3272, :5015-5018). So the first
// page is either the one with the message ('here', no round trip) or not shown at all ('around'), never the tail first.
export type MessageEntry = { kind: 'here'; id: string } | { kind: 'around'; id: string }
export function messageEntry(page: { messages: readonly Pick<ChatMessage, 'id'>[] }, messageId: string): MessageEntry {
  return page.messages.some(message => message.id === messageId) ? { kind: 'here', id: messageId } : { kind: 'around', id: messageId }
}
// The page a room waits for (the first unread's or a notice's message): ready, and around the message it was read for.
// Review 11-25 12:0x: the window centres and marks a focus that is new — another message, or the same one jumped to again
// (focusSeq), as tdesktop shows a message every time it is asked for (showHistory → countInitialScrollTop,
// history_widget.cpp:3259-3305 · :8445-8470 @42f8a36d4). A later snapshot of the same jump (a message came, a read) is not.
export function focusMoved<T extends { focusMessageId?: string; focusSeq?: number }>(previous: { focusMessageId?: string; focusSeq?: number }, next: T): next is T & { focusMessageId: string } {
  return Boolean(next.focusMessageId) && (next.focusMessageId !== previous.focusMessageId || next.focusSeq !== previous.focusSeq)
}
export function entryPageArrived(page: { status: string; focusMessageId?: string }): boolean {
  return page.status === 'ready' && Boolean(page.focusMessageId)
}
