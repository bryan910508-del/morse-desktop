// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import type { DialogSummary, HistorySnapshot, MessagePosition } from '../../shared/model'
import { comparePosition, compareTop } from '../../shared/model'
import { readCovers, readCursor } from '../../shared/read-receipts'

// Decide-86c U1 · U2 (contracts/desktop-local-read-overlay-draft.md; review 12-16 14:2x): the reads and marks this device
// decided, shown before the server's recount comes back — Telegram lowers its own count first and asks after
// (data_histories.cpp:338-339 readInboxTill, :538-541), iOS applies the read to its store first (MorseMessageSyncEngine.swift:1134).
// Only what is sure is shown: a read through the newest message is 0; one short of it shows what is left when the chat on
// screen held every message after it (rule 2), else the server's number stands.
// The newest message is told by its own id: `top` is the room's time and carries the chat's id (compareTop, shared/model.ts).
// What the server sends takes over once it covers the read (or holds the mark), a newer message comes, or the hold ends.
export const localReadHoldMs = 120000

type Shown = Pick<DialogSummary, 'id' | 'top' | 'topMessageId' | 'unreadCount' | 'markedUnread' | 'readPositions'>
// Rule 2: what is left after a read short of the newest — the others' messages after it, notices aside — when the window holds
// every message to the newest; undefined when it does not (the server's number stands).
export interface PartialRead { remaining: number; top: MessagePosition }
export function remainingAfter(window: Pick<HistorySnapshot, 'messages' | 'newerAvailable'>, target: MessagePosition, uid: string): number | undefined {
  if (window.newerAvailable || !window.messages.some(message => comparePosition(message.position, target) <= 0)) return undefined
  return window.messages.filter(message => comparePosition(message.position, target) > 0 && message.senderId !== uid && !message.system).length
}

export class LocalReads {
  private readonly reads = new Map<string, { target: MessagePosition; at: number; partial?: PartialRead }>()
  private readonly marks = new Map<string, { marked: boolean; at: number }>()
  constructor(private readonly uid: string, private readonly now: () => number = Date.now) {}

  get size(): number { return this.reads.size + this.marks.size }
  // A read this device saved for sending (read-sync), or «읽음으로 표시» through the newest message.
  record(chatId: string, target: MessagePosition, partial?: PartialRead): void {
    const old = this.reads.get(chatId)
    if (!old || comparePosition(target, old.target) >= 0) this.reads.set(chatId, { target: { ...target }, at: this.now(), ...(partial ? { partial: { remaining: partial.remaining, top: { ...partial.top } } } : {}) })
    this.marks.delete(chatId)
  }
  // «읽음으로 표시»: through the room's newest message, whichever id it has (none known for an old room: by its time).
  recordTop(chatId: string, room: Pick<DialogSummary, 'top' | 'topMessageId'>): void {
    if (room.top) this.record(chatId, { ...room.top, id: room.topMessageId ?? '' }); else this.mark(chatId, false)
  }
  // «읽지 않음 표시» set (true) or taken off with the mark only (false).
  mark(chatId: string, marked: boolean): void { this.marks.set(chatId, { marked, at: this.now() }) }
  // A read the server refused for good: its count stands again, unless this device has read further since.
  refuse(chatId: string, through: MessagePosition): void {
    const read = this.reads.get(chatId)
    if (read && comparePosition(read.target, through) <= 0) this.reads.delete(chatId)
  }
  // A change the server refused: its own state is what stands.
  forget(chatId: string): void { this.reads.delete(chatId); this.marks.delete(chatId) }
  clear(): void { this.reads.clear(); this.marks.clear() }

  // `connected`: only a connected account lets the hold run out — offline, nothing can come to take over.
  apply<T extends Shown>(dialog: T, connected: boolean): T {
    let shown = dialog
    const read = this.reads.get(dialog.id)
    if (read) {
      const newest = Boolean(dialog.top && compareTop(dialog, read.target) <= 0), counted = !newest || dialog.unreadCount === 0
      // The server's read may come a moment before its count: the room read through its newest message stays 0 until the count follows.
      if ((counted && readCovers(dialog.readPositions[this.uid], readCursor(read.target))) || (connected && this.now() - read.at > localReadHoldMs)) this.reads.delete(dialog.id)
      else if (newest && (dialog.unreadCount > 0 || dialog.markedUnread)) shown = { ...shown, unreadCount: 0, markedUnread: false }
      else if (dialog.top && read.partial && comparePosition(read.partial.top, dialog.top) === 0 && dialog.unreadCount > read.partial.remaining) shown = { ...shown, unreadCount: read.partial.remaining }
    }
    const mark = this.marks.get(dialog.id)
    if (mark) {
      if (dialog.markedUnread === mark.marked || (connected && this.now() - mark.at > localReadHoldMs)) this.marks.delete(dialog.id)
      else shown = { ...shown, markedUnread: mark.marked }
    }
    return shown
  }
}
