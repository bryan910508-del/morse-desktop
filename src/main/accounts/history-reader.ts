// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import type { ChatMessage, HistorySnapshot, MessagePosition, ReplyPreview } from '../../shared/model'
import { comparePosition, compareTop, positionAt, withinCutoff } from '../../shared/model'
import { compareReadTime, FirestoreReader, type WatchReadTime, type WatchResumeToken } from '../network/firestore-rpc'
import type { KeptHistory } from './kept-histories'
import { decodeMessage, senderNameOf, documents, documentVersion, expiry, firstPageSize, historyReadable, historyLimit, messagesQuery, newerMessagesQuery, pageSize, positionValue, rawPosition, refusedWithoutLine, ReadFailure, unlessBeforeMyLine, type FirestoreDocument, type ReadDialog, roomMedia } from '../network/firestore-values'
import { messageContent } from '../../shared/message-content'
import { serverNow } from '../network/server-clock'
import type { MediaRequest } from '../../shared/media'
import { originalPreview, replyOriginal, ReplyContext, shownReplies } from './reply-context'
import { ExpiredMessages } from './expired-messages'
import { recordHistoryStep } from '../platform/history-diagnostics'
import { RowGroups } from './row-groups'
import { ReactionUpdates } from './reaction-updates'
import { PollVotes } from './poll-votes'
import { checksOver, namedNote } from '../../shared/note-message'
import { tr } from '../../shared/i18n'
import type { ReadCursor } from '../../shared/read-receipts'
import { unreadCandidate } from '../../shared/unread-entry'
import { goneFromLatest, photoCachePaths, splitAtCutoff, type GonePhotos } from '../media/deleted-photo-cache'

// B597 / B598 gap 2: why a jump read nothing new — the network (or a read cancelled on the way), or no such message to
// show. The window, its rows, its place and its live tail are the ones on screen still; a notice's jump waits on
// 'network' (entry-wait.ts).
export class JumpFailure extends Error {
  constructor(readonly code: 'network' | 'missing', message: string) { super(message) }
}

// B606 덧 #3: the read around the first unread looks at most this many pages of this many rows after the read position.
const unreadPages = 3, unreadPageRows = 20, earlyUnreadMs = 30_000
// #479: the page around a message, as a jump reads it (half a page each side), with the read times its rows came at.
export type AroundRows = { target: MessagePosition; olderRows: FirestoreDocument[]; newerRows: FirestoreDocument[]; olderTime?: WatchReadTime; newerTime?: WatchReadTime }
// #989: `ahead` — read while the room was closed (rooms-ahead.ts), so the jump has it all and waits for nothing.
export interface EarlyUnread { cursor: ReadCursor; at: number; target: Promise<MessagePosition | null>; around: Promise<AroundRows | null> | null; ahead?: true }
// B606: how long a stale kept page waits for the live listen before it is shown anyway (as an entry jump waits, B534).
const keptHoldMs = 15000

export class HistoryReader {
  private readonly abort = new AbortController()
  private rows = new Map<string, FirestoreDocument>()
  private top: FirestoreDocument[] = []
  // B546: the older rows' document watches (row-groups.ts).
  private readonly rowGroups: RowGroups
  // B546 ②: the latest server time each document, exactly as held, was known to be current at — a page query's read time
  // or a snapshot's. A group over rows that all have one listens from the oldest of them (only what changed after it)
  // instead of reading every row again. Kept by the document itself, so a newer copy of a row starts with none.
  private readonly readAt = new WeakMap<FirestoreDocument, WatchReadTime>()
  private stopTail: (() => void) | null = null
  // #294 D: the page is the list's last line only (start), until the stream's first snapshot.
  private firstLine = false
  private closed = false
  private following = true
  // B184: the window reaches the newest message but holds older ones too (read further up, or down to the end): the
  // live page's stream owns its newest rows and adds new ones, the older rows keep their own document watches —
  // tdesktop's loadedAtBottom, where new messages go on being added below.
  private attached = false
  private paging: Promise<HistorySnapshot> | null = null
  // Self-review 16 F4: the jump on its way, told apart from a page read up or down. Self-review 17 F-A: with the move it
  // made, its name — one jump request at a time, as tdesktop's _delayedShowAtRequest (history_widget.cpp:5224-5228 · :5276).
  private jumpTask: { task: Promise<HistorySnapshot>; move: number } | null = null
  private pageAbort: AbortController | null = null
  private epoch = 0
  // B534: the live listen has answered «current» once. The listen cancels pages as it starts (cancelPage on its
  // reconnect or loading), so a jump made on the page kept from the last visit came back without its message; entry
  // jumps wait for this, as tdesktop moves to a message only in a history it has loaded.
  private liveWaiters: Array<() => void> | null = []
  // B598 gap 2 (나-2, reports/desktop/2026-11-12-b598-gap2-plan.md §3): a listen resumed from a kept page that has since
  // ended with an error (reconnecting with a reason, firestore-rpc.ts relisten) is not about to be current — the
  // network is away. Entry jumps stop waiting for it then, instead of 15 s of an empty room. A reconnecting without a
  // reason is the listen starting (B534), which still waits.
  private down = false
  whenLive(): Promise<void> { return this.liveWaiters && !this.down ? new Promise(done => this.liveWaiters!.push(done)) : Promise.resolve() }
  private markLive(): void { const waiters = this.liveWaiters ?? []; this.liveWaiters = null; this.down = false; for (const done of waiters) done() }
  private listenDown(): void {
    if (!this.liveWaiters || this.down) return
    const waiters = this.liveWaiters
    this.down = true; this.liveWaiters = []
    for (const done of waiters) done()
  }
  // B598 gap 2: the next time the live listen is current (each server snapshot says so), or the history fails or closes —
  // a notice's jump that met no network tries once more then (entry-wait.ts).
  private nextLiveWaiters: Array<() => void> = []
  // B606 덧 #5: a page being read (older · newer) holds the window; a notice's jump waiting for the network waits for it.
  idle(): Promise<void> { return this.paging ? this.paging.then(() => {}, () => {}) : Promise.resolve() }
  nextLive(): Promise<void> { return this.closed || this.failed ? Promise.resolve() : new Promise(done => this.nextLiveWaiters.push(done)) }
  private releaseNextLive(): void { const waiters = this.nextLiveWaiters; this.nextLiveWaiters = []; for (const done of waiters) done() }
  // B598 gap 2 (나-4): the person's own moves in this history (a jump, the newest again); a notice's jump waiting for the
  // network does not move a room that has gone elsewhere.
  private moveCount = 0
  get moves(): number { return this.moveCount }
  private failed = false
  private stays = false
  // B606: a stale kept page waiting for the listen's first current snapshot, and the time it waits at most.
  private keptHeld = false
  private keptTimer?: ReturnType<typeof setTimeout>
  private showKept(): void {
    if (!this.keptHeld || this.closed || this.failed) return
    this.keptHeld = false; clearTimeout(this.keptTimer)
    this.value.status = 'ready'; this.value.message = ''; this.value.kept = true; this.value.keptStale = undefined
    recordHistoryStep('history-kept', `${this.top.length} shown`)
    this.publish()
  }
  private expiryTimer?: ReturnType<typeof setTimeout>
  private readonly replies: ReplyContext
  private readonly reactionUpdates = new ReactionUpdates()
  // This account's own answer to each poll on screen; the tally comes with the message, the answer does not.
  private readonly pollVotes: PollVotes
  // checkTTLs(): what this room has seen expire leaves the server too, since no one else takes it away.
  private readonly expired: ExpiredMessages
  private value: HistorySnapshot = { messages: [], before: null, hasMore: false, revision: 0, status: 'loading', message: '', newerAvailable: false }
  // B87: the history query as sent, and the resume token of its last snapshot (kept-histories.ts).
  private query = ''
  private token: WatchResumeToken | null = null
  // #294 ①: how many messages the live listen asks for, one more than it shows: a room opened at its end starts with
  // tdesktop's first page of 30, one with unread messages with a whole page (HistoryWidget::firstLoadMessages,
  // history_widget.cpp:5000-5014), a window that read its way to the newest joins with a whole page.
  private limit = pageSize + 1
  private get livePage(): number { return this.limit - 1 }

  constructor(readonly dialog: ReadDialog, private readonly reader: FirestoreReader, private readonly changed: (snapshot: HistorySnapshot) => void,
    private readonly nextRevision: () => number, private readonly hidden: (messageId: string) => boolean = () => false,
    // Nothing is taken from the server while the screen is locked or the account has moved on.
    private readonly writable: () => boolean = () => true,
    // The ids that this device's messages still on their way answer (OutboxPump), quoted like a sent reply's.
    private readonly localReplies: () => string[] = () => [],
    // B87: what this chat showed when it was last open (KeptHistories), drawn before the server answers.
    private readonly kept: (query: string) => KeptHistory | null = () => null,
    // Review 12-02 15:3x ① (P3 ③): the pictures of messages gone from this room, with what still points to a path
    // (deleted-photo-cache.ts — tdesktop schedulePhotoCacheClear · photoHasItemReferences).
    private readonly photosDropped: (gone: GonePhotos[], inUse: (path: string) => boolean) => void = () => {}) {
    this.heldBefore = this.held()
    this.replies = new ReplyContext(dialog, reader, this.abort.signal, () => this.publish())
    this.rowGroups = new RowGroups({ reader, signal: this.abort.signal, pageSize,
      rows: () => this.rows, readTime: doc => this.readAt.get(doc), stamp: (docs, readTime) => this.stamp(docs, readTime),
      active: () => !this.closed && !this.failed, publish: () => this.publish(), fail: error => this.fail(error),
      gone: docs => this.photosGone(docs) })
    this.pollVotes = new PollVotes(async messageId => {
      const doc = await reader.getDocument(`${documents}/chats/${dialog.summary.id}/messages/${messageId}/pollVotes/${dialog.accountUid}`, this.abort.signal)
      if (!doc) return null
      const values = (doc.fields.optionIndexes as { arrayValue?: { values?: unknown } } | undefined)?.arrayValue?.values
      if (!Array.isArray(values)) return []
      return values.slice(0, 10).flatMap(value => {
        const index = Number((value as { integerValue?: unknown })?.integerValue ?? Number.NaN)
        return Number.isSafeInteger(index) && index >= 0 && index < 10 ? [index] : []
      })
    }, () => { if (!this.closed && !this.failed) this.publish() })
    this.expired = new ExpiredMessages(
      entry => reader.deleteMessage(entry.doc, dialog.summary.id, entry.id, dialog.accountUid, this.abort.signal),
      // A group takes away only this account's own messages, as iOS does; a 1:1 or the memo space takes any.
      entry => !this.closed && !this.failed && this.writable() && historyReadable(dialog) && dialog.summary.kind !== 'secret' &&
        (dialog.summary.kind !== 'group' || entry.senderId === dialog.accountUid),
      undefined, () => { if (!this.closed && !this.failed) this.publish() })
  }
  get snapshot(): HistorySnapshot { return { ...this.value, messages: [...this.value.messages] } }
  // #906 (held-messages.ts): this account's own messages of this room that the server keeps for it alone. They are not among the rows: the pages
  // and their cursors are the server's messages, and these are laid between them as they are drawn (heldShown).
  private held(): readonly FirestoreDocument[] { return this.dialog.held?.list() ?? [] }
  // A message of this room as it is held here: one of the rows, or one kept for this account alone.
  private docOf(messageId: string): FirestoreDocument | undefined {
    const name = `${documents}/chats/${this.dialog.summary.id}/messages/${messageId}`
    return this.rows.get(name) ?? this.dialog.held?.get(messageId) ?? undefined
  }
  // Those that belong between the rows shown: none above the oldest row while there is more to read up there, none under the newest while there is more
  // down there. One from before the room was cleared is not decoded (decodeMessage).
  private heldShown(): FirestoreDocument[] {
    const held = this.held(); if (!held.length || this.value.status !== 'ready') return []
    const chat = this.dialog.summary.id, rows = this.sorted(this.rows.values()), newest = rows[0], oldest = rows.at(-1)
    return held.filter(doc => {
      const at = rawPosition(doc, chat)
      return !this.rows.has(doc.name) &&
        !(oldest && (this.value.hasMore || this.firstLine) && comparePosition(at, rawPosition(oldest, chat)) < 0) &&
        !(newest && this.value.newerAvailable && comparePosition(at, rawPosition(newest, chat)) > 0)
    })
  }
  heldChanged(): void {
    this.photosGone(this.heldGone())
    if (!this.closed && !this.failed && this.value.status === 'ready') this.publish()
  }
  // Those no longer kept since it last said so: their photos leave this device's cache as a row's do (photosGone).
  private heldBefore: readonly FirestoreDocument[]
  private heldGone(): FirestoreDocument[] {
    const now = this.held(), left = new Set(now.map(doc => doc.name)), gone = this.heldBefore.filter(doc => !left.has(doc.name) && !this.rows.has(doc.name))
    this.heldBefore = now
    return gone.filter(doc => !this.clearedHidden.has(doc.name.slice(doc.name.lastIndexOf('/') + 1)))
  }
  // Every message of this room here, the rows and those kept for this account alone.
  private allDocs(): FirestoreDocument[] { return [...this.rows.values(), ...this.held().filter(doc => !this.rows.has(doc.name))] }
  mediaResource(request: MediaRequest) {
    const message = this.shownMessage(request.messageId, request.version)
    // A channel post card is the one system message that carries a picture of its own, and
    // decodeMessage already keeps it readable (readEligible: `!system || kind === 'channelPost'`).
    // Refusing every system message here left the card's bubble in the discussion room with nothing
    // inside it, which is what iOS draws from the same mirrored message (MorseChatUIKitNativeChannelPostRow).
    if (!message || message.encrypted || (message.system && message.kind !== 'channelPost') || !message.readEligible) return null
    const doc = this.docOf(request.messageId)!
    return roomMedia(doc, this.dialog, message.kind)[request.index] ?? null
  }
  // Not open yet, neither shown nor failed (opening-rooms.ts).
  get opening(): boolean { return !this.closed && !this.failed && this.value.status === 'loading' }
  // While a page is read, the rows on screen are the same rows: only acting on one waits.
  actionMessage(messageId: string, version: string) { return this.paging ? null : this.shownMessage(messageId, version) }
  // #619 S2: their pictures do not. Every photo still coming when the next page was asked for was cut off and left an arrow
  // (tdesktop: reading history is a request of its own, history_widget.cpp:5059-5061, and touches no photo's loader).
  private shownMessage(messageId: string, version: string) {
    if (this.closed || this.failed || this.value.status !== 'ready') return null
    const doc = this.docOf(messageId)
    const message = doc ? decodeMessage(doc, this.dialog) : null
    return message?.version === version && this.value.messages.some(value => value.id === messageId) ? message : null
  }
  // #619 S3: the version the message is held at now, whatever the one asked with.
  versionOf(messageId: string): string | null {
    const doc = this.docOf(messageId)
    return doc?.updateTime ? documentVersion(doc) : null
  }
  // #619 S9: a shown message as the history holds it, for the viewer or the player that opens it (viewed-message.ts).
  mediaDocument(messageId: string): FirestoreDocument | null { return this.docOf(messageId) ?? null }
  // #456: the message as it is held now, when it is still what the person saw (`seen`, message-content.ts) though its document moved.
  sameMessage(messageId: string, seen: string | undefined) {
    const doc = seen === undefined ? undefined : this.docOf(messageId)
    const message = doc?.updateTime ? this.actionMessage(messageId, documentVersion(doc)) : null
    return message && messageContent(message) === seen ? message : null
  }
  replyTarget(messageId: string, version: string): MessagePosition | null {
    const source = this.actionMessage(messageId, version)
    // B354: an original deleted for me has nowhere to go, as a deleted one (tdesktop clearData, _unavailable).
    if (!source?.replyToId || source.replyToId === source.id || source.encrypted || this.hidden(source.replyToId)) return null
    const original = this.docOf(source.replyToId)
    return original ? replyOriginal(original, this.dialog)?.position ?? null : this.replies.target(source.replyToId)
  }
  visibleReadTarget(revision: number, messageId: string, uid: string): MessagePosition | null {
    if (this.closed || this.failed || this.paging || this.value.status !== 'ready' || this.value.revision !== revision) return null
    const doc = this.rows.get(`${documents}/chats/${this.dialog.summary.id}/messages/${messageId}`)
    // Decode again so an expiry between the last publish and this IPC cannot
    // authorize a target whose visible body is no longer current.
    const message = doc ? decodeMessage(doc, this.dialog) : null
    return message?.readEligible && message.serverConfirmed && message.senderId !== uid &&
      this.value.messages.some(value => value.id === messageId) ? message.position : null
  }
  // B104 (a): the chat read at its bottom is read to its newest message, whoever sent it — tdesktop reads till the last
  // server message (Histories::readInbox, data_histories.cpp:175-203) and, on activation, till the lowest message shown,
  // its own or not (history_inner_widget.cpp:4426-4460); the server takes any message of the room (talky d725541).
  // Only with the newest page loaded; a message still on its way, a failed one or a service line is passed over.
  bottomReadTarget(revision: number): MessagePosition | null {
    if (this.closed || this.failed || this.paging || this.value.status !== 'ready' || this.value.revision !== revision || this.value.newerAvailable) return null
    for (let index = this.value.messages.length - 1; index >= 0; index--) {
      const doc = this.rows.get(`${documents}/chats/${this.dialog.summary.id}/messages/${this.value.messages[index]!.id}`)
      const message = doc ? decodeMessage(doc, this.dialog) : null
      if (message?.readEligible && message.serverConfirmed) return message.position
    }
    return null
  }
  updateNames(names: Record<string, string>): void {
    if (JSON.stringify(names) === JSON.stringify(this.dialog.participantNames)) return
    this.dialog.participantNames = names; this.publish()
  }
  // #1167: also while the page a closed room was being read for is on its way (session.ts openHistory).
  showLine(): void {
    const line = this.dialog.topLine, summary = this.dialog.summary, room = this.dialog.roomTop ?? summary
    if (this.closed || this.failed || this.firstLine || this.rows.size || !historyReadable(this.dialog) || summary.kind === 'secret' ||
      !line || !room.top || summary.unreadCount > 1 || summary.markedUnread || this.hidden(line.id)) return
    // #294 first open D (review 18:3x · 18:5x): with no kept page, the room's last message as the list has it
    // (firestore-values roomTopLine) is drawn at once, marked stale as a kept page older than the room is (#294 (가)) —
    // the window decides nothing on it, reads nothing from it and pages nothing from it — and the stream's first
    // snapshot replaces it; its document of the same id is the same row. tdesktop draws a dialog's last message before its
    // history comes (History::lastMessage). With more than one unread the window waits for the
    // first unread's page: the last line may be far under it. One alone is that line, and stays where it is as the page comes; it is read only then.
    const doc = { name: `${documents}/chats/${summary.id}/messages/${line.id}`, updateTime: { seconds: '0', nanos: 0 },
      fields: { createdAt: { timestampValue: { seconds: String(room.top.seconds), nanos: room.top.nanoseconds } }, senderId: { stringValue: line.senderId },
        text: { stringValue: line.text }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } } } as unknown as FirestoreDocument
    this.firstLine = true
    this.top = [doc]; this.rows = new Map([[doc.name, doc]])
    this.value.before = null; this.value.hasMore = false
    this.value.status = 'ready'; this.value.message = ''; this.value.kept = true; this.value.keptStale = true
    recordHistoryStep('history-first-line', '1')
    this.publish()
  }
  // `stays` (#1167): what the window shows stays in it until the first answer (latest).
  start(useKept = true, stays = false): void {
    if (!historyReadable(this.dialog)) {
      this.value.status = this.dialog.summary.historyAccess === 'loading' ? 'loading' : 'error'; this.value.message = this.dialog.summary.historyMessage || tr('토론방 기록 공개 범위를 확인해 주세요.'); this.publish(); return
    }
    if (this.dialog.summary.kind === 'secret') {
      this.value.status = 'unsupported'; this.value.message = tr('이 기기에서는 아직 비밀 대화를 열 수 없습니다.'); this.publish(); return
    }
    this.query = JSON.stringify({ ...messagesQuery(this.dialog), limit: undefined })
    // B87: the messages this chat had when it was last open show at once, as Telegram draws a History it already has;
    // the listen then asks only for what changed since (a RESET or a mismatch reads everything again).
    const kept = useKept && !stays ? this.kept(this.query) : null
    const room = this.dialog.roomTop ?? this.dialog.summary
    this.stays = stays
    this.limit = kept?.limit ?? (useKept && !(this.dialog.summary.unreadCount > 0) ? firstPageSize : pageSize) + 1
    const structuredQuery = messagesQuery(this.dialog, undefined, this.limit)
    if (stays) { this.top = []; this.token = null }
    if (kept) {
      this.firstLine = false
      // With the page comes the token it was kept with: left before the listen answers, the room is kept again as it was.
      this.top = this.sorted(kept.documents); this.token = kept.token
      this.value.hasMore = kept.hasMore === true
      this.showLatest(kept.older ?? [])
      // B606 (reports/desktop/2026-11-12-1217-self-review.md #1): a kept page older than the room's newest message
      // (summary.top) misses what came while the chat was closed; shown, the window decided where the unread start on
      // it — every row read, so the bottom with no divider. tdesktop's History keeps taking updates while closed
      // (isReadyFor sees the new ones). Such a page is held: the window waits for the first current snapshot, as it
      // waits for the page around the first unread (B598), and shows the kept page only if the listen does not come.
      // #294 (가) (review 14:31 ⑴): held, the window stayed empty until then — up to keptHoldMs. tdesktop draws the History it
      // holds at once (history_widget.cpp:3565-3568 → historyLoaded), so the page is drawn now, marked keptStale: the window
      // decides the unread entry, a notice's message and the left place only on the first current snapshot (or on this page
      // once the listen does not come — showKept), and reads nothing from it meanwhile.
      const newest = this.top[0]
      if (newest && compareTop(room, rawPosition(newest, this.dialog.summary.id)) > 0) {
        this.keptHeld = true
        recordHistoryStep('history-kept', `${this.top.length} held`)
        this.keptTimer = setTimeout(() => this.showKept(), keptHoldMs)
        this.keptTimer.unref?.()
        this.value.status = 'ready'; this.value.message = ''; this.value.kept = true; this.value.keptStale = true
        this.publish()
      } else {
        this.value.status = 'ready'; this.value.message = ''; this.value.kept = true
        recordHistoryStep('history-kept', String(this.top.length))
        this.publish()
      }
      // #989: seen deleted while the room was closed (rooms-ahead.ts renewed).
      if (kept.gone) this.photosGone(kept.gone)
    } else if (useKept && !stays) this.showLine()
    // #294 first open (review 18:3x A): the room's latest page is a target on the reader's history stream, already open
    // (watch shared → FirestoreReader.historyTargets) — not a stream of its own, which the server took ≈1.3 s to start
    // (reports/desktop/2026-12-14-first-open-ms). Closing the room removes the target; the stream stays for the next room.
    this.stopTail = this.reader.watch({ query: { parent: `${documents}/chats/${this.dialog.summary.id}`, structuredQuery } },
      this.abort.signal, {
        resumeToken: token => { if (!this.closed && !this.failed) this.token = token },
        snapshot: (entries, readTime) => {
          if (this.closed || this.failed) return
          this.keptHeld = false; clearTimeout(this.keptTimer); this.value.kept = undefined; this.value.keptStale = undefined; this.firstLine = false; this.stays = false
          this.stamp(entries.values(), readTime)
          // Review 12-02 15:3x ①: a row that left the newest page from inside it is gone (deleted-photo-cache.ts goneFromLatest).
          const gone = goneFromLatest(this.top, entries, this.limit, doc => rawPosition(doc, this.dialog.summary.id))
          this.top = this.sorted(entries.values())
          if (this.following) {
            // Query-window removal does not delete older history. A following
            // view displays the current latest page; older views use doc targets.
            // #294 ①: tdesktop takes no message off the top of a history as new ones come, so what they push out of a
            // first page of 30 stays here too, up to a whole page (each then has its document watch, observeRows) —
            // as long as the page still meets what was shown: after a longer gap only the newest are shown.
            const edge = this.top[this.livePage - 1], chat = this.dialog.summary.id
            this.showLatest(edge && this.top.length > this.livePage && this.meets() ? this.sorted(this.rows.values()).filter(doc => comparePosition(rawPosition(doc, chat), rawPosition(edge, chat)) < 0) : [])
            this.value.newerAvailable = false
          } else if (this.attached && this.rows.size && this.top.length > this.livePage && !this.meets()) {
            // #294 ①: more came while the listen was away than its page holds. Put under the rows here it would hide what
            // lies between, so the window no longer reaches the newest and reads down to it, as after a jump (B184).
            this.attached = false; this.value.newerAvailable = true
          } else if (this.attached) {
            // B184: the live page replaces only its own rows; the older ones the window holds stay with their watches. It
            // does not reach above the window's oldest row — a jump's window keeps its half before (B184 cond. 2).
            const chat = this.dialog.summary.id, oldest = this.sorted(this.rows.values()).at(-1)
            const page = this.top.slice(0, this.livePage).filter(doc => !oldest || comparePosition(rawPosition(doc, chat), rawPosition(oldest, chat)) >= 0)
            const names = new Set(page.map(doc => doc.name)), edge = page.at(-1)
            const older = edge ? [...this.rows.values()].filter(doc => !names.has(doc.name) &&
              comparePosition(rawPosition(doc, chat), rawPosition(edge, chat)) < 0) : [...this.rows.values()]
            this.rows = new Map([...page, ...older].map(doc => [doc.name, doc]))
            this.value.newerAvailable = false
          } else {
            // During older browsing only exact document targets own the rows.
            // Two independent streams must not race to overwrite the same row.
            this.value.newerAvailable = true
          }
          this.value.status = 'ready'; this.value.message = ''; this.observeRows(); this.publish()
          this.photosGone(gone)
        },
        // HistoryWidget keeps its messages while the stream reconnects; the next snapshot replaces the page.
        reconnecting: reason => { if (!this.closed && !this.failed) { this.cancelPage(); if (reason) { this.listenDown(); this.showKept() } } },
        state: (state, error) => {
          if (this.closed || this.failed) return
          if (state === 'ready') { this.markLive(); this.releaseNextLive() }
          else if (state === 'error') this.fail(error!)
          else if (state === 'loading') {
            // B184 (Phase1 10-07): the live page a window joins on reaching the newest is a new listen, which says
            // «loading» as it starts (relisten, firestore-rpc.ts). That is not a reconnect: the window keeps its rows and
            // its place until the page's first snapshot merges into it. Clearing it here emptied the screen, jumped it to
            // the newest 80 rows and cut the scroll to 0 — tdesktop adds the rows read down and keeps the view
            // (history_widget.cpp addMessagesToBack → updateHistoryGeometry(false, true, ScrollChangeNoJumpToBottom)).
            // #1167: nor does it take away the room's last line, drawn as the room opened — a target added to the open stream says «loading»
            // in the same moment, and one cut before its first answer says it again — or the page left for the newest one.
            if (this.attached || this.firstLine || this.stays) return
            this.keptHeld = false; clearTimeout(this.keptTimer); this.value.kept = undefined; this.value.keptStale = undefined
            this.cancelPage()
            // Reconnect discards rows whose server authorization is not current.
            this.rows.clear(); this.top = []; this.token = null; this.stopGroups()
            this.value.status = 'loading'; this.value.message = error?.message ?? ''; this.value.before = null; this.value.hasMore = false; this.value.newerAvailable = false; this.value.focusMessageId = undefined; this.value.focusSeq = undefined; this.value.entry = undefined; this.following = true; this.attached = false; this.publish()
          }
        },
      }, this.limit, undefined, kept ? { token: kept.token, documents: new Map(kept.documents.map(doc => [doc.name, doc])) } : undefined, { shared: true })
  }
  // B87: what to keep when this chat closes — the latest messages as the server last confirmed them, with the token to
  // resume from. Nothing while it is failed, still loading or has no token — nor when no latest page is held: a
  // jump's window (the first unread's, a search result's) stops the tail and empties `top` (jump below), and keeping
  // that kept an empty page with the stopped tail's token, so the room opened again as a ready page of 0 rows and its
  // listen resumed from a token whose documents were not kept (isolated run b5d, review 23:3x).
  keep(): KeptHistory | null {
    if (this.closed || this.failed || this.firstLine || this.value.status !== 'ready' || !this.token || !this.query || !this.top.length) return null
    const older = this.olderShown()
    return { query: this.query, limit: this.limit, documents: [...this.top], token: this.token, ...(older.length ? { older, hasMore: this.value.hasMore || this.rows.size > this.livePage + older.length } : {}) }
  }
  // #294 ①: what the window shows under its live page and joined to it, up to a whole page of both — kept with it, as tdesktop
  // keeps all a History loaded, so a room left further up than its first thirty opens again where it was left.
  private olderShown(): FirestoreDocument[] {
    const edge = this.top[this.livePage - 1], chat = this.dialog.summary.id
    if (!edge || this.top.length <= this.livePage || !(this.following || this.attached) || !this.meets()) return []
    return this.sorted(this.rows.values()).filter(doc => comparePosition(rawPosition(doc, chat), rawPosition(edge, chat)) < 0).slice(0, Math.max(0, pageSize - this.livePage))
  }
  // The live page holds a message the window shows: nothing lies between them.
  private meets(): boolean { return this.top.slice(0, this.livePage).some(doc => this.rows.has(doc.name)) }
  // The window is the newest messages: the live page, and `older` under it, a whole page at most.
  private showLatest(older: FirestoreDocument[]): void {
    const all = [...this.top.slice(0, this.livePage), ...older], shown = all.slice(0, pageSize), oldest = shown.at(-1)
    this.rows = new Map(shown.map(doc => [doc.name, doc]))
    this.value.before = oldest ? rawPosition(oldest, this.dialog.summary.id) : null
    // What was under the rows that stay is still there.
    this.value.hasMore = older.length ? this.value.hasMore || all.length > shown.length : this.top.length > shown.length
  }
  private sorted(rows: Iterable<FirestoreDocument>): FirestoreDocument[] {
    return [...rows].sort((a, b) => comparePosition(rawPosition(b, this.dialog.summary.id), rawPosition(a, this.dialog.summary.id)))
  }
  private stamp(docs: Iterable<FirestoreDocument>, readTime: WatchReadTime | undefined): void {
    if (!readTime) return
    for (const doc of docs) {
      const known = this.readAt.get(doc)
      if (!known || compareReadTime(known, readTime) < 0) this.readAt.set(doc, readTime)
    }
  }
  private stopGroups(): void { this.rowGroups.stop() }
  private observeRows(): void {
    const live = this.following || this.attached ? new Set(this.top.slice(0, this.livePage).map(doc => doc.name)) : new Set<string>()
    this.rowGroups.observe(new Set([...this.rows.keys()].filter(name => !live.has(name))))
  }
  // #571 ㉢: a page asked for without a line the server had already drawn. The room is opened again under it first (a microtask), so its reader ends as one
  // whose room was closed does: with nothing said.
  private async ask(...asked: Parameters<FirestoreReader['query']>): Promise<FirestoreDocument[]> {
    try { return await this.reader.query(...asked) }
    catch (error) { if (refusedWithoutLine(this.dialog, error)) await null; throw error }
  }
  private fail(error: ReadFailure): void {
    if (this.closed || this.failed || refusedWithoutLine(this.dialog, error)) return
    this.markLive()
    recordHistoryStep('history-failed', error.code)
    this.releaseNextLive()
    this.failed = true; this.attached = false; this.cancelPage(); this.stopTail?.(); this.stopGroups(); this.replies.clear()
    this.value.status = 'error'; this.value.message = error.message
    this.rows.clear(); this.top = []; this.value.before = null; this.value.hasMore = false; this.value.newerAvailable = false
    this.publish()
  }
  // Self-review 3 M1 (entry-wait.ts WaitingHistory.unreadWaiting): the window hears whether this room's unread wait is armed.
  unreadWaiting(waiting: boolean): void {
    if (Boolean(this.value.unreadWait) === waiting) return
    this.value = { ...this.value, unreadWait: waiting || undefined }
    // Self-review 4 S5: a failed history too — its error snapshot went out with the mark on (fail publishes then).
    if (!this.closed) this.publish()
  }
  // This device's messages on their way changed: their quotes are read again with the rest.
  localRepliesChanged(): void { if (!this.closed && !this.failed) this.publish() }
  private publish(): void {
    if (this.closed) return
    clearTimeout(this.expiryTimer)
    try {
      const rows = this.sorted(this.rows.values()), held = this.heldShown(), raw = held.length ? this.sorted([...rows, ...held]) : rows
      const kept = new Set(held)
      this.value.after = rows[0] ? rawPosition(rows[0], this.dialog.summary.id) : null
      if (this.rows.size + pageSize > historyLimit) this.value.full = true; else delete this.value.full
      // The rows' bound; those kept for this account alone have the same one on their own listen (held-messages.ts).
      if (rows.reduce((total, doc) => total + JSON.stringify(doc).length, 0) > 32 * 1024 * 1024) throw new ReadFailure('data')
      const messages = raw.map(doc => {
        const message = decodeMessage(doc, this.dialog)
        const own = message && !message.encrypted ? this.dialog.held?.reactions(message.id) ?? null : null
        const updated = message && !message.encrypted ? this.reactionUpdates.reactions(message.id, doc, this.dialog.accountUid, id => senderNameOf(this.dialog, id), own?.mine ?? null) : null
        const mine = message && updated ? { ...message, reactions: updated, ...(own ? { ownReactions: own.version } : {}) } : message, words = message && this.dialog.held?.edit?.(message.id)?.version
        const lines = mine?.note ? this.dialog.held?.checks?.(mine.id) ?? null : null, note = mine?.note ? namedNote({ ...mine.note, ...(lines ? { checks: checksOver(mine.note.checks, lines.checks, this.dialog.accountUid) } : {}) }, id => this.dialog.participantNames[id] ?? '') : null
        const own1 = mine && note ? { ...mine, note } : mine
        const shown = own1 && (kept.has(doc) || words) ? { ...own1, ...(kept.has(doc) ? { held: true as const } : {}), ...(words ? { ownWords: words } : {}) } : own1
        // The poll's own answer for this account, read beside the message (poll-votes.ts).
        return shown?.poll ? { ...shown, poll: { ...shown.poll, mine: this.pollVotes.mine(shown.id) } } : shown
      }).filter((message): message is ChatMessage => message !== null && !this.hidden(message.id)).reverse()
      // Loaded rows retain their existing authoritative owner. Only off-window
      // originals need separate, bounded document targets; never recurse replies.
      const local = this.value.status === 'ready' ? [...new Set(this.localReplies())] : []
      // The newest come first: past the bound (#915, hundreds kept for this account alone), one further up is asked for when its answer is on screen (replyShown).
      const wanted = new Set(this.value.status !== 'ready' ? [] : [...new Set([...local, ...[...messages].reverse().flatMap(message =>
        message.replyToId && message.replyToId !== message.id ? [message.replyToId] : [])])].filter(id => !this.docOf(id)))
      const asked = new Set([...[...wanted].slice(0, historyLimit), ...this.onScreen.filter(id => wanted.has(id))])
      this.replies.setTargets([...asked])
      const quote = (replyToId: string): ReplyPreview => {
        // B354: a quote of a message deleted for me is the quote of a deleted one — tdesktop removeDependencyMessage →
        // HistoryMessageReply::clearData (history_item_components.cpp:659-703), drawn «Deleted message».
        if (this.hidden(replyToId)) return { state: 'unavailable' }
        const original = this.docOf(replyToId)
        return original ? originalPreview(replyOriginal(original, this.dialog), this.dialog) : wanted.has(replyToId) && !asked.has(replyToId) ? { state: 'loading', unasked: true } : this.replies.preview(replyToId)
      }
      this.value.messages = messages.map(message => {
        if (!message.replyToId) return message
        return { ...message, reply: message.replyToId === message.id ? { state: 'unavailable' as const } : quote(message.replyToId) }
      })
      this.value.replyQuotes = Object.fromEntries(local.map(id => [id, quote(id)]))
      // Ask for the answers of the polls now on screen; an answer that lands publishes again.
      if (this.value.status === 'ready') this.pollVotes.follow(this.value.messages)
      const now = serverNow(), nextExpiry = [...raw.map(expiry), this.replies.nextExpiry()].filter((time): time is number => time !== null && time > now).sort((a, b) => a - b)[0]
      if (nextExpiry) this.expiryTimer = setTimeout(() => this.publish(), Math.min(2147483647, Math.max(1, nextExpiry - now + 1)))
      // What has already expired is taken from the server as well, so it is gone for the other side too.
      if (this.value.status === 'ready') this.expired.sweep(rows)
    } catch {
      this.fail(new ReadFailure('data')); return
    }
    this.value.revision = this.nextRevision(); this.changed(this.snapshot)
  }
  // An answer on screen whose original was past the bound: asked for with the others of its screen, the last ones shown first.
  private onScreen: string[] = []
  private screenTimer: ReturnType<typeof setTimeout> | undefined
  replyShown(messageId: string): void {
    const reply = this.closed || this.failed ? undefined : this.value.messages.find(message => message.id === messageId), id = reply?.replyToId
    if (!id || reply?.reply?.state !== 'loading' || !reply.reply.unasked) return
    this.onScreen = [id, ...this.onScreen.filter(other => other !== id)].slice(0, shownReplies)
    this.screenTimer ??= setTimeout(() => { this.screenTimer = undefined; if (!this.closed && !this.failed && this.value.status === 'ready') this.publish() }, 30)
  }
  // reactionUpdated for a message of this history: shown at once, until its document says as much.
  reactionUpdated(messageId: string, map: Record<string, unknown>, version: number): void {
    if (this.closed || this.failed) return
    const doc = this.docOf(messageId)
    if (!doc) return
    if (this.reactionUpdates.remember(messageId, map, version, doc) && this.value.status === 'ready') this.publish()
  }
  // A message deleted for this person only leaves the history at once.
  hiddenChanged(): void {
    if (this.closed || this.failed || this.value.status !== 'ready') return
    this.photosGone(this.newlyHidden())
    this.publish()
  }
  // Review 12-02 15:3x ① (P3 ③, tdesktop schedulePhotoCacheClear, data_session.cpp:2406-2434): the photos of rows gone
  // from this room — deleted on the server (the newest page, an older row's watch) or for this person — go to the
  // account's queue, which clears each path no row still shown points to (photoHasItemReferences, :2464-2467).
  private readonly clearedHidden = new Set<string>()
  private newlyHidden(): FirestoreDocument[] {
    return this.allDocs().filter(doc => {
      const id = doc.name.slice(doc.name.lastIndexOf('/') + 1)
      if (!this.hidden(id) || this.clearedHidden.has(id)) return false
      this.clearedHidden.add(id); return true
    })
  }
  private photoPaths(doc: FirestoreDocument): string[] {
    try {
      const message = decodeMessage(doc, this.dialog)
      return message && !message.encrypted ? photoCachePaths(roomMedia(doc, this.dialog, message.kind)) : []
    } catch { return [] }
  }
  // Review 12-02 15:3x ③ (tdesktop History::clearUpTill, history.cpp:4518-4540): the photos of the rows this window holds at
  // or before a new boundary — the ones a history clear took — and what the rows after it still point to.
  clearedPhotos(cutoff: MessagePosition | null | undefined): { gone: GonePhotos[]; inUse: (path: string) => boolean } {
    const { cleared, left } = splitAtCutoff(this.allDocs(), cutoff, doc => rawPosition(doc, this.dialog.summary.id))
    const kept = new Set(left.flatMap(doc => this.photoPaths(doc)))
    return { gone: this.gonePhotos(cleared), inUse: path => kept.has(path) }
  }
  private gonePhotos(docs: readonly FirestoreDocument[]): GonePhotos[] {
    return docs.flatMap(doc => { const paths = this.photoPaths(doc); return paths.length ? [{ messageId: doc.name.slice(doc.name.lastIndexOf('/') + 1), paths }] : [] })
  }
  private photosGone(docs: readonly FirestoreDocument[]): void {
    if (this.closed || !docs.length) return
    const gone = this.gonePhotos(docs)
    if (!gone.length) return
    // Asked once the queue runs, for every path of them: the room's messages are read once for all.
    let shown: Set<string> | null = null
    this.photosDropped(gone, path => (shown ??= new Set(this.allDocs().flatMap(doc =>
      this.hidden(doc.name.slice(doc.name.lastIndexOf('/') + 1)) ? [] : this.photoPaths(doc)))).has(path))
  }
  latest(): HistorySnapshot {
    if (this.value.status !== 'ready') return this.snapshot
    this.moveCount++
    this.cancelPage()
    // A fresh CURRENT boundary avoids restoring a cached tail older than a
    // loaded document's edit/deletion snapshot on another stream.
    // #1167: the page on screen stays until the newest is here, as tdesktop keeps the history it shows while it loads another place of it
    // (HistoryWidget::showHistory → delayedShowAt); it said «loading» with nothing in it for as long as the answer took.
    this.renew(); return this.snapshot
  }
  private renew(): void {
    this.stopTail?.(); this.keptHeld = false; clearTimeout(this.keptTimer)
    this.value.focusMessageId = undefined; this.value.focusSeq = undefined; this.value.entry = undefined
    this.following = true; this.attached = false; this.start(true, true); this.observeRows()
  }
  // Where a read forward starts: at the moment asked for, or after this account's own boundary when that is later. Never on it (#477): what lies there is not
  // shown, and the rules may refuse a list that takes it in (contracts/group-invite-link.md §10-7 1).
  private readFrom(start: MessagePosition): { from: MessagePosition; op: 'GREATER_THAN' | 'GREATER_THAN_OR_EQUAL' } {
    const line = this.dialog.cutoff
    return line && withinCutoff(start, line) ? { from: line, op: 'GREATER_THAN' } : { from: start, op: 'GREATER_THAN_OR_EQUAL' }
  }
  // Telegram's jump to date (resolveJumpToDate: the first message at or after the day's start), found with an
  // ascending query from that moment; null when nothing that can be shown comes after it.
  async dateTarget(at: number): Promise<MessagePosition | null> {
    if (this.closed || this.failed || this.paging || this.value.status !== 'ready' || !Number.isSafeInteger(at) || at < 0) throw new Error(tr('기록을 불러온 뒤 다시 선택해 주세요.'))
    const start = positionAt(at, '')
    const { from, op } = this.readFrom(start)
    const query = { from: [{ collectionId: 'messages' }], where: { fieldFilter: { field: { fieldPath: 'createdAt' }, op, value: positionValue(from) } },
      orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'ASCENDING' }, { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit: { value: 20 } }
    const rows = await this.ask(`${documents}/chats/${this.dialog.summary.id}`, query, this.abort.signal)
    const chat = this.dialog.summary.id, held = this.held().filter(doc => comparePosition(rawPosition(doc, chat), from) >= 0)
    for (const doc of this.sorted([...rows, ...held]).reverse()) {
      const message = decodeMessage(doc, this.dialog)
      if (message && !this.hidden(message.id)) return message.position
    }
    return null
  }
  // F-MB-003: where one message of this room is, read by its id — the message a notice of this account's own message opens.
  async messageTarget(messageId: string): Promise<MessagePosition | null> {
    if (this.closed || this.failed || this.paging || this.value.status !== 'ready') throw new Error(tr('기록을 불러온 뒤 다시 선택해 주세요.'))
    const chat = this.dialog.summary.id, name = `${documents}/chats/${chat}/messages/${messageId}`
    const here = this.held().find(row => row.name === name)
    const rows = here ? [here] : await unlessBeforeMyLine(this.dialog, this.reader.query(`${documents}/chats/${chat}`, { from: [{ collectionId: 'messages' }],
      where: { fieldFilter: { field: { fieldPath: '__name__' }, op: 'EQUAL', value: { referenceValue: name } } }, limit: { value: 1 } }, this.abort.signal), [])
    const doc = rows.find(row => row.name === name), message = doc ? decodeMessage(doc, this.dialog) : null
    return message && !this.hidden(message.id) ? message.position : null
  }
  // F-MB-003: the first unread message after the read position (tdesktop History::loadAroundId — the first unread, or the
  // read boundary), for a room whose first page does not reach the boundary. The same rule as the window's divider
  // (unreadCandidate); nothing among the next rows → null, and the room stays at the bottom.
  async unreadTarget(cursor: ReadCursor, self: string, seen?: { full: boolean }): Promise<MessagePosition | null> {
    // #479: also while the first page is on its way — the target search goes alongside it (session.ts jumpUnread).
    if (this.closed || this.failed || this.paging || (this.value.status !== 'ready' && this.value.status !== 'loading') || !Number.isSafeInteger(cursor.at) || cursor.at < 0) throw new Error(tr('기록을 불러온 뒤 다시 선택해 주세요.'))
    const start = positionAt(cursor.at, '')
    const { from, op } = this.readFrom(start)
    const chat = this.dialog.summary.id
    // B606 덧 (self-review #3): rows that are not candidates (post copies read in the channel, my own) can fill the
    // first 20 after the read position; the next 20 are read then, up to unreadPages pages, before «nothing to go to».
    let after: FirestoreDocument | null = null
    for (let page = 0; page < unreadPages; page++) {
      const query = { from: [{ collectionId: 'messages' }], where: { fieldFilter: { field: { fieldPath: 'createdAt' }, op, value: positionValue(from) } },
        orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'ASCENDING' }, { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit: { value: unreadPageRows },
        ...(after ? { startAt: { before: false, values: [positionValue(rawPosition(after, chat)), { referenceValue: after.name }] } } : {}) }
      const rows = await this.ask(`${documents}/chats/${chat}`, query, this.abort.signal)
      if (this.closed || this.failed) return null
      const ascending = this.sorted(rows).reverse()
      if (page === 0 && seen) seen.full = ascending.length >= unreadPageRows
      for (const doc of ascending) {
        const message = decodeMessage(doc, this.dialog)
        if (message && !this.hidden(message.id) && unreadCandidate(message, cursor, self, this.dialog.summary.postReadMark)) return message.position
      }
      if (ascending.length < unreadPageRows) return null
      after = ascending.at(-1)!
    }
    return null
  }
  // B184: a jump reads around its message, as tdesktop's delayedShowAt reads half a page each side of it
  // (history_widget.cpp:5083-5085) and TI its halfLimit: up to half before (the message itself among them) and up to
  // half after, never more of one side for less of the other. With nothing more after, the window reaches the newest
  // and stays live (attached); otherwise reading down goes on with newer(). The rows on screen stay until the new ones
  // are here, so the chat does not go blank in between.
  // #479: the unread entry prepared as the room opens (prepareUnread) — tdesktop's first request already goes around the read
  // position (firstLoadMessages, history_widget.cpp:5303-5325; History::loadAroundId, history.cpp:2345-2349). The first
  // unread's search and the read around it start with the first page, so the jump after that page takes the longer of the
  // two, not their sum. The read around is left out when fewer rows than one search page follow the read position: the
  // first page (pageSize) then holds the boundary and the window opens there with no jump. Taken once, for that cursor.
  private earlyUnread: EarlyUnread | null = null
  prepareUnread(cursor: ReadCursor, self: string): void {
    if (this.closed || this.failed || !Number.isSafeInteger(cursor.at) || cursor.at < 0) return
    const seen = { full: false }
    // A failed search fails the jump that takes it, as its own search would (the network wait, #5-D).
    const target = this.unreadTarget(cursor, self, seen)
    target.catch(() => {})
    const early: EarlyUnread = { cursor, at: Date.now(), target, around: null }
    this.earlyUnread = early
    target.then(position => {
      if (this.earlyUnread !== early || this.closed || !position || !seen.full) return
      early.around = this.aroundRows(position, this.abort.signal).catch(() => null)
      early.around.catch(() => {})
    }, () => {})
  }
  // The prepared entry as it is now: its search, and its read around once the search said one is needed (null before or
  // without). Synchronous, so the jump knows at once whether to read again.
  preparedUnread(cursor: ReadCursor): { target: Promise<MessagePosition | null>; around: Promise<AroundRows | null> | null; ahead?: true } | null {
    const early = this.earlyUnread
    // Only for the entry it was prepared for: a jump asked much later (a wait's late jump) reads again, not rows of then.
    if (!early || this.closed || early.cursor.at !== cursor.at || early.cursor.id !== cursor.id || Date.now() - early.at > earlyUnreadMs) { this.earlyUnread = null; return null }
    this.earlyUnread = null
    return { target: early.target, get around() { return early.around }, ahead: early.ahead }
  }
  // #989: the same, read for a room that is closed and given to its history as it opens; `around` null: no first unread, or no answer.
  unreadAhead(cursor: ReadCursor, self: string): EarlyUnread {
    const target = this.unreadTarget(cursor, self)
    return { cursor, at: Date.now(), target, around: target.then(position => position && this.aroundRows(position, this.abort.signal)).catch(() => null), ahead: true }
  }
  adoptUnread(early: EarlyUnread): void { this.earlyUnread = { ...early, at: Date.now() } }
  private async aroundRows(target: MessagePosition, signal: AbortSignal): Promise<AroundRows> {
    const half = Math.floor(pageSize / 2), chat = this.dialog.summary.id
    const earlier = messagesQuery(this.dialog, target, half + 1, true)
    let olderTime: WatchReadTime | undefined, newerTime: WatchReadTime | undefined
    const [olderRows, newerRows] = await Promise.all([
      this.ask(`${documents}/chats/${chat}`, earlier, signal, time => { olderTime = time }),
      this.ask(`${documents}/chats/${chat}`, newerMessagesQuery(this.dialog, target, half + 1), signal, time => { newerTime = time })])
    return { target, olderRows, newerRows, olderTime, newerTime }
  }
  async jump(target: MessagePosition, entry?: 'unread' | 'read', early?: Promise<AroundRows | null> | null): Promise<HistorySnapshot> {
    if (this.closed || this.failed || this.paging || this.value.status !== 'ready') throw new Error(tr('기록을 불러온 뒤 다시 선택해 주세요.'))
    this.cancelPage(); this.moveCount++
    const epoch = this.epoch, move = this.moveCount, pageAbort = new AbortController()
    // B606 덧 #7: cut short by the listen starting again (cancelPage) rather than by the person's own move (moves),
    // the jump says what B597 says for a read that met no network, instead of ending with nothing on screen or said.
    const cut = (): HistorySnapshot => {
      if (!this.closed && !this.failed && this.moveCount === move) throw new JumpFailure('network', tr('메시지로 이동하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.'))
      return this.snapshot
    }
    this.pageAbort = pageAbort
    // B597: until the window is replaced (moved) a failed jump has changed nothing on screen; missing: the server has no
    // such message to show (gone, or not one this account can read).
    let moved = false, missing = false
    const task = (async (): Promise<HistorySnapshot> => {
      try {
        const half = Math.floor(pageSize / 2), chat = this.dialog.summary.id, signal = AbortSignal.any([this.abort.signal, pageAbort.signal])
        // #479: the rows read around as the room opened, when they were read around this same message; else read now.
        const ready = early ? await early.catch(() => null) : null
        if (pageAbort.signal.aborted) return cut()
        const { olderRows, newerRows, olderTime, newerTime } = ready && ready.target.id === target.id && comparePosition(ready.target, target) === 0 ? ready : await this.aroundRows(target, signal)
        if (this.closed || this.failed) return this.snapshot
        if (epoch !== this.epoch) return cut()
        this.stamp(olderRows, olderTime); this.stamp(newerRows, newerTime)
        const before = this.sorted(olderRows), after = this.sorted(newerRows).reverse()
        const selected = before.find(doc => rawPosition(doc, chat).id === target.id) ?? this.held().find(doc => comparePosition(rawPosition(doc, chat), target) === 0)
        const reason = before.some(doc => comparePosition(rawPosition(doc, chat), target) > 0) || after.some(doc => comparePosition(rawPosition(doc, chat), target) <= 0) ? 'cursor'
          : !selected ? 'target-missing' : !decodeMessage(selected, this.dialog) ? 'target-hidden' : ''
        if (reason) { recordHistoryStep('jump-check', `${reason} rows=${before.length}+${after.length}`); missing = reason !== 'cursor'; throw new ReadFailure('data') }
        const olderPage = before.slice(0, half), newerPage = after.slice(0, half), atNewest = after.length <= half
        moved = true
        this.stopTail?.(); this.stopTail = null; this.stopGroups()
        this.following = false; this.attached = atNewest; this.stays = false; this.firstLine = false; this.top = []
        this.rows = new Map([...newerPage, ...olderPage].map(doc => [doc.name, doc]))
        this.value.before = olderPage.length ? rawPosition(olderPage.at(-1)!, chat) : null
        this.value.hasMore = before.length > half; this.value.newerAvailable = !atNewest
        this.value.status = 'ready'; this.value.message = ''; this.value.focusMessageId = target.id; this.value.focusSeq = move; this.value.kept = undefined; this.value.keptStale = undefined; this.value.entry = entry
        if (atNewest) this.start(false)
        this.observeRows(); this.publish()
      } catch (error) {
        if (error instanceof JumpFailure) throw error
        if (this.closed || this.failed) return this.snapshot
        if (epoch !== this.epoch) return cut()
        const code = error instanceof ReadFailure ? error.code : null
        recordHistoryStep('jump-failed', code ?? (error instanceof Error ? error.name : 'unknown'))
        // B597 (contract B597-jump-failure §①·②): tdesktop keeps the history on screen when the request around a message
        // fails (messagesFailed → _delayedShowAtRequest = 0, history_widget.cpp:4804-4805) and says «Message doesn't
        // exist» when it is not there (:8452-8457). Read before anything moved, the window, its rows, its place and its live
        // tail are still the ones on screen: they stay, and only the notice is said. Emptying it to listen again from the
        // newest left an offline room blank under a notice that it had reloaded.
        if (!moved && (code === 'network' || code === 'cancelled')) throw new JumpFailure('network', tr('메시지로 이동하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.'))
        if (!moved && missing) throw new JumpFailure('missing', tr('메시지를 찾을 수 없습니다.'))
        // Anything else (a read that did not line up, a refusal): the latest page again, as before.
        this.cancelPage(); this.renew()
        throw new Error(tr('메시지로 이동하지 못했습니다. 최신 메시지를 다시 불러왔어요.'))
      }
      return this.snapshot
    })()
    this.paging = task; this.jumpTask = { task, move }
    try { return await task } finally { if (this.paging === task) this.paging = null; if (this.jumpTask?.task === task) this.jumpTask = null; if (this.pageAbort === pageAbort) this.pageAbort = null }
  }
  // Self-review 16 F4 (review 21:5x ②): a wait's late jump (EntryWait) the person's own move overtook — their scroll or a send
  // in the window, said by its release — is cut as ↓ cuts it (latest): a move counted and the page cancelled, so the jump
  // ends with nothing put in (cut) instead of taking the room elsewhere after them. Only a jump: a page read up or down stays.
  // Self-review 17 F-A: only the jump named (`jump`, the move it made). One cut already (↓, the listen starting again) may
  // still be ending when the person opens another; that one is theirs and goes on, as tdesktop matches an answer to its
  // request id (history_widget.cpp:4804 · :4823 · :4897).
  letEntryGo(jump: number): void {
    if (this.closed || !this.paging || this.paging !== this.jumpTask?.task || this.jumpTask.move !== jump) return
    this.moveCount++
    this.cancelPage()
  }
  // B184: reading down from a window that does not reach the newest message — tdesktop loadMessagesDown
  // (history_widget.cpp:4990-5001) on the scroll's preload (:5203-5208). The page after the window's newest row is
  // added below; a window over historyLimit gives up its oldest rows. Reaching the newest, it joins the live page.
  async newer(after: MessagePosition): Promise<HistorySnapshot> {
    if (this.paging) return this.paging
    // #1167: on its way to the newest, the page left on screen reads no more of its own — it would keep the room away from there.
    if (this.stays || this.closed || this.failed || this.value.status !== 'ready' || !this.value.newerAvailable || !this.value.after || comparePosition(after, this.value.after) !== 0) return this.snapshot
    this.value.focusMessageId = undefined; this.value.focusSeq = undefined; this.value.entry = undefined
    const epoch = this.epoch, pageAbort = new AbortController()
    this.pageAbort = pageAbort
    const task = (async (): Promise<HistorySnapshot> => {
      try {
        const chat = this.dialog.summary.id
        let readTime: WatchReadTime | undefined
        const rows = await this.ask(`${documents}/chats/${chat}`, newerMessagesQuery(this.dialog, after), AbortSignal.any([this.abort.signal, pageAbort.signal]), time => { readTime = time })
        if (this.closed || this.failed || epoch !== this.epoch) return this.snapshot
        this.stamp(rows, readTime)
        const ascending = this.sorted(rows).reverse()
        if (ascending.some(doc => comparePosition(rawPosition(doc, chat), after) <= 0)) throw new ReadFailure('data')
        for (const doc of ascending.slice(0, pageSize)) this.rows.set(doc.name, doc)
        let all = this.sorted(this.rows.values())
        if (all.length > historyLimit) {
          all = all.slice(0, historyLimit)
          this.value.hasMore = true; this.value.before = rawPosition(all.at(-1)!, chat)
        }
        this.rows = new Map(all.map(doc => [doc.name, doc]))
        if (ascending.length <= pageSize) {
          this.attached = true; this.value.newerAvailable = false
          this.stopTail?.(); this.stopTail = null
          this.start(false)
        } else this.value.newerAvailable = true
        this.observeRows(); this.publish()
      } catch (error) {
        if (!this.closed && !this.failed && epoch === this.epoch) recordHistoryStep('newer-failed', error instanceof ReadFailure ? error.code : 'unknown')
        if (!this.closed && !this.failed && epoch === this.epoch) throw error instanceof ReadFailure ? error : new ReadFailure('network')
      }
      return this.snapshot
    })()
    this.paging = task
    try { return await task } finally { if (this.paging === task) this.paging = null; if (this.pageAbort === pageAbort) this.pageAbort = null }
  }
  async older(before: MessagePosition): Promise<HistorySnapshot> {
    if (this.paging) return this.paging
    if (this.stays || this.closed || this.value.status !== 'ready' || !this.value.hasMore || !this.value.before || comparePosition(before, this.value.before) !== 0) return this.snapshot
    this.value.focusMessageId = undefined; this.value.focusSeq = undefined; this.value.entry = undefined
    const epoch = this.epoch, pageAbort = new AbortController()
    this.pageAbort = pageAbort
    // Freeze the raw page boundary while the older server query is in flight. A window that reaches the newest stays
    // joined to the live page (B184), so new messages are still added below while older ones are read.
    if (this.following) this.attached = true
    this.following = false
    this.observeRows()
    const task = (async (): Promise<HistorySnapshot> => {
      try {
        let readTime: WatchReadTime | undefined
        const rows = await this.ask(`${documents}/chats/${this.dialog.summary.id}`, messagesQuery(this.dialog, before), AbortSignal.any([this.abort.signal, pageAbort.signal]), time => { readTime = time })
        if (this.closed || this.failed || epoch !== this.epoch) return this.snapshot
        this.stamp(rows, readTime)
        // Validate every raw cursor before deriving page progress, including rows
        // hidden by expiry/deletion markers. UI-visible rows are not the cursor.
        const sorted = this.sorted(rows)
        if (sorted.some(doc => comparePosition(rawPosition(doc, this.dialog.summary.id), before) >= 0)) throw new ReadFailure('data')
        this.following = false
        for (const doc of sorted.slice(0, pageSize)) this.rows.set(doc.name, doc)
        const all = this.sorted(this.rows.values())
        // Over the limit the newest rows go: the window no longer reaches the newest, and reading down brings them back.
        if (all.length > historyLimit) { this.value.newerAvailable = true; this.attached = false }
        this.rows = new Map(all.slice(-historyLimit).map(doc => [doc.name, doc]))
        const oldest = sorted[Math.min(pageSize, sorted.length) - 1]
        this.value.before = oldest ? rawPosition(oldest, this.dialog.summary.id) : before
        this.value.hasMore = sorted.length > pageSize
        this.observeRows(); this.publish()
      } catch (error) {
        if (!this.closed && !this.failed && epoch === this.epoch) recordHistoryStep('older-failed', error instanceof ReadFailure ? error.code : 'unknown')
        if (!this.closed && !this.failed && epoch === this.epoch) throw error instanceof ReadFailure ? error : new ReadFailure('network')
      }
      return this.snapshot
    })()
    this.paging = task
    try { return await task } finally { if (this.paging === task) this.paging = null; if (this.pageAbort === pageAbort) this.pageAbort = null }
  }
  private cancelPage(): void { this.epoch++; this.pageAbort?.abort(); this.pageAbort = null; this.paging = null }
  close(): void {
    if (this.closed) return
    this.closed = true; this.earlyUnread = null; this.keptHeld = false; clearTimeout(this.keptTimer); this.markLive(); this.releaseNextLive(); this.cancelPage(); this.abort.abort(); this.expired.close(); this.stopTail?.(); this.stopGroups(); this.replies.clear(); this.expired.close(); this.pollVotes.close(); clearTimeout(this.expiryTimer); clearTimeout(this.screenTimer)
    this.rows.clear(); this.top = []
  }
}
