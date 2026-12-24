// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { randomUUID } from 'node:crypto'
import type { DialogPreferenceChange } from '../network/dialog-preference-write'

// #668 (review 12-24): what this device chose for a chat — its mute, its sound, its archive — on the way to the account's document. A write that
// did not get there was dropped, so a mute chosen without a line stayed on this device alone. It is kept, as tdesktop's request waits in its
// session until the line is back, and goes then with what the chat's settings are by then; a newer choice for the same chat carries the older.
// Kept while the app runs only, as tdesktop's. A refusal is not told apart from a line lost while signing, so it is tried a few times.
export const preferenceTries = 5
export interface PreferenceWrite { operationId: string; changed: readonly DialogPreferenceChange[]; muteUntil?: number; silent?: boolean }
interface Waiting { changed: Set<DialogPreferenceChange>; muteUntil: number | undefined; silent: boolean | undefined; tries: number; turn: number; failed: string | null }

export class DialogPreferenceSends {
  private readonly waiting = new Map<string, Waiting>()
  private closed = false
  // ready: there is a line and the account is open; without it a choice waits and no try is counted.
  constructor(private readonly ready: () => boolean, private readonly write: (chatId: string, write: PreferenceWrite) => Promise<void>,
    private readonly document: { wrote(chatId: string, operationId: string): void; unsent(chatId: string, operationId: string): void; writeFailed(chatId: string, operationId: string): void },
    private readonly now = Date.now) {}

  send(chatId: string, changed: readonly DialogPreferenceChange[], extra: { muteUntil?: number; silent?: boolean } = {}): void {
    if (this.closed) return
    const item = this.waiting.get(chatId) ?? { changed: new Set(), muteUntil: undefined, silent: undefined, tries: 0, turn: 0, failed: null }
    for (const change of changed) item.changed.add(change)
    if (changed.includes('muted')) item.muteUntil = extra.muteUntil
    if (changed.includes('sound')) item.silent = extra.silent
    item.tries = 0; this.waiting.set(chatId, item); void this.go(chatId, item)
  }
  // The line is back (reachability.ts).
  retryNow(): void { for (const [chatId, item] of [...this.waiting]) if (item.failed) void this.go(chatId, item) }
  close(): void { this.closed = true; this.waiting.clear() }

  private async go(chatId: string, item: Waiting): Promise<void> {
    const before = item.failed; item.failed = null
    // A mute for a while that ended meanwhile is over on every device: there is nothing to tell.
    if (item.changed.has('muted') && item.muteUntil !== undefined && item.muteUntil * 1000 <= this.now()) item.changed.delete('muted')
    if (!item.changed.size) { this.waiting.delete(chatId); if (before) this.document.writeFailed(chatId, before); return }
    const turn = ++item.turn, operationId = randomUUID(), latest = (): boolean => !this.closed && this.waiting.get(chatId) === item && item.turn === turn
    this.document.wrote(chatId, operationId)
    if (!this.ready()) { item.failed = operationId; this.document.unsent(chatId, operationId); return }
    try {
      await this.write(chatId, { operationId, changed: [...item.changed], ...(item.changed.has('muted') && item.muteUntil !== undefined ? { muteUntil: item.muteUntil } : {}),
        ...(item.changed.has('sound') && item.silent !== undefined ? { silent: item.silent } : {}) })
      if (latest()) this.waiting.delete(chatId)
    } catch {
      if (!latest()) return // The newer one carries this one's changes.
      if (++item.tries >= preferenceTries) { this.waiting.delete(chatId); this.document.writeFailed(chatId, operationId); return }
      item.failed = operationId; this.document.unsent(chatId, operationId)
    }
  }
}
