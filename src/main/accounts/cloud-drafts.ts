import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { documents, mapField, type FirestoreDocument, type WireObject } from '../network/firestore-values'
import { ComposerDraftWriteFailure, cloudReplyId, commitNanos, maxCloudDraftChars, type CommitTime } from '../network/composer-draft-write'

// B530 (contract B530-cloud-drafts §4·§5·§11): a chat's unsent text follows the account to its other devices, as
// Telegram's cloud drafts do. This device's own draft (local_drafts, outbox.ts) stays what the field is typed into; the
// cloud copy users/{uid}/composerDrafts/{chatId} follows it (tdesktop keeps a local and a cloud draft per history the
// same way, history.cpp:311-346), and one listener on the collection brings the other devices' copies: all of them when
// it starts (messages.getAllDrafts), then each change (updateDraftMessage, api_updates.cpp:2841).
export const maxCloudDrafts = 1000
// tdesktop kSaveCloudDraftTimeout (apiwrap.cpp:114): a change goes up a second after the last one.
export const cloudDraftDelay = 1000
// tdesktop kSkipCloudDraftsFor (history.cpp:90): for a while after this device's write, what the server sends of that
// chat is not taken; a deletion carries no time of its own, so this is how an earlier one is told from a new one.
const skipAfterWrite = 2000

const commitMs = (at: CommitTime): number => Number(at / 1_000_000n)
export function cloudDraftTarget(uid: string): WireObject {
  return { query: { parent: `${documents}/users/${uid}`, structuredQuery: { from: [{ collectionId: 'composerDrafts' }] } } }
}
// What the cloud copy of a draft is: nothing for a blank one (the document is deleted), else its first 8000 characters
// (the rules' limit; this device keeps up to 30000, Android AccountRemoteComposerDrafts takes the same prefix).
export function cloudDraftValue(text: string): string { return text.trim() === '' ? '' : text.slice(0, maxCloudDraftChars) }
// #315 (contract B315-draft-reply-sync): what a copy holds is its words and the message they answer, always taken, kept or sent as one.
// A reply goes only with words, for now: a blank field deletes the copy.
export interface DraftCopy { text: string; replyTo: string | null }
const blank: DraftCopy = { text: '', replyTo: null }
export function draftCopy(text: string, replyTo: string | null = null): DraftCopy {
  const value = cloudDraftValue(text)
  return value === '' ? blank : { text: value, replyTo }
}
const same = (one: DraftCopy | null | undefined, other: DraftCopy): boolean => Boolean(one) && one!.text === other.text && one!.replyTo === other.replyTo
// A reply belongs to the words only when both were written at one server time: an older app writes the words alone and leaves it behind.
function cloudReply(doc: FirestoreDocument): string | null {
  try {
    const reply = mapField(doc.fields, 'replyTo'), id = reply.messageId?.stringValue
    return typeof id === 'string' && cloudReplyId.test(id) && commitNanos(reply.at?.timestampValue) === commitNanos(doc.fields.updatedAt?.timestampValue) ? id : null
  } catch { return null }
}
// Each document of the account's collection: its text (null when it cannot be read: kept as there, never applied), the
// server's time of its last write, and its updatedAt in milliseconds (what a draft's own edit time is compared with).
export interface CloudDraftRow { text: string | null; replyTo: string | null; at: CommitTime | null; updatedAt: number | null }
export function cloudDraftRows(uid: string, rows: Iterable<FirestoreDocument>): Map<string, CloudDraftRow> {
  const prefix = `${documents}/users/${uid}/composerDrafts/`, result = new Map<string, CloudDraftRow>()
  for (const doc of rows) {
    if (!doc.name.startsWith(prefix)) continue
    const chatId = doc.name.slice(prefix.length)
    if (!chatId || chatId.includes('/') || chatId.length > 256) continue
    const raw = doc.fields.text?.stringValue
    let at: CommitTime | null = null, updatedAt: number | null = null
    try { if (doc.updateTime) at = commitNanos(doc.updateTime) } catch { /* no time: compared as one */ }
    try { const stamp = doc.fields.updatedAt?.timestampValue ?? doc.updateTime; if (stamp) updatedAt = Number(commitNanos(stamp) / 1_000_000n) } catch { /* unknown */ }
    const copy = typeof raw === 'string' && raw.length <= maxCloudDraftChars ? draftCopy(raw, cloudReply(doc)) : null
    result.set(chatId, { text: copy?.text ?? null, replyTo: copy?.replyTo ?? null, at, updatedAt })
  }
  return result
}

export interface CloudDraftSource {
  watch(target: WireObject, snapshot: (rows: Iterable<FirestoreDocument>) => void): () => void
  write(chatId: string, text: string, replyTo: string | null): Promise<CommitTime>
  close(): void
}
export function firestoreCloudDrafts(uid: string, auth: ReadCredentials, validate: () => void): () => CloudDraftSource {
  return () => {
    const reader = new FirestoreReader(auth)
    return {
      // The rows this device holds stay while the listener reconnects.
      watch: (target, snapshot) => reader.watch(target, auth.signal, { snapshot: rows => snapshot(rows.values()), state: () => {} }, maxCloudDrafts),
      write: (chatId, text, replyTo) => reader.writeComposerDraft(uid, chatId, text, auth.signal, validate, replyTo),
      close: () => reader.close()
    }
  }
}
// What a copy from another device does here. Each draft keeps, on this device, the cloud copy it last matched (synced,
// null when not known) and when it was last typed here (editedAt), so a listener started again knows them (§11 ⑥).
// syncedReply: the reply of that last match (#315).
export interface LocalDraftState { text: string; synced: string | null; editedAt: number | null; replyTo?: string | null; syncedReply?: string | null }
export interface CloudDraftHost {
  // The chat's draft on this device; throws for a chat this device does not hold.
  state(chatId: string): Promise<LocalDraftState>
  // Another device's copy becomes this device's draft, and what it last matched.
  adopt(chatId: string, text: string, replyTo: string | null): Promise<void>
  markSynced(chatId: string, text: string, replyTo: string | null): Promise<void>
  // Every draft with text on this device, for those the first snapshot does not name.
  unsynced(): Promise<{ chatId: string; text: string; synced: string | null }[]>
  // The chat is open: its field decides (compose.tsx), as Telegram's applyDraftMaybe does. An offer (#315: its reply is another one)
  // is this device's only once the field has taken the words (taken), so a reply never stands over words it was not chosen for.
  open(chatId: string): boolean
  show(chatId: string, text: string, previous: string | null, offer?: boolean): void
  // Whether the message a draft answers can still be answered here; one deleted for this account counts as none, there and here.
  reachable?(chatId: string, messageId: string): boolean
  // A secret chat has no cloud copy (Telegram's secret chats neither).
  eligible(chatId: string): boolean
  // The time of the last «모든 초안 지우기» on this device (null: never) — kept in its store (rehearsal -3 security pass).
  clearedAt?(): Promise<number | null>
  // Review 12-03 16:2x: the clear's mark found later (a clear before the first listing), kept in the store.
  markCleared?(at: number): Promise<void>
  // Review 12-04 09:1x ⓑ: the kept mark is not found yet (a clear before the first listing, then a restart).
  clearPending?(): Promise<boolean>
}

export class CloudDrafts {
  private source: CloudDraftSource | null = null
  private stop: (() => void) | null = null
  private locked = false
  private closed = false
  // What the server holds for each chat as far as this device knows (blank = no document); a chat whose write may or may
  // not have landed is not here.
  private readonly server = new Map<string, DraftCopy>()
  private readonly wanted = new Map<string, DraftCopy>()
  // A copy the open chat's field was shown and has not taken; the chat left, it is looked at again (push).
  private readonly offered = new Map<string, { copy: DraftCopy; raw: DraftCopy; updatedAt: number | null; at: CommitTime | null }>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  // One write per chat at a time; a change made meanwhile is written after it (tdesktop changedWhileSaving).
  private readonly writing = new Map<string, Promise<void>>()
  private readonly unsent = new Set<string>()
  private readonly written = new Map<string, { at: CommitTime; when: number }>()
  private present = new Set<string>()
  // The listener has just started: its first snapshot is every copy there is (getAllDrafts).
  private fresh = false
  // Rehearsal -3 security pass: the last clear's time (undefined until read) and its generation — a settling begun before
  // a clear is dropped (P3), and a copy from before it is written blank rather than taken (P2).
  private cleared: Promise<number | null> | null = null
  private generation = 0
  // Review 12-03 16:2x ((가), rehearsal -6 security P3): the newest server write time (ms) of the copies seen, whether a
  // listing has answered yet, and a clear made before it — its mark is the first listing's newest. Never this device's clock.
  private newest: number | null = null
  private answered = false
  private markPending = false
  // Review 12-04 09:1x ⓑ ((나)): a clear before the first listing is marked by the earliest server commit time of its own
  // blank writes (Telegram's messages.clearAllDrafts clears at the server's time) — the first listing's newest only when
  // none of them went. While its writes are out, the mark waits for them (settle waits on `cleared`).
  private clearOwn: { earliest: number | null; running: boolean; found: (mark: number) => void } | null = null

  constructor(private readonly uid: string, private readonly open: () => CloudDraftSource, private readonly allowed: () => void,
    private readonly host: CloudDraftHost, private readonly now = Date.now, private readonly delay = cloudDraftDelay) {}

  resume(): void {
    if (this.closed || this.locked || this.stop) return
    try { this.allowed() } catch { return }
    this.source ??= this.open()
    this.fresh = true
    this.stop = this.source.watch(cloudDraftTarget(this.uid), rows => { if (!this.closed && this.stop) this.receive(rows) })
    this.retryNow()
  }
  pause(): void {
    this.stop?.(); this.stop = null
    this.source?.close(); this.source = null
  }
  setLocked(locked: boolean): void {
    if (this.locked === locked) return
    this.locked = locked
    if (locked) this.pause(); else this.resume()
  }
  close(): void {
    this.closed = true
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear(); this.pause()
    this.server.clear(); this.wanted.clear(); this.offered.clear(); this.unsent.clear(); this.written.clear(); this.present.clear()
  }

  // The field changed (outbox saveDraft): the copy follows a second after the last change, at once when asked (the room
  // is left, the app goes away), and a blank field deletes it.
  changed(chatId: string, text: string, now = false, replyTo: string | null = null): void {
    if (this.closed || !this.host.eligible(chatId)) return
    const value = draftCopy(text, replyTo)
    this.offered.delete(chatId)
    if (!this.writing.has(chatId) && !this.unsent.has(chatId) && same(this.server.get(chatId), value)) { this.wanted.delete(chatId); this.cancel(chatId); return }
    this.wanted.set(chatId, value)
    this.cancel(chatId)
    if (now) { void this.go(chatId); return }
    this.timers.set(chatId, setTimeout(() => { this.timers.delete(chatId); void this.go(chatId) }, this.delay))
  }
  // The room is left (tdesktop SessionController::setActiveChatEntry → saveCurrentDraftToCloud): a change still waiting
  // goes now, and so does a field that kept text changed here over a copy that came while the room was open (contract
  // §11 ⑦ — only text changed on this device, ⑧).
  push(chatId: string): void {
    if (this.timers.has(chatId)) { void this.go(chatId); return }
    const offer = this.offered.get(chatId)
    if (offer) { this.offered.delete(chatId); void this.settle(chatId, offer.raw, offer.updatedAt, offer.at).catch(() => {}); return }
    void this.leave(chatId).catch(() => {})
  }
  // The open chat's field took the copy it was shown: the words and the reply are this device's draft now. False: that offer is over.
  async taken(chatId: string, text: string): Promise<boolean> {
    const offer = this.offered.get(chatId)
    if (this.closed || offer?.copy.text !== text) return false
    this.offered.delete(chatId)
    await this.host.adopt(chatId, offer.copy.text, offer.copy.replyTo)
    return true
  }
  private async leave(chatId: string): Promise<void> {
    if (this.closed || !this.host.eligible(chatId) || this.writing.has(chatId) || !this.server.has(chatId)) return
    const local = await this.host.state(chatId)
    if (this.closed || this.timers.has(chatId) || this.writing.has(chatId)) return
    const mine = draftCopy(local.text, local.replyTo ?? null)
    // §11 ⑧: a draft still as it last matched is not this device's text, so leaving does not send it over the copy.
    if (local.synced !== null && same(mine, draftCopy(local.synced, local.syncedReply ?? null))) return
    if (!same(this.server.get(chatId), mine)) this.changed(chatId, local.text, true, mine.replyTo)
  }
  // Telegram clears the cloud draft in the send itself (clear_draft, apiwrap.cpp:4616); Morse deletes it after the send
  // whenever the server may hold one — a write still on its way included, which may land after (Android CloudDraftCopy).
  sent(chatId: string): void {
    if (this.closed || !this.host.eligible(chatId)) return
    this.cancel(chatId); this.offered.delete(chatId)
    if (same(this.server.get(chatId), blank) && !this.writing.has(chatId) && !this.unsent.has(chatId)) { this.wanted.delete(chatId); return }
    this.wanted.set(chatId, blank); void this.go(chatId)
  }
  // Quitting: every waiting change goes now, and the writes are waited for.
  async flush(): Promise<void> {
    for (const chatId of [...this.timers.keys()]) void this.go(chatId)
    await Promise.all([...this.writing.values()])
  }
  // #166 G16 «모든 초안 지우기» (Telegram messages.clearAllDrafts): every copy the account holds and every chat cleared on
  // this device goes blank — the way one blank draft goes (a blank copy deletes the document), eight at a time. One that
  // cannot go now stays unsent and goes when the account listens again (retryNow); `left` counts those.
  // The clear's mark (review 12-03 16:2x): the newest copy seen — a copy the server wrote no later is from before the
  // clear and goes blank; anything written after it is newer whatever a clock says. Before any listing the store keeps
  // its own time for now (a restart in between), and the first listing's newest replaces it.
  async clearAll(clearLocal: (mark: number | null) => Promise<{ chats: string[]; clearedAt: number }>): Promise<{ cleared: number; left: number }> {
    if (this.closed) return { cleared: 0, left: 0 }
    this.generation++; this.offered.clear()
    const mark = this.answered ? this.newest ?? 0 : null
    this.markPending = mark === null
    let found: (mark: number) => void = () => {}
    // A clear before still waiting: what waits on it lets go (its settles are of an older generation and stop).
    this.clearOwn?.found(this.newest ?? 0)
    if (mark === null) {
      this.cleared = new Promise<number | null>(resolve => { found = resolve })
      this.clearOwn = { earliest: null, running: true, found }
    } else this.clearOwn = null
    const { chats: local, clearedAt } = await clearLocal(mark)
    if (mark !== null) this.cleared = Promise.resolve(clearedAt)
    if (this.closed) return { cleared: local.length, left: 0 }
    const held = [...this.server].filter(([, copy]) => copy.text !== '').map(([chatId]) => chatId)
    const ids = [...new Set([...this.present, ...held, ...this.unsent, ...this.wanted.keys(), ...local])].filter(chatId => this.host.eligible(chatId))
    for (const chatId of ids) { this.cancel(chatId); this.wanted.set(chatId, blank) }
    let next = 0
    const lane = async (): Promise<void> => { while (next < ids.length && !this.closed) { const chatId = ids[next++]!; await this.go(chatId).catch(() => {}) } }
    await Promise.all(Array.from({ length: Math.min(8, ids.length) }, lane))
    // None of its own writes went: the first listing's newest marks it — now if one has answered meanwhile, else then.
    const own = this.clearOwn
    if (own && own.found === found) {
      own.running = false
      if (own.earliest === null && this.markPending && this.answered) this.setMark(this.newest ?? 0)
    }
    const left = ids.filter(chatId => this.unsent.has(chatId)).length
    return { cleared: ids.length - left, left }
  }
  // The network is back (reachability.ts), or the account listens again.
  retryNow(): void { for (const chatId of [...this.unsent]) void this.go(chatId) }

  private cancel(chatId: string): void {
    const timer = this.timers.get(chatId)
    if (timer) { clearTimeout(timer); this.timers.delete(chatId) }
  }
  private go(chatId: string): Promise<void> {
    this.cancel(chatId)
    const running = this.writing.get(chatId)
    if (running) return running
    const run: Promise<void> = Promise.resolve().then(async () => {
      for (;;) {
        const value = this.wanted.get(chatId)
        if (value === undefined || this.closed) return
        if (!this.unsent.has(chatId) && same(this.server.get(chatId), value)) { this.wanted.delete(chatId); return }
        const source = this.locked ? null : this.source
        if (!source) { this.unsent.add(chatId); return }
        this.wanted.delete(chatId)
        try {
          const at = await source.write(chatId, value.text, value.replyTo)
          if (value.text === '' && this.clearOwn?.running) this.ownBlank(commitMs(at))
          this.server.set(chatId, value); this.unsent.delete(chatId)
          this.written.set(chatId, { at, when: this.now() })
          void this.host.markSynced(chatId, value.text, value.replyTo).catch(() => {})
        } catch (error) {
          // What the server holds is not known now: a send deletes whatever it is.
          this.server.delete(chatId)
          if (error instanceof ComposerDraftWriteFailure && !error.retry) { this.unsent.delete(chatId); continue }
          if (!this.wanted.has(chatId)) this.wanted.set(chatId, value)
          this.unsent.add(chatId); return
        }
      }
    }).finally(() => { if (this.writing.get(chatId) === run) this.writing.delete(chatId) })
    this.writing.set(chatId, run)
    return run
  }

  // One of the pending clear's own blank writes landed: the earliest such server time is its mark.
  private ownBlank(ms: number): void {
    const own = this.clearOwn!
    if (own.earliest !== null && own.earliest <= ms) return
    own.earliest = ms
    this.setMark(ms)
  }
  private setMark(mark: number): void {
    this.markPending = false
    this.clearOwn?.found(mark)
    this.cleared = Promise.resolve(mark)
    void this.host.markCleared?.(mark).catch(() => {})
  }
  // The kept mark when none is known this run: one «not found yet» (a restart after a clear made before any listing) is
  // the listing's newest — settle runs only after a listing has answered — never the clock it was kept with.
  private async keptMark(): Promise<number | null> {
    const [at, pending] = await Promise.all([this.host.clearedAt?.() ?? Promise.resolve(null), this.host.clearPending?.() ?? Promise.resolve(false)])
    if (at === null || !pending || !this.answered) return at
    const mark = this.newest ?? 0
    void this.host.markCleared?.(mark).catch(() => {})
    return mark
  }

  private receive(rows: Iterable<FirestoreDocument>): void {
    const next = cloudDraftRows(this.uid, rows), seen = this.present, fresh = this.fresh
    this.present = new Set(next.keys()); this.fresh = false
    for (const row of next.values()) if (row.at !== null) this.newest = Math.max(this.newest ?? 0, commitMs(row.at))
    this.answered = true
    // A clear before this listing whose own writes are still out waits for them (clearAll); else the listing marks it.
    if (this.markPending && !this.clearOwn?.running) this.setMark(this.newest ?? 0)
    for (const [chatId, row] of next) if (row.text !== null) this.arrived(chatId, { text: row.text, replyTo: row.replyTo }, row.at, row.updatedAt)
    for (const chatId of seen) if (!next.has(chatId)) this.arrived(chatId, blank, null, null)
    if (fresh) void this.catchUp(new Set(next.keys())).catch(() => {})
  }
  // tdesktop History::skipCloudDraftUpdate (history.cpp:451-466): a chat this device is writing, or wrote a moment ago
  // with a later time than what arrives, keeps its own copy — this is how this device's own write coming back, or an
  // older one overtaken by it, is not applied again.
  private arrived(chatId: string, copy: DraftCopy, at: CommitTime | null, updatedAt: number | null): void {
    if (this.writing.has(chatId) || this.timers.has(chatId) || this.unsent.has(chatId)) return
    const last = this.written.get(chatId)
    if (last && (at === null ? this.now() - last.when < skipAfterWrite : at <= last.at)) return
    if (same(this.server.get(chatId), copy)) return
    this.server.set(chatId, copy); this.offered.delete(chatId)
    if (this.host.eligible(chatId)) void this.settle(chatId, copy, updatedAt, at).catch(() => {})
  }
  // A draft on this device that the first snapshot does not name has no copy on the server: deleted on another device
  // while this one was away if it is still as last synced, else typed here and not yet up (contract §11 ⑥).
  private async catchUp(present: Set<string>): Promise<void> {
    for (const row of await this.host.unsynced()) {
      if (this.closed || present.has(row.chatId) || !this.host.eligible(row.chatId)) continue
      if (cloudDraftValue(row.text) === '') continue
      if (!this.server.has(row.chatId)) this.server.set(row.chatId, blank)
      await this.settle(row.chatId, blank, null).catch(() => {})
    }
  }
  // Contract §5·§11 ⑥. Telegram Android's applyDraftMaybe takes a draft into the field only while it is empty; a chat not
  // on screen takes it into this device's draft the same way (tdesktop createLocalDraftFromCloud) when that draft is empty
  // or still as it last matched the server. Otherwise — typed here since, or what it last matched not known — the one
  // edited later wins: the server's copy if this device's draft is no newer than its updatedAt (a draft from before B530
  // has no time and counts as older), else this device's draft stays and goes up again. A deletion carries no time, so
  // it clears only a draft still as it last matched (§11 ②). A copy that is the one it last matched is nothing new: what changed here goes up.
  // #315: the words and the reply are one here. A reply that cannot be answered any more is none on every side — taken off one side only,
  // two devices would send the draft back and forth.
  private async settle(chatId: string, raw: DraftCopy, updatedAt: number | null, at: CommitTime | null = null): Promise<void> {
    const generation = this.generation
    this.cleared ??= this.keptMark().catch(() => null)
    const [local, clearedAt] = await Promise.all([this.host.state(chatId), this.cleared])
    if (this.closed || generation !== this.generation || !same(this.server.get(chatId), raw) || this.timers.has(chatId) || this.writing.has(chatId)) return
    const answered = (replyTo: string | null | undefined): string | null => replyTo && this.host.reachable?.(chatId, replyTo) !== false ? replyTo : null
    const copy = draftCopy(raw.text, answered(raw.replyTo)), mine = draftCopy(local.text, answered(local.replyTo))
    const matched = local.synced === null ? null : draftCopy(local.synced, answered(local.syncedReply))
    // The same words deleted there were sent there: another reply chosen for them here does not bring them back (#268).
    const untouched = mine.text === '' || same(matched, mine) || copy.text === '' && matched?.text === mine.text
    if (same(mine, copy)) { await this.host.markSynced(chatId, copy.text, copy.replyTo); return }
    // A copy from before «모든 초안 지우기» on this device (the server wrote it no later than the clear's mark, or when is not
    // known) goes blank — the clear is the newer word for it, even when its own blank write could not go before a restart.
    // Its server write time, not the writer's updatedAt: no device's clock decides (review 12-03 16:2x).
    if (copy.text !== '' && mine.text === '' && clearedAt !== null && (at === null || commitMs(at) <= clearedAt)) {
      this.wanted.set(chatId, blank); void this.go(chatId); return
    }
    if (this.host.open(chatId)) {
      // Contract §11 ⑧: a draft empty or still as it last matched is not this device's text — it follows the copy (a
      // deletion too) and the field shows it (compose.tsx). Text changed here keeps the field (⑦): the copy it refused is
      // not written down as its match, and after a deletion that text goes up again.
      // Another reply comes with it: the field answers for both (taken), or the copy waits until the chat is left (push).
      const offer = untouched && (local.replyTo ?? null) !== copy.replyTo
      if (offer) this.offered.set(chatId, { copy, raw, updatedAt, at })
      this.host.show(chatId, copy.text, local.synced, offer)
      if (offer) return
      if (untouched) { await this.host.adopt(chatId, copy.text, copy.replyTo); return }
      if (copy.text === '') this.changed(chatId, local.text, true, mine.replyTo)
      return
    }
    const take = untouched || copy.text !== '' && !same(matched, copy) && updatedAt !== null && (local.editedAt ?? 0) <= updatedAt
    if (take) { await this.host.adopt(chatId, copy.text, copy.replyTo); return }
    // This device's draft stays: it goes up over the copy (its last match is now the copy it goes over).
    await this.host.markSynced(chatId, copy.text, copy.replyTo)
    this.changed(chatId, local.text, true, mine.replyTo)
  }
}
