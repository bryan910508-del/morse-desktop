// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { discussionChatPrefix } from './channel-inquiries'
import { compareReadCursor, readCovers, type ReadCursor } from './read-receipts'

// gaps-4 #14: who has read one's own message in a group, as tdesktop's «Seen by N» (WhoReadExists, api_who_reacted.cpp
// :728-783): one's own message, a group, sent within chat_read_mark_expire_period (7 days, :770), the group of at most
// chat_read_mark_size_threshold members (50, :776) — 100 here (#932, contracts/933 §5: as the
// server keeps read times, READ_TIMES_MAX_MEMBERS). Each member's read position is the room's (lastReadAt.{uid} ·
// lastReadMessageId.{uid}); a member has read the message when that position covers it (readCovers, as the read ticks).
export const readByWindowMs = 7 * 86400 * 1000
export const readByMaxMembers = 100
export function readByShown(room: { kind: string; participants: number }, own: boolean, sentAt: number, now: number): boolean {
  return own && room.kind === 'group' && room.participants > 0 && room.participants <= readByMaxMembers && sentAt + readByWindowMs > now
}
// Oneself and withdrawn members are left out; the room's order of members is kept.
export function messageReaders(positions: Readonly<Record<string, ReadCursor>>, participants: readonly string[], self: string, withdrawn: readonly string[], target: ReadCursor): string[] {
  const gone = new Set(withdrawn)
  return participants.filter(uid => uid !== self && !gone.has(uid) && readCovers(positions[uid], target))
}

// #87 (contracts/read-times.md §1-2, server 574db1c6): when a member read message M — of their read moves (oldest first, each
// the read position then and the server time it moved), the first whose position covers M; a move older than the 7 days the
// server keeps is not taken. None: read, the time not known (read before the record began, or pushed out of its 32).
// Telegram shows each reader's date (TI MessageReadStats.swift:46-56 readParticipantDate, TA MessageSeenView.java:91).
export interface ReadMove { at: ReadCursor; readAt: number }
export function readTimeOf(moves: readonly ReadMove[], target: ReadCursor, now: number): number | null {
  for (const move of moves) if (move.readAt + readByWindowMs > now && readCovers(move.at, target)) return move.readAt
  return null
}

// #933 (contracts/933-group-unread-count.md, the user 12-25 03:36 · 03:39): how many have not read one's own message in a group, beside its time — the members
// but oneself and the withdrawn, less those whose read position covers it (messageReaders' rule). Telegram has only the menu's list. A group of up to
// readByMaxMembers, private or public; not a channel's discussion room. From the room this account already listens to: nothing is asked for it.
export function unreadCounted(room: { id: string; kind: string; participantUids: readonly string[]; discussion?: boolean }): boolean {
  return room.kind === 'group' && !room.discussion && !room.id.startsWith(discussionChatPrefix) && room.participantUids.length <= readByMaxMembers
}
// The members' read positions once in order, so a row finds its number by halves and not member by member.
export interface UnreadTally { others: number; unread(target: ReadCursor): number }
export function unreadTally(positions: Readonly<Record<string, ReadCursor>>, participants: readonly string[], self: string, withdrawn: readonly string[]): UnreadTally {
  const gone = new Set(withdrawn), people = [...new Set(participants)].filter(uid => uid !== self && !gone.has(uid))
  const reads = people.flatMap(uid => positions[uid] ?? []).sort(compareReadCursor), named = new Map<string, ReadCursor[]>()
  for (const read of reads) if (read.id) named.set(read.id, [...named.get(read.id) ?? [], read])
  return { others: people.length, unread: target => {
    let low = 0, high = reads.length
    while (low < high) { const middle = (low + high) >> 1; if (compareReadCursor(reads[middle]!, target) < 0) low = middle + 1; else high = middle }
    // readCovers: a position naming this very message covers it, its time a little before the message's or not.
    const sameMessage = named.get(target.id)?.filter(read => compareReadCursor(read, target) < 0).length ?? 0
    return people.length - (reads.length - low) - sameMessage
  } }
}
// The furthest each member has been seen to read while the room is open: a position kept on disk, or one that came late, takes no reader back.
export function furthestReads(kept: Readonly<Record<string, ReadCursor>>, positions: Readonly<Record<string, ReadCursor>>): Record<string, ReadCursor> {
  const furthest = { ...kept }
  for (const [uid, read] of Object.entries(positions)) { const before = furthest[uid]; if (!before || compareReadCursor(read, before) > 0) furthest[uid] = read }
  return furthest
}
