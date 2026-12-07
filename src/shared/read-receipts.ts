import type { MessagePosition } from './model'
import { wholeMilliseconds } from './model'

// Railway compares Timestamp.toMillis() then ASCII ID. History pagination keeps
// its separate nanosecond cursor; never replace that cursor with this wire value.
export interface ReadCursor { at: number; id: string }
// B604 덧 #1: a channel post read mark (ms, then post id), as the server keeps it on the discussion room.
export interface PostReadMark { at: number; postId: string }
export interface ReadAcknowledgement { cursor: ReadCursor; unreadCount: number; alreadyExisted: boolean }
export interface ReadSyncState { state: 'ready' | 'pending' | 'error'; message: string }
export const idleReadSync: ReadSyncState = { state: 'ready', message: '' }
// B602 (contracts/B600-B602-read-position-forms.md): a room this account has no read position in (a 1:1 it was sent
// to and never read, a notice, an inquiry, a group made for it) is read from before its first message — TA's
// Math.max(1, inbox_max) (MessagesStorage.java:9133-9134). An empty id is before every message of that millisecond.
export const noReadPosition: ReadCursor = Object.freeze({ at: 0, id: '' })
// Self-review 4 D2 (review 09:3x): in the server's unit — whole milliseconds, then the id — as the server, Android ReadOrder
// and iOS compare read positions; a message written with microseconds is read or not as the server counts it.
export function readCursor(position: MessagePosition): ReadCursor { return { at: wholeMilliseconds(position), id: position.id } }
export function compareReadCursor(a: ReadCursor, b: ReadCursor): number {
  return a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}
export function readCovers(cursor: ReadCursor | null | undefined, target: ReadCursor): boolean {
  if (!cursor) return false
  // The authoritative ID also identifies the exact target when Firestore's
  // fromMillis() round trip loses sub-microsecond floating-point precision.
  if (cursor.id && cursor.id === target.id) return true
  return cursor.id ? compareReadCursor(cursor, target) >= 0 : cursor.at > target.at
}

// History::outboxReadTillId: a room keeps one boundary up to which what this account sent has been read
// (History::isServerSideUnread compares a message with it), and it only moves forward (History::outboxRead). In a
// group it is where the furthest reader has come — what iOS and Android show as read once anyone has read it; there
// is no count of readers. The boundary is the furthest of the other people's read positions.
export function outboxReadTill(positions: Readonly<Record<string, ReadCursor>>, peers: readonly string[]): ReadCursor | null {
  let furthest: ReadCursor | null = null
  for (const uid of peers) {
    const cursor = positions[uid]
    if (cursor && (!furthest || compareReadCursor(cursor, furthest) > 0)) furthest = cursor
  }
  return furthest
}
