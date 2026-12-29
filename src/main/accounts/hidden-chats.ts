// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { comparePosition, positionAt, positionMilliseconds, withinCutoff, type DialogSummary, type MessagePosition } from '../../shared/model'
import type { HiddenChatCommand } from '../storage/hidden-chat-table'
import { boolField, documents, stringField, timestamp, type FirestoreDocument, type ReadDialog, type WireObject } from '../network/firestore-values'
import { identifier } from '../../shared/validation'
import { tr } from '../../shared/i18n'

// Telegram's "Delete chat" and "Clear history" for me only (B327, contracts/B327-clear-for-me-account.md). Telegram sends
// both to the server (messages.deleteHistory, just_clear for «clear history» — data/data_histories.cpp:887-897), and the
// account's other devices take them from the updates (api/api_updates.cpp:1906-1909). Morse keeps the boundary on the
// person's side, users/{uid}/historyClears, which only this account reads (setServer). What the device pressed is drawn
// at once from the boundary kept here (`local`) and goes to the server through the history-clear queue; the later of
// the two is the room's boundary for this account. A deleted chat (`removeRow`) stays out of the list until a message
// newer than its boundary arrives, which brings it back with only what came after; a cleared one stays listed.
//
// The local boundaries are read from this device once per session; the list is rebuilt when they arrive, and since a
// rebuild asks for them again, only the first ask reads. A deletion or restore made while that read is on its way is
// newer than what it brings back, so it is not overwritten. A boundary kept here before B327 is put in the queue once
// (`uploaded`).
// joined: the line of this account's coming in (#477), which stays where it is when the room is cleared later.
// #1166 (contracts/1166-recently-deleted-chats.md): a 1:1 deleted for me can be had back until `until` (the server's milliseconds, the last of the document's
// `undo`). Had back, its boundary goes back — a `cutoff` of 0 is none — and `restored` says when, until the room is deleted again.
// #1182 (contracts/1182-restore-chat-deleted-for-both.md): so can one deleted for everyone by this account, and a cleared history. `line`: the boundary that
// last deletion drew for everyone in the room itself; `cleared`: it cleared the history, the room staying in the list. `sees`: had back for this account
// alone — while the room's boundary is still `cutoff`, what it sees starts after `before` (null: from the beginning); `pins`: what was pinned
// for everyone and is this account's again, which the room itself cannot say.
export interface MyHistoryClear { cutoff: MessagePosition; removeRow: boolean; joined?: MessagePosition; until?: number; restored?: string; line?: MessagePosition; cleared?: true; sees?: { cutoff: MessagePosition; before: MessagePosition | null; pins?: string[] } }
interface LocalClear { at: number; removeRow: boolean; uploaded: boolean }

// users/{uid}/historyClears: {kind: 'chat'|'inquiry', roomId, cutoff, messageId, clearedAt, removeRow} (server
// morse-history-clear-for-me.js). The id is not taken apart; kind and roomId say which room.
export function decodeHistoryClears(rows: Iterable<FirestoreDocument>, uid: string): { chats: Map<string, MyHistoryClear>; inquiries: Map<string, MyHistoryClear> } {
  const chats = new Map<string, MyHistoryClear>(), inquiries = new Map<string, MyHistoryClear>()
  const prefix = `${documents}/users/${uid}/historyClears/`
  for (const doc of rows) {
    try {
      if (!doc.name.startsWith(prefix)) continue
      const f = doc.fields, kind = stringField(f, 'kind', 16), roomId = identifier(stringField(f, 'roomId', 160))
      const raw = f.cutoff?.timestampValue
      if (!raw || (kind !== 'chat' && kind !== 'inquiry')) continue
      const line = f.joinCutoff?.timestampValue
      const undo = lastUndo(f.undo), restored = f.restoredAt?.timestampValue
      const value: MyHistoryClear = { cutoff: timestamp(raw, ''), removeRow: boolField(f, 'removeRow'), ...(line ? { joined: timestamp(line, '') } : {}),
        ...undo, ...seesOf(f.sees), ...(restored ? { restored: stamp(timestamp(restored, '')) } : {}) }
      ;(kind === 'chat' ? chats : inquiries).set(roomId, value)
    } catch { /* A document that cannot be read says nothing. */ }
  }
  return { chats, inquiries }
}
// undo: [{cutoff, until, both?, cleared?}], the last deletion last: the row says its words and its days, and having it back undoes them all. Without `both`
// its cutoff is where this account's boundary was before; with it, the room's that it drew.
type Fields = Record<string, WireObject | undefined>
function lastUndo(raw: WireObject | undefined): Pick<MyHistoryClear, 'until' | 'line' | 'cleared'> {
  const list = (raw?.arrayValue as { values?: { mapValue?: { fields?: Fields } }[] } | undefined)?.values, last = Array.isArray(list) ? list.at(-1)?.mapValue?.fields : undefined
  if (!last?.until?.timestampValue) return {}
  return { until: positionMilliseconds(timestamp(last.until.timestampValue, '')), ...(last.both?.booleanValue === true && last.cutoff?.timestampValue ? { line: timestamp(last.cutoff.timestampValue, '') } : {}),
    ...(last.cleared?.booleanValue === true ? { cleared: true as const } : {}) }
}
function seesOf(raw: WireObject | undefined): Pick<MyHistoryClear, 'sees'> {
  const f = (raw?.mapValue as { fields?: Fields } | undefined)?.fields
  return f?.cutoff?.timestampValue ? { sees: { cutoff: timestamp(f.cutoff.timestampValue, ''), before: f.before?.timestampValue ? timestamp(f.before.timestampValue, '') : null, ...pinsOf(f.pins) } } : {}
}
function pinsOf(raw: WireObject | undefined): { pins?: string[] } {
  const values = (raw?.arrayValue as { values?: { stringValue?: string }[] } | undefined)?.values
  const pins = Array.isArray(values) ? values.flatMap(value => { try { return [identifier(value.stringValue)] } catch { return [] } }).slice(0, 200) : []
  return pins.length ? { pins } : {}
}
const stamp = (at: MessagePosition): string => `${at.seconds}:${at.nanoseconds}`
const later = (a: MessagePosition | null, b: MessagePosition | null): MessagePosition | null => !a ? b : !b ? a : comparePosition(a, b) >= 0 ? a : b

export class HiddenChats {
  private readonly local = new Map<string, LocalClear>()
  private server = new Map<string, MyHistoryClear>()
  // The boundary this device cleared a room's history at for everyone ("대화 기록 삭제"); see keepsCleared.
  private readonly cleared = new Map<string, number>()
  // Rooms whose clear is on its way: the server's boundary reaches the list before the callable answers with it.
  private readonly clearing = new Set<string>()
  // #477 (contracts/group-invite-link.md §10-4 2): a joined group's line as the join's answer gave it, until the server's own document of it is here.
  // Never written down: the owner may show the past later, which takes the document away.
  private readonly joined = new Map<string, MessagePosition>()
  private readonly touched = new Set<string>()
  // #1166: what the server's document said of a restore (`restored`) when the room was deleted or cleared here; until it says another, this device's is newer.
  private readonly pressed = new Map<string, string>()
  // Whether a clear of this room still waits here to go to the server (history-clears.ts); so it is while that is not known.
  waiting: (chatId: string) => boolean = () => false
  private state: 'unread' | 'reading' | 'read' = 'unread'
  private closed = false

  constructor(private readonly store: <T>(command: HiddenChatCommand) => Promise<T>,
    private readonly arrived: () => void, private readonly now: () => number = Date.now) {}

  load(): void {
    if (this.closed || this.state !== 'unread') return
    this.state = 'reading'
    Promise.all([this.store<{ chatId: string; hiddenAt: number; removeRow?: boolean; uploaded?: boolean }[]>({ kind: 'hidden-chats-read' }),
      this.store<{ chatId: string; cutoff: number }[]>({ kind: 'cleared-chats-read' })]).then(([rows, clearedRows]) => {
      if (this.closed) return
      if (!Array.isArray(rows) || !Array.isArray(clearedRows)) throw new Error('Unreadable hidden chats')
      for (const row of rows) if (!this.touched.has(row.chatId)) this.local.set(row.chatId, { at: row.hiddenAt, removeRow: row.removeRow !== false, uploaded: row.uploaded === true })
      for (const row of clearedRows) if (!this.cleared.has(row.chatId)) this.cleared.set(row.chatId, row.cutoff)
      this.touched.clear()
      this.state = 'read'
      if (rows.length || clearedRows.length) this.arrived()
    }).catch(() => {
      // Until a read succeeds the list shows every room; the next rebuild asks again.
      if (!this.closed && this.state === 'reading') this.state = 'unread'
    })
  }

  // users/{uid}/historyClears as last received. True when it changed what this account sees.
  setServer(chats: Map<string, MyHistoryClear>): boolean {
    if (this.closed) return false
    const same = chats.size === this.server.size && [...chats].every(([id, value]) => {
      const known = this.server.get(id)
      return known && known.removeRow === value.removeRow && comparePosition(known.cutoff, value.cutoff) === 0 && known.until === value.until && known.restored === value.restored &&
        JSON.stringify([known.line, known.cleared, known.sees]) === JSON.stringify([value.line, value.cleared, value.sees])
    })
    this.server = new Map(chats)
    // #1182 §6: cleared for everyone on another device of this account: the room stays in this one's list too (keepsCleared), after the seven days as well.
    for (const [chatId, { line, cleared }] of chats) if (line && cleared && !this.keepsCleared(chatId, line)) void this.noteCleared(chatId, positionMilliseconds(line))
    for (const [id, line] of this.joined) if (this.has(id, line)) this.joined.delete(id)
    return !same
  }

  private has(chatId: string, line: MessagePosition): boolean { const known = this.server.get(chatId); return known !== undefined && comparePosition(known.cutoff, line) >= 0 }
  // The end of that millisecond in Firestore's whole microseconds, as the document will say it: an open room is read again when its line changes.
  joinedFrom(chatId: string, milliseconds: number): boolean {
    if (this.closed) return false
    const start = positionAt(milliseconds, ''), line = { ...start, nanoseconds: start.nanoseconds + 999_000 }
    if (this.has(chatId, line)) return false
    this.joined.set(chatId, line)
    return true
  }

  // The line the rules may hold this account to (contracts/group-invite-link.md §10-7 1): a list of the room's messages is asked for from after it.
  joinLine(chatId: string): MessagePosition | null { return this.server.get(chatId)?.joined ?? this.joined.get(chatId) ?? null }

  // Its owner shows the past: the server takes the document of that line away, which says nothing to a device it never reached.
  showsPast(chatId: string): void { this.joined.delete(chatId) }

  // A boundary kept here that has not gone to the server yet (B327 §3-5): its moment in milliseconds.
  pendingUploads(): { chatId: string; at: number; removeRow: boolean }[] {
    if (this.closed || this.state !== 'read') return []
    return [...this.local].flatMap(([chatId, value]) => value.uploaded ? [] : [{ chatId, at: value.at, removeRow: value.removeRow }])
  }
  async markUploaded(chatId: string): Promise<void> {
    const value = this.local.get(chatId)
    if (this.closed || !value) return
    value.uploaded = true
    await this.store({ kind: 'hidden-chat-uploaded', chatId }).catch(() => {})
  }

  // The history boundary for a room on this account: a message at or before it is not shown. The one kept here sits just
  // past its moment, since that moment is the last message's (rounded up) and a boundary keeps what lies exactly on it.
  cutoff(chatId: string): MessagePosition | null {
    if (this.closed) return null
    const local = this.standing(chatId), server = this.server.get(chatId)?.cutoff
    return later(later(local ? positionAt(Math.floor(local.at) + 1, '') : null, server && (server.seconds || server.nanoseconds) ? server : null), this.joined.get(chatId) ?? null)
  }

  // #1182 §2-5: the room's own boundary as this account has it. The two share it, so a room had back while either blocks the other keeps it as it is, and
  // only this account's document says from where it reads on; a later deletion for everyone moves the room's, and that word is over.
  roomLine(chatId: string, revoked: MessagePosition | null): MessagePosition | null {
    const sees = this.closed ? undefined : this.server.get(chatId)?.sees
    return sees && revoked && revoked.seconds === sees.cutoff.seconds && revoked.nanoseconds === sees.cutoff.nanoseconds ? sees.before : revoked
  }

  // #1166: a boundary may go back now — the room was had back, here or on another device — so the later one does not always hold: over a restore this
  // device's own stands only while it is newer than that, still on its way to the server or its answer not yet heard.
  private standing(chatId: string): LocalClear | undefined { return this.undone(chatId) ? undefined : this.local.get(chatId) }
  private undone(chatId: string): boolean {
    const local = this.local.get(chatId), restored = this.server.get(chatId)?.restored
    return Boolean(local && restored) && local!.uploaded && this.pressed.get(chatId) !== restored && !this.waiting(chatId)
  }
  // What a restore undid is not kept on this device either: a later start would have it stand again.
  dropUndone(): boolean {
    const gone = this.closed ? [] : [...this.local.keys()].filter(chatId => this.undone(chatId))
    for (const chatId of gone) void this.restore(chatId).catch(() => {})
    return gone.length > 0
  }
  // The server's answer, ahead of its document: had back to `cutoff` (its milliseconds, 0 for none), or nothing left to have back of these.
  async restored(chatId: string, cutoff: number): Promise<void> {
    const { until: _until, line: _line, cleared: _cleared, ...known } = this.server.get(chatId) ?? { cutoff: positionAt(0, ''), removeRow: false }
    this.server.set(chatId, { ...known, cutoff: positionAt(cutoff, ''), removeRow: false, restored: 'answered' })
    await this.restore(chatId)
  }
  forgotten(chatIds: readonly string[]): void {
    for (const chatId of chatIds) { const known = this.server.get(chatId); if (known) { const { until: _until, line: _line, cleared: _cleared, ...rest } = known; this.server.set(chatId, rest) } }
  }

  // The 1:1s that can be had back, as the server's document says; which of them there still is something to have back of, the room says (session.ts).
  // `cutoff`: a boundary of the room's later than that is another deletion, and this one is over.
  kept(): { chatId: string; until: number; cutoff: MessagePosition; both: boolean; cleared: boolean }[] {
    return this.closed ? [] : [...this.server].flatMap(([chatId, { until, cutoff, line, cleared }]) => until === undefined ? [] : [{ chatId, until, cutoff: line ?? cutoff, both: line !== undefined, cleared: cleared === true }])
  }

  // Reading only: a deleted chat is left out while its last message is one that was deleted.
  hides(summary: DialogSummary): boolean {
    if (this.closed) return false
    const local = this.standing(summary.id), server = this.server.get(summary.id)
    const gone = (cutoff: MessagePosition): boolean => !summary.top || withinCutoff(summary.top, cutoff)
    return Boolean((local?.removeRow && gone(positionAt(Math.floor(local.at) + 1, ''))) || (server?.removeRow && gone(server.cutoff)))
  }

  // Telegram Desktop lists a private chat while it has a last message (History::shouldBeInChatList:
  // `!lastMessageKnown() || lastMessage() != nullptr`). "Delete chat" leaves none (History::clear(DeleteChat)), and the
  // other side of a delete for everyone loses every message, so the row goes. "Clear history" keeps the row: its last
  // message becomes the "history cleared" service message. Morse has no such message; the room stays listed on the
  // device that cleared it while the server's boundary is still the one that clear produced.
  keepsCleared(chatId: string, cutoff: MessagePosition): boolean {
    if (this.closed) return false
    const at = this.cleared.get(chatId)
    return this.clearing.has(chatId) || (at !== undefined && Math.abs(positionMilliseconds(cutoff) - at) < 1)
  }
  beginClear(chatId: string): void { if (!this.closed) this.clearing.add(chatId) }
  endClear(chatId: string): void { this.clearing.delete(chatId) }
  async noteCleared(chatId: string, cutoff: number): Promise<void> {
    if (this.closed || !Number.isFinite(cutoff) || cutoff <= 0) return
    this.cleared.set(chatId, cutoff)
    await this.store({ kind: 'cleared-chat-set', chatId, cutoff }).catch(() => {})
  }

  // B327: the boundary is the last message the person saw (the server takes that message's own time), never this
  // computer's clock; a room with no message has nothing to clear but its row, kept from now.
  async hide(chatId: string, latest: MessagePosition | null = null, removeRow = true, uploaded = true): Promise<void> {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    const before = this.local.get(chatId)
    if (this.state === 'reading') this.touched.add(chatId)
    const value: LocalClear = { at: latest ? Math.ceil(positionMilliseconds(latest)) : Math.floor(this.now()), removeRow, uploaded }
    this.local.set(chatId, value); this.pressed.set(chatId, this.server.get(chatId)?.restored ?? '')
    try { await this.store({ kind: 'hidden-chat-set', chatId, on: true, at: value.at, removeRow, uploaded }) }
    catch {
      if (before === undefined) this.local.delete(chatId)
      else this.local.set(chatId, before)
      throw new Error(removeRow ? tr('대화를 목록에서 지우지 못했습니다.') : tr('대화 기록을 삭제하지 못했습니다.'))
    }
  }

  async restore(chatId: string): Promise<void> {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    if (this.state === 'reading') this.touched.add(chatId)
    this.local.delete(chatId)
    await this.store({ kind: 'hidden-chat-set', chatId, on: false }).catch(() => {})
  }

  close(): void { this.closed = true }
}

// «나에게만» keeps this account's boundary (HiddenChats.cutoff) over the room's own when it is later — the one place
// max(historyRevokedAt, my cutoff) is taken (B327 §3-4) — so a later message brings the room back with only what came
// after it.
export function withLocalDeletion(dialog: ReadDialog, deleted: MessagePosition | null): void {
  if (!deleted || (dialog.cutoff && comparePosition(dialog.cutoff, deleted) >= 0)) return
  dialog.cutoff = deleted
  if (!dialog.summary.top || withinCutoff(dialog.summary.top, deleted)) dialog.summary.preview = ''
}

// B474: once every boundary is on the row (the room's, a discussion's policy, then withLocalDeletion's), whether it
// covers the newest message — the one place DialogSummary.topCleared is decided. Telegram's cleared chat keeps its
// place with an empty item and no date (dialogs_layout.cpp:807); the row's line was emptied by the same boundary.
export function markClearedTop(dialog: ReadDialog): void {
  if (dialog.cutoff && dialog.summary.top && withinCutoff(dialog.summary.top, dialog.cutoff)) dialog.summary.topCleared = true
  else delete dialog.summary.topCleared
}

// A private room whose history was deleted for everyone and that has nothing after that boundary has no last
// message: Telegram does not list such a chat (Postbox ChatListIndexTable.includedIndex returns nil without a top
// message; tdesktop History::shouldBeInChatList). iOS: MorseChatDialogMembership.shouldOmitRevokedDirectFromList.
// `revoked` is the server's boundary (chats/{id}.historyRevokedAt), not this device's own deletion moment.
// `savedId` is this account's own Saved Messages room, which is never hidden by this rule: Telegram's
// list always holds it, and here the notes screen finds the room through the dialog list, so hiding an
// emptied one would leave «저장한 메시지» with nothing to open. Emptying it is an ordinary thing to do —
// iOS's «메시지 비우기» clears it on the server, which writes exactly the boundary this rule reads.
export function emptyRevokedDirect(summary: DialogSummary, revoked: MessagePosition | null, savedId = ''): boolean {
  if (savedId && summary.id === savedId) return false
  return summary.kind === 'direct' && revoked !== null && (!summary.top || withinCutoff(summary.top, revoked))
}

// B509 (가′): a private room the server made before its first message — prepareMorseChatMedia writes the room, with
// lastMessageAt and no line, before a first media message is sent, and one never sent stays so — has no last message
// either, so it is not a row (Telegram, as above). What this device holds keeps it: pinned (includedIndex and
// shouldBeInChatList keep a pinned chat, history.cpp:3470-3471), open, or with a send or a draft of its own, as iOS
// keeps a pending chat with a draft (removePendingChatIfEmpty) and Android one with a trace (PendingDialog.kt:27-31).
// #906: so does a message of this account's own kept for it alone (held-messages.ts).
export interface UnwrittenKeep { pinned: boolean; open: boolean; sending: boolean; draft: boolean; held: boolean }
export function unwrittenDirect(value: Pick<ReadDialog, 'summary' | 'unwritten'>, savedId: string, keep: UnwrittenKeep): boolean {
  if (!value.unwritten || value.summary.id === savedId) return false
  return !keep.pinned && !keep.open && !keep.sending && !keep.draft && !keep.held
}
