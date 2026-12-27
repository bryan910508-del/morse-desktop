// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { documents, type FirestoreDocument } from '../network/firestore-values'
import { featureAccessPath, featureOn } from '../api/feature-switch'
import { FloodWaited } from '../network/contracts'
import { contentReadListOf } from '../../shared/voice-listened'
import type { ContentReadCommand, StoredContentRead } from '../storage/content-read-table'

// #179 (contracts/voice-listened.md; server plan reports/server/2026-12-04-plan-179-voice-listened-server.md §3): playing a
// received voice or round video message tells the server once — markContentRead over the socket, markMorseContentRead
// by the callable when it cannot (send-fallback.ts) — as tdesktop's Instance::play → Session::markMediaRead →
// api().markContentsRead (media/player/media_player_instance.cpp:924-926 · data/data_session.cpp:2049-2060).
// The device first: what is played counts at once and is kept (content_reads) until the server has it, so a restart or a
// lost line still tells it. One at a time; an answer, or a refusal (the server will not keep it — not this account's to
// mark, gone, not a voice message …, or an answer of no known form), ends it; no answer goes again after 2 s doubling to
// 60 s, or at once when the network is back; a FLOOD_WAIT after the time it names. Eight tries without an answer let the
// row go (its dot stays off here) — nothing goes round for ever (security checklist 5).
export type ContentReadAnswer = 'done' | 'refused'
// The answer as the server plan gives it: {ok:true, chatId, messageId, contentReadAt} or {ok:false, error}.
export function contentReadAnswer(body: unknown): ContentReadAnswer {
  const answer = body && typeof body === 'object' ? body as { ok?: unknown; error?: unknown; retryAfterMs?: unknown } : null
  if (answer?.ok === true) return 'done'
  const error = typeof answer?.error === 'string' ? answer.error : ''
  // PERSIST_FAILED: the server could not write it this time (server card 2026-12-04 §3) — tried again, as a lost line.
  if (error === 'PERSIST_FAILED') throw new Error('content read not kept')
  if (error === 'FLOOD_WAIT' || error === 'RATE_LIMITED') {
    const wait = typeof answer?.retryAfterMs === 'number' && Number.isFinite(answer.retryAfterMs) ? Math.min(60000, Math.max(1000, answer.retryAfterMs)) : 5000
    throw new FloodWaited('content read wait', wait)
  }
  return 'refused'
}

export interface ContentReadDeps {
  store<T>(command: ContentReadCommand): Promise<T>
  send(chatId: string, messageId: string, signal: AbortSignal): Promise<ContentReadAnswer>
  changed(): void
  now?(): number
  timer?(run: () => void, ms: number): () => void
}
export const contentReadTriesMax = 8

export class ContentReads {
  private readonly heard = new Map<string, Set<string>>()
  private pending: StoredContentRead[] = []
  private running = false
  private closed = false
  private attempts = 0
  private cancelRetry: (() => void) | null = null
  private abort = new AbortController()
  private loaded = false
  constructor(private readonly deps: ContentReadDeps) {}

  heardIn(chatId: string | null | undefined): string[] { return chatId ? [...this.heard.get(chatId) ?? []] : [] }
  // Once a run, when the account's store is open; what it read is told again.
  async load(): Promise<void> {
    if (this.loaded || this.closed) return
    this.loaded = true
    let rows: StoredContentRead[]
    try { rows = await this.deps.store<StoredContentRead[]>({ kind: 'content-read-list' }) } catch (error) { this.loaded = false; throw error }
    if (this.closed) return
    for (const row of rows) this.remember(row.chatId, row.messageId)
    this.pending.unshift(...rows.filter(row => !this.pending.some(item => item.chatId === row.chatId && item.messageId === row.messageId)))
    if (rows.length) { this.deps.changed(); void this.flush() }
  }
  // Played on this device: counted at once, kept, then told.
  async mark(chatId: string, messageId: string): Promise<void> {
    if (this.closed || this.heard.get(chatId)?.has(messageId)) return
    this.remember(chatId, messageId); this.deps.changed()
    const row = { chatId, messageId, at: (this.deps.now ?? Date.now)() }
    await this.deps.store({ kind: 'content-read-add', ...row })
    if (this.closed) return
    this.pending.push(row)
    void this.flush()
  }
  // The network is back (reachability): what waits goes now.
  resume(): void { if (this.pending.length && !this.running) { this.cancelRetry?.(); this.cancelRetry = null; void this.flush() } }
  close(): void { this.closed = true; this.abort.abort(); this.cancelRetry?.(); this.cancelRetry = null; this.pending = []; this.heard.clear() }

  private remember(chatId: string, messageId: string): void {
    const set = this.heard.get(chatId) ?? new Set<string>()
    set.add(messageId); this.heard.set(chatId, set)
  }
  private async flush(): Promise<void> {
    if (this.running || this.closed || this.cancelRetry) return
    this.running = true
    try {
      while (!this.closed && this.pending.length) {
        const row = this.pending[0]!
        try {
          await this.deps.send(row.chatId, row.messageId, this.abort.signal)
          this.attempts = 0
        } catch (error) {
          if (this.closed) return
          if (!(error instanceof FloodWaited) && this.attempts + 1 >= contentReadTriesMax) {
            this.attempts = 0; this.pending.shift()
            await this.deps.store({ kind: 'content-read-done', chatId: row.chatId, messageId: row.messageId })
            continue
          }
          const wait = error instanceof FloodWaited ? error.waitMs : Math.min(60000, 2000 * 2 ** this.attempts++)
          const timer = this.deps.timer ?? ((run: () => void, ms: number) => { const id = setTimeout(run, ms); return () => clearTimeout(id) })
          this.cancelRetry = timer(() => { this.cancelRetry = null; void this.flush() }, wait)
          return
        }
        if (this.closed) return
        this.pending.shift()
        await this.deps.store({ kind: 'content-read-done', chatId: row.chatId, messageId: row.messageId })
      }
    } finally { this.running = false }
  }
}

// voice_listened as the server decides it (app_config or this account's featureAccess.voiceListened) and its `since`
// (app_config/voice_listened.since, ⑤); kept a minute; a read that fails counts as off.
export function voiceListenedReader(auth: ReadCredentials, uid: string): () => Promise<{ on: boolean; since: number | null }> {
  let read: { value: { on: boolean; since: number | null }; at: number } | null = null
  return async () => {
    if (read && Date.now() - read.at < 60000) return read.value
    const reader = new FirestoreReader(auth), signal = AbortSignal.any([auth.signal, AbortSignal.timeout(15000)])
    try {
      const [config, access] = await Promise.all([
        reader.getDocument(`${documents}/app_config/voice_listened`, signal).catch(() => null),
        reader.getDocument(`${documents}/${featureAccessPath(uid)}`, signal).catch(() => null)])
      const value = { on: featureOn('voice_listened', config, access), since: sinceOf(config) }
      read = { value, at: Date.now() }
      return value
    } catch { return { on: false, since: null } } finally { reader.close() }
  }
}
export function sinceOf(config: FirestoreDocument | null): number | null {
  const raw = (config?.fields as Record<string, { timestampValue?: unknown }> | undefined)?.since?.timestampValue
  const ms = typeof raw === 'string' ? Date.parse(raw) : NaN
  return Number.isFinite(ms) ? ms : null
}

// The open group's own list (users/{me}/contentRead/{chatId}), followed while that group is open; nothing for any other room.
export function contentReadListPath(uid: string, chatId: string): string { return `${documents}/users/${uid}/contentRead/${chatId}` }
export class ContentReadList {
  private reader: FirestoreReader | null = null
  private stop: (() => void) | null = null
  private open: string | null = null
  private list: { chatId: string; ids: string[]; before: number | null } | null = null
  constructor(private readonly auth: ReadCredentials, private readonly uid: string, private readonly changed: () => void) {}
  get chatId(): string | null { return this.list?.chatId ?? null }
  get ids(): string[] { return this.list?.ids ?? [] }
  get before(): number | null { return this.list?.before ?? null }
  follow(chatId: string | null): void {
    if (chatId === this.open) return
    this.stop?.(); this.stop = null; this.open = chatId; this.list = null
    if (!chatId) { this.reader?.close(); this.reader = null; this.changed(); return }
    this.reader ??= new FirestoreReader(this.auth)
    const path = contentReadListPath(this.uid, chatId)
    this.stop = this.reader.watch({ documents: { documents: [path] } }, this.auth.signal, {
      snapshot: next => {
        if (this.open !== chatId) return
        const doc = next.get(path)
        this.list = { chatId, ...contentReadListOf(doc?.fields as Parameters<typeof contentReadListOf>[0]) }
        this.changed()
      },
      // A list not read stays unknown: no dot is drawn for the group's received messages (shared/voice-listened.ts).
      state: () => {}
    }, 1, 64 * 1024)
  }
  close(): void { this.stop?.(); this.stop = null; this.reader?.close(); this.reader = null; this.open = null; this.list = null }
}
