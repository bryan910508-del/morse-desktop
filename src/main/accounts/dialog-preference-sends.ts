// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { randomUUID } from 'node:crypto'
import type { DialogPreferenceChange } from '../network/dialog-preference-write'
import { serverNow } from '../network/server-clock'
import type { ChoiceBefore, DialogChoice } from '../storage/dialog-choice-table'

// #668 (review 12-24): what this device chose for a chat — its mute, its sound, its archive — on the way to the account's document. A write that
// did not get there was dropped, so a mute chosen without a line stayed on this device alone. It is kept, as tdesktop's request waits in its
// session until the line is back, and goes then with what the chat's settings are by then; a newer choice for the same chat carries the older.
// #1147: and kept on this device until it is there (dialog-choice-table.ts). tdesktop keeps it while it runs only; here a chat put away without a line was let
// out of the archive at the next start by the account's older answer, with nothing said, and one that failed five times the same. It is never given up: after a
// few tries in a row it waits a while, or for the line to come back, or for the next start. What another device chose after it is followed instead (overtaken).
// #1161: each of the three by itself, and only where it was chosen: a document written later that has of it what the account had before says nothing of it — a
// phone that muted the chat wrote its whole document, «not archived» with it — so this device's choice stays and is told.
export const preferenceTries = 5
export const preferenceRestMs = 10 * 60_000
export interface KeptChoices { read(): Promise<DialogChoice[]>; put(choice: DialogChoice): Promise<unknown>; drop(chatId: string): Promise<unknown> }
interface AccountDocument { wrote(chatId: string, operationId: string, chosenAt: number): void; unsent(chatId: string, operationId: string): void; writeFailed(chatId: string, operationId: string): void }
export interface PreferenceWrite { operationId: string; changed: readonly DialogPreferenceChange[]; muteUntil?: number; silent?: boolean }
interface Waiting { changed: Set<DialogPreferenceChange>; before: ChoiceBefore; muteUntil: number | undefined; silent: boolean | undefined; chosenAt: number; tries: number; restUntil: number; turn: number; failed: string | null }

const empty = (): Waiting => ({ changed: new Set(), before: {}, muteUntil: undefined, silent: undefined, chosenAt: 0, tries: 0, restUntil: 0, turn: 0, failed: null })

export class DialogPreferenceSends {
  private readonly waiting = new Map<string, Waiting>()
  private closed = false
  // ready: there is a line and the account is open; without it a choice waits and no try is counted.
  constructor(private readonly ready: () => boolean, private readonly write: (chatId: string, write: PreferenceWrite) => Promise<void>,
    private readonly document: AccountDocument, private readonly now = Date.now, private readonly kept: KeptChoices | null = null, private readonly chosen: () => number = serverNow) {}

  // What an earlier run could not tell. Until it is told the account's older document does not take it back; the watch waits for this (after()).
  async load(): Promise<void> {
    const choices = await this.kept?.read() ?? []
    if (this.closed) return
    for (const choice of choices) {
      const item = this.waiting.get(choice.chatId)
      // Chosen again since: that one goes, and carries this one's changes.
      if (item) { for (const change of choice.changed) item.changed.add(change); item.before = { ...item.before, ...choice.before }; this.keep(choice.chatId, item); continue }
      const operationId = randomUUID()
      this.waiting.set(choice.chatId, { ...empty(), changed: new Set(choice.changed), before: { ...choice.before }, chosenAt: choice.chosenAt, failed: operationId })
      this.document.wrote(choice.chatId, operationId, choice.chosenAt); this.document.unsent(choice.chatId, operationId)
    }
    this.retryNow()
  }

  send(chatId: string, changed: readonly DialogPreferenceChange[], extra: { muteUntil?: number; silent?: boolean; before?: ChoiceBefore } = {}): void {
    if (this.closed) return
    const item = this.waiting.get(chatId) ?? empty()
    // Chosen again while it waits: what the account had is what it had before the first of them.
    for (const change of changed) { if (!item.changed.has(change) && extra.before?.[change] !== undefined) item.before[change] = extra.before[change]; item.changed.add(change) }
    if (changed.includes('muted')) item.muteUntil = extra.muteUntil
    if (changed.includes('sound')) item.silent = extra.silent
    item.tries = 0; item.chosenAt = Math.max(0, Math.floor(this.chosen())); this.waiting.set(chatId, item); this.keep(chatId, item); void this.go(chatId, item)
  }
  // The line is back (reachability.ts).
  retryNow(): void { for (const [chatId, item] of [...this.waiting]) if (item.failed) { item.tries = 0; void this.go(chatId, item) } }
  // Something else came from the account: not a sign of a new line, so one that failed a few times in a row rests.
  again(): void { for (const [chatId, item] of [...this.waiting]) if (item.failed && (item.tries < preferenceTries || item.restUntil <= this.now())) void this.go(chatId, item) }
  // Another device wrote after this one chose (dialog-preference-watch.ts): what it chose is the chat's now. Answers what is still this device's, and to be told.
  overtaken(chatId: string, account: Record<DialogPreferenceChange, number>): DialogPreferenceChange[] {
    const item = this.waiting.get(chatId)
    if (!item) return []
    // A mute that has ended since is none.
    const value = (change: DialogPreferenceChange, of: number): number => change === 'muted' && of * 1000 <= this.now() ? 0 : of
    for (const change of [...item.changed]) { const was = item.before[change]; if (was === undefined || value(change, was) !== value(change, account[change])) { item.changed.delete(change); delete item.before[change] } }
    if (!item.changed.size) { this.over(chatId); return [] }
    this.keep(chatId, item)
    return [...item.changed]
  }
  private keep(chatId: string, item: Waiting): void { void this.kept?.put({ chatId, changed: [...item.changed], chosenAt: item.chosenAt, before: { ...item.before } }).catch(() => {}) }
  private over(chatId: string): void { this.waiting.delete(chatId); void this.kept?.drop(chatId).catch(() => {}) }
  close(): void { this.closed = true; this.waiting.clear() }

  private async go(chatId: string, item: Waiting): Promise<void> {
    const before = item.failed; item.failed = null
    // A mute for a while that ended meanwhile is over on every device: there is nothing to tell.
    if (item.changed.has('muted') && item.muteUntil !== undefined && item.muteUntil * 1000 <= this.now()) item.changed.delete('muted')
    if (!item.changed.size) { this.over(chatId); if (before) this.document.writeFailed(chatId, before); return }
    const turn = ++item.turn, operationId = randomUUID(), latest = (): boolean => !this.closed && this.waiting.get(chatId) === item && item.turn === turn
    this.document.wrote(chatId, operationId, item.chosenAt)
    if (!this.ready()) { item.failed = operationId; this.document.unsent(chatId, operationId); return }
    try {
      await this.write(chatId, { operationId, changed: [...item.changed], ...(item.changed.has('muted') && item.muteUntil !== undefined ? { muteUntil: item.muteUntil } : {}),
        ...(item.changed.has('sound') && item.silent !== undefined ? { silent: item.silent } : {}) })
      if (latest()) this.over(chatId)
    } catch {
      if (!latest()) return // The newer one carries this one's changes.
      if (++item.tries >= preferenceTries) item.restUntil = this.now() + preferenceRestMs
      item.failed = operationId; this.document.unsent(chatId, operationId)
    }
  }
}
