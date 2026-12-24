// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { readCovers, type ReadCursor } from './read-receipts'

// gaps-4 #14: who has read one's own message in a group, as tdesktop's «Seen by N» (WhoReadExists, api_who_reacted.cpp
// :728-783): one's own message, a group, sent within chat_read_mark_expire_period (7 days, :770), the group of at most
// chat_read_mark_size_threshold members (50, :776). Each member's read position is the room's (lastReadAt.{uid} ·
// lastReadMessageId.{uid}); a member has read the message when that position covers it (readCovers, as the read ticks).
export const readByWindowMs = 7 * 86400 * 1000
export const readByMaxMembers = 50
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
