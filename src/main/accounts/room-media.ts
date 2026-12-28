import type { ChatMessage, MessagePosition } from '../../shared/model'
import { comparePosition } from '../../shared/model'
import type { MediaRequest } from '../../shared/media'
import { stripAskWithin, stripAskWithinMessages, stripIdsLimit, type RoomMediaEnds, type RoomMediaSnapshot, type StripSide } from '../../shared/media-strip'
import { mediaResources } from '../media/media-document'
import type { FirestoreReader } from '../network/firestore-rpc'
import { readMessage, watchMessages } from './held-messages'
import { decodeMessage, senderNameOf, documents, historyReadable, mediaPageSize, messagesQuery, newerMessagesQuery, pageSize, rawPosition, ReadFailure, refusedWithoutLine, roomMediaNames, roomMediaQuery, type FirestoreDocument, type ReadDialog } from '../network/firestore-values'
import { tr } from '../../shared/i18n'

// #387 (contracts/desktop-0121-gallery-387.md): the room's photos and videos past what the window holds, for the photo viewer —
// tdesktop's SharedMediaWithLastViewer of type PhotoVideo (media_view_overlay_widget.cpp:3935-3957). Photos and videos alone
// are asked for (contracts/387-room-media-query.md); while the server's index for that is not built, the room's own pages are read and
// these kept (`page`). One ask at a time, at most five pages or 48 found; the next goes on from there, only when the viewer asks again.
const pagesPerAsk = 5, byteLimit = 8 * 1024 * 1024

export class RoomMedia {
  private abort = new AbortController()
  private readonly rows = new Map<string, FirestoreDocument>()
  private readonly edge: Record<StripSide, MessagePosition>
  private readonly from: Record<StripSide, MessagePosition>
  private readonly left: Record<StripSide, boolean>
  private stops: (() => void)[] = []
  private task: Promise<RoomMediaSnapshot> | null = null
  private bytes = 0
  // Stopped for its size, short of the room's end: what is held is then never the whole room.
  private cut = false
  private shown = true
  // The one being forwarded: read again when it was asked for, followed until the next or the room goes — not only while the viewer is open.
  private kept: { name: string; doc: FirestoreDocument | null; abort: AbortController; stop?: () => void } | null = null
  private closed = false
  // The server has the index for photos and videos alone: until it says it has not.
  private listed = true
  // `at`: the message opened. `ends`: how far the window's own list goes on each side (null: to the room's end), so that is not read again.
  constructor(readonly id: string, readonly dialog: ReadDialog, at: MessagePosition, private readonly reader: FirestoreReader, private readonly changed: (snapshot: RoomMediaSnapshot) => void,
    private readonly revision: () => number, private readonly hidden: (messageId: string) => boolean = () => false, ends: RoomMediaEnds = { older: at, newer: at }) {
    if (dialog.summary.kind === 'secret' || !historyReadable(dialog)) throw new ReadFailure('permission')
    this.edge = { older: ends.older ?? at, newer: ends.newer ?? at }
    this.from = { ...this.edge }
    this.left = { older: ends.older !== null, newer: ends.newer !== null }
  }
  // What was read still meets a window that goes this far: nothing between them is missing.
  meets(ends: RoomMediaEnds): boolean {
    return (ends.older ? comparePosition(ends.older, this.from.older) <= 0 : true) && (ends.newer ? comparePosition(ends.newer, this.from.newer) >= 0 : true)
  }
  private match(doc: FirestoreDocument): ChatMessage | null {
    const message = decodeMessage(doc, this.dialog)
    if (!message || message.encrypted || message.system || !message.readEligible || !message.version || message.circular || this.hidden(message.id)) return null
    return (message.kind === 'image' || message.kind === 'video') && (message.attachments ?? []).some(part => !part.blind) ? message : null
  }
  // #906: those kept for this account alone stand among what was read; one past it comes when the reading gets there.
  private held(): readonly FirestoreDocument[] {
    const held = this.dialog.held?.list() ?? []; if (!held.length) return held
    return held.filter(doc => { const at = rawPosition(doc, this.dialog.summary.id); return !this.rows.has(doc.name) && (!this.left.older || comparePosition(at, this.edge.older) >= 0) && (!this.left.newer || comparePosition(at, this.edge.newer) <= 0) })
  }
  private docOf(messageId: string): FirestoreDocument | undefined { return this.rows.get(`${documents}/chats/${this.dialog.summary.id}/messages/${messageId}`) ?? this.dialog.held?.get(messageId) ?? undefined }
  get snapshot(): RoomMediaSnapshot {
    const hits = [...this.rows.values(), ...this.held()].flatMap(doc => {
      const message = this.match(doc)
      return message ? [{ message, sender: message.senderId === this.dialog.accountUid ? tr('나') : senderNameOf(this.dialog, message.senderId) }] : []
    })
    return { id: this.id, revision: this.revision(), hits: hits.sort((a, b) => comparePosition(a.message.position, b.message.position)), older: this.left.older, newer: this.left.newer, whole: !this.left.older && !this.left.newer && !this.cut, within: this.listed ? stripAskWithin : stripAskWithinMessages, status: this.closed ? 'closed' : 'ready' }
  }
  // The viewer opened: what was read before comes back as it is, followed again; nothing is read.
  open(): RoomMediaSnapshot {
    if (!this.shown && !this.closed) { this.shown = true; this.abort = new AbortController(); this.watch([...this.rows.keys()]) }
    return this.snapshot
  }
  // The viewer closed: reading and following stop, what was read is kept for the next one in this room.
  pause(): void {
    this.shown = false; this.abort.abort()
    for (const stop of this.stops) stop()
    this.stops = []
  }
  more(side: StripSide): Promise<RoomMediaSnapshot> {
    if (this.task) return this.task
    if (this.closed || !this.shown || !this.left[side]) return Promise.resolve(this.snapshot)
    const task = this.read(side, this.abort.signal).finally(() => { if (this.task === task) this.task = null })
    this.task = task
    return task
  }
  // One page, and whether the room goes on past it.
  private async page(side: StripSide, signal: AbortSignal): Promise<{ docs: FirestoreDocument[]; more: boolean }> {
    const parent = `${documents}/chats/${this.dialog.summary.id}`
    if (this.listed) {
      try {
        const docs = await this.reader.query(parent, roomMediaQuery(this.dialog, this.edge[side], side), signal)
        return { docs, more: docs.length >= mediaPageSize }
      } catch (error) { if (!(error instanceof ReadFailure) || error.code !== 'index') throw error; this.listed = false } // No index is no end.
    }
    const query = side === 'older' ? messagesQuery(this.dialog, this.edge.older) : newerMessagesQuery(this.dialog, this.edge.newer)
    const docs = await this.reader.query(parent, query, signal), place = (doc: FirestoreDocument): MessagePosition => rawPosition(doc, this.dialog.summary.id)
    docs.sort((a, b) => comparePosition(place(a), place(b)) * (side === 'older' ? -1 : 1))
    return { docs: docs.slice(0, pageSize), more: docs.length > pageSize }
  }
  private async read(side: StripSide, signal: AbortSignal): Promise<RoomMediaSnapshot> {
    const found: string[] = [], place = (doc: FirestoreDocument): MessagePosition => rawPosition(doc, this.dialog.summary.id)
    try {
      for (let page = 0; page < pagesPerAsk && found.length < stripIdsLimit && this.left[side]; page++) {
        const { docs: rows, more } = await this.page(side, signal)
        if (signal.aborted || this.closed) break
        rows.sort((a, b) => comparePosition(place(a), place(b)) * (side === 'older' ? -1 : 1))
        const last = rows.at(-1)
        for (const doc of rows) if (!this.rows.has(doc.name) && this.match(doc)) { this.rows.set(doc.name, doc); found.push(doc.name); this.bytes += JSON.stringify(doc).length }
        if (last) this.edge[side] = place(last)
        if (more && this.bytes > byteLimit) this.cut = true
        this.left[side] = more && !this.cut
      }
    } catch (error) { if (!signal.aborted && !refusedWithoutLine(this.dialog, error) && !(error instanceof ReadFailure)) throw error } // Not read: the next ask goes on from here.
    if (!signal.aborted) this.watch(found)
    return this.snapshot
  }
  // A photo deleted (or edited) while the viewer is open goes from its list, as the history's do.
  private watch(names: readonly string[]): void {
    for (let offset = 0; offset < names.length; offset += pageSize) {
      const group = names.slice(offset, offset + pageSize), signal = this.abort.signal
      this.stops.push(this.reader.watch({ documents: { documents: [...group] } }, signal, {
        snapshot: entries => {
          if (signal.aborted || this.closed) return
          for (const name of group) { const doc = entries.get(name); if (doc) this.rows.set(name, doc); else this.rows.delete(name) }
          this.changed(this.snapshot)
        }, state: () => {}
      }, group.length, undefined, undefined, { shared: true }))
    }
  }
  updateNames(names: Record<string, string>): void {
    if (JSON.stringify(names) === JSON.stringify(this.dialog.participantNames)) return
    this.dialog.participantNames = names; this.hiddenChanged()
  }
  hiddenChanged(): void { if (this.shown && !this.closed) this.changed(this.snapshot) }
  versionOf(messageId: string): string | null {
    const doc = this.closed || !this.shown ? undefined : this.docOf(messageId)
    return doc ? this.match(doc)?.version ?? null : null
  }
  mediaResource(request: MediaRequest) {
    const doc = this.closed || !this.shown ? undefined : this.docOf(request.messageId), message = doc ? this.match(doc) : null
    if (!doc || !message || message.version !== request.version) return null
    return mediaResources(doc, roomMediaNames(doc, this.dialog), message.kind, false)[request.index] ?? null
  }
  // Review 12-19 08:2x ②: «전달» on a photo read past the window. What was read may be long ago and is followed only while the viewer is
  // open, so the message is read once more: gone or changed since, it is not forwarded (false), as one of the history is not.
  async hold(messageId: string, version: string): Promise<boolean> {
    this.release()
    const name = `${documents}/chats/${this.dialog.summary.id}/messages/${messageId}`
    if (this.closed || !this.docOf(messageId)) return false
    const held: NonNullable<RoomMedia['kept']> = { name, doc: null, abort: new AbortController() }; this.kept = held
    const doc = await readMessage(this.reader, this.dialog, messageId, held.abort.signal)
    if (this.closed || this.kept !== held) return false
    if (!doc) this.rows.delete(name); else if (this.rows.has(name)) this.rows.set(name, doc)
    if (this.shown) this.changed(this.snapshot)
    const message = doc ? this.match(doc) : null
    if (!message || message.version !== version) { this.release(); return false }
    held.doc = doc
    held.stop = watchMessages(this.reader, this.dialog, [name], held.abort.signal, { snapshot: entries => { held.doc = entries.get(name) ?? null }, state: () => {} }, 1)
    return true
  }
  private release(): void { this.kept?.abort.abort(); this.kept?.stop?.(); this.kept = null }
  forwardable(messageId: string, version: string): ChatMessage | null {
    const message = !this.closed && this.kept?.doc ? this.match(this.kept.doc) : null
    return message?.id === messageId && message.version === version ? message : null
  }
  forwardResource(request: MediaRequest) {
    const message = this.forwardable(request.messageId, request.version), doc = this.kept?.doc
    return message && doc ? mediaResources(doc, roomMediaNames(doc, this.dialog), message.kind, false)[request.index] ?? null : null
  }
  close(): void { this.pause(); this.release(); this.closed = true; this.rows.clear() }
}
