import { FirestoreReader, type ReadCredentials, type WatchEvents } from '../network/firestore-rpc'
import { beforeMyLine, decodeMessage, documents, expiry, mapField, mayHaveLine, pageSize, ReadFailure, stringField, timestamp, unlessBeforeMyLine, type FirestoreDocument, type HeldRoom, type OwnWords, type ReadDialog, type WireObject } from '../network/firestore-values'
import { object } from '../../shared/validation'
import { serverNow } from '../network/server-clock'
import { comparePosition, type ChatMessage, type MessagePosition } from '../../shared/model'
import { chatListPreviewText, messageListPreview, rowSender } from '../../shared/chat-list-preview'
import { messageLine } from './inquiry-rows'
import { inquiryOfQueueChatId, inquiryQueueChatId } from '../../shared/channel-inquiries'

// #906 (the user, 12-24 «차단 당한 사람이 알면 안 된다»; contracts/blocked-peer-answer-draft.md, 계약 2 §3 and §9): while app_config/blocked_peer_hide is on, what this
// account sends to someone who blocked it is kept for this account alone, in chats/{c}/senderOnly/{m}, a message in every field. It is drawn as any sent
// message with one check. One listen for the whole account finds them all — the open room, the list, another device's. What it sets on a message both
// read is kept there too, as its own reactions to that message (handoff/906-held-shape.md §3). A `kind` this build does not know is passed over.
//
// #626 (contracts/626-inquiry-block.md §4-6): what a channel takes no more of from this account is kept the same way, in channelInquiries/{i}/senderOnly, and
// comes in the same listen. An inquiry room goes by its client id here (inquiryQueueChatId), as in the store of what is hidden on this device.
//
// Nothing here says «held» to the person: not on screen, not in words, not in an error.
export const heldLimit = 20000
// A server without the rule yet refuses the listen: there are none, and it is asked again with a new connection, at the soonest this much later.
export const refusedRest = 10 * 60000
// A listen that worked and was then refused is asked for again this much later, as the chat list's is; one ended for something else — no index, more than can
// be read — this much; and each later every time, up to refusedRest.
export const againRest = 5000, failedRest = 60000
// The line of an auto-delete change made while blocked goes over to the room's own messages with the first message that reaches the other side, under the
// same id (906-held-shape.md §2). The two listens say so in either order: gone from here, it is drawn this much longer, so that it is one row throughout.
export const noticeMark = 'autodel_', noticeStay = 3000

export function heldTarget(uid: string): WireObject {
  return { query: { parent: documents, structuredQuery: { from: [{ collectionId: 'senderOnly', allDescendants: true }],
    where: { fieldFilter: { field: { fieldPath: 'senderId' }, op: 'EQUAL', value: { stringValue: uid } } } } } }
}
// The room's own document, of a chat or of an inquiry.
export function heldRoomPath(chatId: string): string {
  const inquiryId = inquiryOfQueueChatId(chatId)
  return inquiryId ? `${documents}/channelInquiries/${inquiryId}` : `${documents}/chats/${chatId}`
}
// The one message, for a room that does not have it among its messages. A list this account may make is one narrowed to its own (the rule reads senderId).
export function heldQuery(uid: string, chatId: string, messageId: string): WireObject {
  return { from: [{ collectionId: 'senderOnly' }], limit: { value: 1 }, where: { compositeFilter: { op: 'AND', filters: [
    { fieldFilter: { field: { fieldPath: 'senderId' }, op: 'EQUAL', value: { stringValue: uid } } },
    { fieldFilter: { field: { fieldPath: '__name__' }, op: 'EQUAL', value: { referenceValue: `${heldRoomPath(chatId)}/senderOnly/${messageId}` } } }] } } }
}
// One held message as the server has it now, under its own name; null when there is none, and from a server that has none of this yet.
export async function readHeld(reader: Pick<FirestoreReader, 'query'>, uid: string, chatId: string, messageId: string, signal: AbortSignal): Promise<FirestoreDocument | null> {
  try {
    const rows = await reader.query(heldRoomPath(chatId), heldQuery(uid, chatId, messageId), signal), doc = rows[0]
    return doc && heldMessage(doc, uid)?.id === messageId ? doc : null
  } catch (error) { if (error instanceof ReadFailure && error.code === 'permission') return null; throw error }
}
// All of a room's, read once, for when the listen has not said yet. The server has no index to give them by their time, so every page is read (a room has few).
async function readRoom(reader: Pick<FirestoreReader, 'query'>, uid: string, chatId: string, signal: AbortSignal): Promise<FirestoreDocument[]> {
  const found: FirestoreDocument[] = []; let after: string | null = null
  for (let read = 0; read < heldLimit; read += pageSize) {
    const rows: FirestoreDocument[] = await reader.query(`${documents}/chats/${chatId}`, { from: [{ collectionId: 'senderOnly' }],
      where: { fieldFilter: { field: { fieldPath: 'senderId' }, op: 'EQUAL', value: { stringValue: uid } } }, orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: { value: pageSize }, ...(after ? { startAt: { before: false, values: [{ referenceValue: after }] } } : {}) }, signal)
    for (const doc of rows) { const held = heldMessage(doc, uid); if (held) found.push(held.doc) }
    if (rows.length < pageSize) break
    after = rows.at(-1)!.name
  }
  return found
}
const placeOf = (doc: FirestoreDocument): MessagePosition => timestamp(doc.fields.createdAt?.timestampValue, doc.name.slice(doc.name.lastIndexOf('/') + 1))
const newestFirst = (docs: FirestoreDocument[]): FirestoreDocument[] => docs.sort((a, b) => comparePosition(placeOf(b), placeOf(a)))
// The document as the room's own messages are named, so every reader of a message reads it; null for one that is not this account's or has no time.
export function heldMessage(doc: FirestoreDocument, uid: string): { chatId: string; id: string; doc: FirestoreDocument } | null {
  const place = heldPlace(doc); if (!place || doc.fields.kind !== undefined) return null
  const { chatId, id } = place, named = { ...doc, name: `${heldRoomPath(chatId)}/messages/${id}` }
  try { if (stringField(doc.fields, 'senderId', 160) !== uid) return null; placeOf(named); return { chatId, id, doc: named } } catch { return null }
}
function heldPlace(doc: FirestoreDocument): { chatId: string; id: string } | null {
  const path = doc.name.startsWith(`${documents}/`) ? doc.name.slice(documents.length + 1).split('/') : []
  if (path.length !== 4 || path[2] !== 'senderOnly' || !path[1] || !path[3]) return null
  return path[0] === 'chats' ? { chatId: path[1], id: path[3] } : path[0] === 'channelInquiries' ? { chatId: inquiryQueueChatId(path[1]), id: path[3] } : null
}
// This account's own reactions to a message both read: all of them, not only what was added.
export interface HeldReactions { chatId: string; messageId: string; mine: readonly string[]; revision: string; version: string }
export function heldReactions(doc: FirestoreDocument, uid: string): HeldReactions | null {
  const place = heldPlace(doc)
  try {
    if (!place || stringField(doc.fields, 'kind', 32) !== 'reactions' || stringField(doc.fields, 'senderId', 160) !== uid) return null
    const messageId = stringField(doc.fields, 'messageId', 160); if (!messageId) return null
    const mine = Object.entries(mapField(doc.fields, 'reactions')).filter(([, value]) => {
      const users = object(value.arrayValue ?? {}).values
      return Array.isArray(users) && users.some(user => object(user).stringValue === uid)
    }).map(([emoji]) => emoji).sort()
    return { chatId: place.chatId, messageId, mine, revision: stringField(doc.fields, 'clientRevision', 160), version: JSON.stringify(doc.updateTime ?? null) }
  } catch { return null }
}

// #1172: lines of a note this account checked while it was blocked: laid over the message's own for this account alone.
export interface HeldChecks { chatId: string; messageId: string; checks: Readonly<Record<string, boolean>>; version: string }
export function heldChecks(doc: FirestoreDocument, uid: string): HeldChecks | null {
  const place = heldPlace(doc)
  try {
    if (!place || stringField(doc.fields, 'kind', 32) !== 'checks' || !place.id.startsWith(`checks_${uid}_`)) return null
    const messageId = stringField(doc.fields, 'messageId', 160); if (!messageId) return null
    const checks = Object.fromEntries(Object.entries(mapField(doc.fields, 'checks')).flatMap(([line, value]) => typeof value.booleanValue === 'boolean' ? [[line, value.booleanValue]] : []))
    return { chatId: place.chatId, messageId, checks, version: JSON.stringify(doc.updateTime ?? null) }
  } catch { return null }
}

// The requests an edit was taken from: the last, and those before it that the server still knows.
export function requestsOf(fields: Record<string, WireObject>): string[] {
  const values = object(fields.earlier?.arrayValue ?? {}).values
  return [stringField(fields, 'clientRevision', 160), ...(Array.isArray(values) ? values.map(value => object(value).stringValue) : [])].filter((id): id is string => typeof id === 'string' && id !== '')
}
// Its own words for a message both read, given while it was blocked: the message itself is as it was for the other side.
// `revisions`: the requests it was taken from, the last one first.
export interface HeldEdit extends OwnWords { chatId: string; messageId: string; revisions: readonly string[] }
export function heldEdit(doc: FirestoreDocument, uid: string): HeldEdit | null {
  const place = heldPlace(doc)
  try {
    if (!place || stringField(doc.fields, 'kind', 32) !== 'edit' || stringField(doc.fields, 'senderId', 160) !== uid) return null
    const messageId = stringField(doc.fields, 'messageId', 160), text = stringField(doc.fields, 'text', 100000); if (!messageId || !text) return null
    return { chatId: place.chatId, messageId, text, editedAt: object(doc.fields.editedAt ?? {}), revisions: requestsOf(doc.fields), version: JSON.stringify(doc.updateTime ?? null) }
  } catch { return null }
}
export async function readHeldEdit(reader: Pick<FirestoreReader, 'query'>, uid: string, chatId: string, messageId: string, signal: AbortSignal): Promise<HeldEdit | null> {
  try { const doc = (await reader.query(`${documents}/chats/${chatId}`, heldQuery(uid, chatId, `edit_${uid}_${messageId}`), signal))[0], own = doc ? heldEdit(doc, uid) : null; return own?.messageId === messageId ? own : null }
  catch (error) { if (error instanceof ReadFailure && error.code === 'permission') return null; throw error }
}
// The row says the room's newest message in this account's own words, where it has others for it.
export function takeOwnWords(dialog: ReadDialog): void {
  const id = dialog.summary.topMessageId, own = id ? dialog.held?.line?.(id, dialog.summary.preview) ?? null : null
  if (own !== null) dialog.summary.preview = chatListPreviewText(own, 'text')
}

// Its words in the list are those the room document would have for it (the server's lastMessagePreview, then this window's own names): an album is «사진»
// there, an event has its title.
export function heldLine(doc: FirestoreDocument, message: ChatMessage): string {
  return message.system || message.encrypted || message.kind === 'call' ? messageListPreview(message) : chatListPreviewText(messageLine(doc.fields), stringField(doc.fields, 'type', 64) || 'text')
}
// The row's line and time are the newest of the room's held messages when it came after what the room document says, and in a room that has no other
// message or whose last was just deleted. What the document itself says stays beside it (roomTop): a page of the server's messages is judged by that.
// When the line ends, or null.
export function takeHeldLine(dialog: ReadDialog, gone: (messageId: string) => boolean): { ends: number | null } | null {
  const summary = dialog.summary, bare = dialog.unwritten || (summary.preview === '' && summary.topMessageId === undefined)
  for (const doc of dialog.held?.list() ?? []) {
    const message = decodeMessage(doc, dialog); if (!message || gone(message.id)) continue
    if (!bare && summary.top && comparePosition({ ...summary.top, id: '' }, { ...message.position, id: '' }) >= 0) return null
    dialog.roomTop = { top: summary.top, ...(summary.topMessageId ? { topMessageId: summary.topMessageId } : {}) }
    summary.preview = heldLine(doc, message); summary.top = { ...message.position, id: summary.top?.id ?? summary.id }; summary.topMessageId = message.id; summary.topFromMe = true
    const sender = rowSender(message); if (sender) summary.topSenderId = sender; else delete summary.topSenderId
    return { ends: expiry(doc) }
  }
  return null
}

// #477 (contracts/group-invite-link.md §10-7 2), #571: in a room that shows this account nothing from before its line, a list of names is refused whole when one of
// them is from before it. Each is then read once to tell which: those are messages that are not there, and the rest are followed without them.
function watchNamed(reader: Pick<FirestoreReader, 'watch' | 'getDocument'>, dialog: Pick<ReadDialog, 'summary' | 'subscribed'>, names: readonly string[], signal: AbortSignal, events: WatchEvents, maximum: number, bytes?: number): () => void {
  if (!mayHaveLine(dialog)) return reader.watch({ documents: { documents: [...names] } }, signal, events, maximum, bytes, undefined, { shared: true })
  const left = new AbortController(), bounded = AbortSignal.any([signal, left.signal])
  const apart = async (refusal?: ReadFailure): Promise<void> => {
    const seen = names.length < 2 ? [] : (await Promise.all(names.map(name => reader.getDocument(name, bounded).then(() => [name], error => { if (beforeMyLine(dialog, error)) return []; throw error })))).flat()
    if (bounded.aborted) return
    if (seen.length === names.length) events.state('error', refusal)
    else if (seen.length) stop = reader.watch({ documents: { documents: seen } }, signal, events, maximum, bytes, undefined, { shared: true })
    else { events.snapshot(new Map()); events.state('ready') }
  }
  let stop = reader.watch({ documents: { documents: [...names] } }, signal, { ...events, state: (state, error) => {
    if (state !== 'error' || !beforeMyLine(dialog, error)) { events.state(state, error); return }
    apart(error).catch(failure => { if (!bounded.aborted) events.state('error', failure instanceof ReadFailure ? failure : error) })
  } }, maximum, bytes, undefined, { shared: true })
  return () => { left.abort(); stop() }
}
// Messages of a room by their ids — a reply's original, a pin, the one a viewer shows — each followed where it is: among the room's own, or kept for this account.
export function watchMessages(reader: Pick<FirestoreReader, 'watch' | 'getDocument'>, dialog: Pick<ReadDialog, 'summary' | 'held' | 'subscribed'>, names: readonly string[], signal: AbortSignal, events: WatchEvents, maximum: number, bytes?: number): () => void {
  const held = dialog.held
  if (!held) return watchNamed(reader, dialog, names, signal, events, maximum, bytes)
  const mine = (rows: Map<string, FirestoreDocument>): FirestoreDocument[] => names.flatMap(name => (rows.has(name) ? null : held.get(name.slice(name.lastIndexOf('/') + 1))) ?? [])
  const words = (): string => names.map(name => held.edit?.(name.slice(name.lastIndexOf('/') + 1))?.version ?? '').join()
  let last: Map<string, FirestoreDocument> | null = null, shown: FirestoreDocument[] = [], said = ''
  const say = (rows: Map<string, FirestoreDocument>, time?: Parameters<WatchEvents['snapshot']>[1]): void => {
    last = rows; shown = mine(rows); said = words(); events.snapshot(shown.length ? new Map([...rows, ...shown.map(doc => [doc.name, doc] as const)]) : rows, time)
  }
  const stop = watchNamed(reader, dialog, names, signal, { ...events, snapshot: say }, maximum, bytes)
  const off = held.changed(() => { if (!last || signal.aborted) return; const next = mine(last); if (next.length !== shown.length || next.some((doc, index) => doc !== shown[index]) || words() !== said) say(last) })
  signal.addEventListener('abort', off, { once: true })
  return () => { off(); signal.removeEventListener('abort', off); stop() }
}
// One message read once, the same way.
export async function readMessage(reader: Pick<FirestoreReader, 'getDocument'>, dialog: Pick<ReadDialog, 'summary' | 'held' | 'subscribed'>, messageId: string, signal: AbortSignal): Promise<FirestoreDocument | null> {
  return dialog.held?.get(messageId) ?? await unlessBeforeMyLine(dialog, reader.getDocument(`${documents}/chats/${dialog.summary.id}/messages/${messageId}`, signal), null) ?? dialog.held?.get(messageId) ?? null
}

const none: ReadonlyMap<string, FirestoreDocument> = new Map()
export class HeldMessages {
  private reader: FirestoreReader | null = null
  private stop: (() => void) | null = null
  private rooms = new Map<string, Map<string, FirestoreDocument>>()
  private mine = new Map<string, HeldReactions>()
  private words = new Map<string, HeldEdit>()
  private checked = new Map<string, HeldChecks>()
  // The list's own line those were last drawn over while the listen was current.
  private readonly under = new Map<string, string>()
  private readonly listeners = new Map<string, Set<() => void>>()
  // Answered: the listen is current. Heard: it was, once in this run. None: a server without the rule refused it.
  private answered = false
  private heard = false
  private none = false
  private fails = 0
  private restUntil = 0
  private again: ReturnType<typeof setTimeout> | undefined
  private readonly leaving = new Map<string, ReturnType<typeof setTimeout>>()
  // The listen said something, or ended.
  settled: () => void = () => {}
  private closed = false
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: () => void,
    private readonly changed: (chatIds: string[]) => void, private readonly now = Date.now, private readonly make = (): Pick<FirestoreReader, 'watch' | 'close'> => new FirestoreReader(auth)) {}

  // Whether what is not here is known not to be held: the listen is current, or the server has none of this yet.
  get known(): boolean { return this.answered || this.none }
  // Whether there was any answer in this run. A list shown from nothing waits a moment for it (first-list.ts).
  get told(): boolean { return this.heard || this.none || this.fails > 0 }
  resume(): void {
    if (this.closed || this.stop || this.auth.signal.aborted || this.now() < this.restUntil) return
    try { this.allowed() } catch { return }
    clearTimeout(this.again)
    this.reader ??= this.make() as FirestoreReader
    this.stop = this.reader.watch(heldTarget(this.uid), this.auth.signal, {
      snapshot: rows => {
        if (!this.stop) return
        this.answered = this.heard = true; this.none = false; this.fails = 0
        this.receive(rows.values()); this.settled()
      },
      reconnecting: () => { this.answered = false },
      state: (state, error) => {
        if (state !== 'ready') this.answered = false
        if (state === 'error') { this.end(); this.failed(error?.code) }
      }
    }, heldLimit)
  }
  // The listen ended for good. Refused before it ever answered: this server has none of this yet, and is asked again no sooner than the rest and the list's
  // next change. Anything else — a refusal after it worked too — takes nothing off the screen, and is asked again by itself, a little later each time.
  private failed(code: string | undefined): void {
    if (this.closed || this.auth.signal.aborted) return
    if (code === 'permission' && !this.heard) { this.none = true; this.restUntil = this.now() + refusedRest }
    else {
      const rest = Math.min(refusedRest, (code === 'index' || code === 'data' ? failedRest : againRest) * 2 ** this.fails)
      this.none = false; this.fails++; this.restUntil = this.now() + rest
      clearTimeout(this.again); this.again = setTimeout(() => this.resume(), rest)
    }
    this.settled()
  }
  private end(): void { this.stop?.(); this.stop = null; this.reader?.close(); this.reader = null; this.answered = false }
  // The connection is gone or this account rests: what was held stays, as the chats do, and is drawn again with them. A lock ends nothing (review 12-24): the
  // chats go on being told under one, and a scheduled message kept here is announced at its time as any other is.
  pause(): void { this.end() }
  close(): void {
    this.closed = true; this.end(); this.rooms = new Map(); this.mine = new Map(); this.words = new Map(); this.checked = new Map()
    clearTimeout(this.again); for (const timer of this.leaving.values()) clearTimeout(timer); this.leaving.clear()
  }

  private receive(docs: Iterable<FirestoreDocument>): void {
    const next = new Map<string, Map<string, FirestoreDocument>>(), mine = new Map<string, HeldReactions>(), words = new Map<string, HeldEdit>(), checked = new Map<string, HeldChecks>()
    for (const doc of docs) {
      const lines = heldChecks(doc, this.uid); if (lines) { checked.set(`${lines.chatId}/${lines.messageId}`, lines); continue }
      const own = heldReactions(doc, this.uid); if (own) { mine.set(`${own.chatId}/${own.messageId}`, own); continue }
      const edit = heldEdit(doc, this.uid); if (edit) { words.set(`${edit.chatId}/${edit.messageId}`, edit); continue }
      const held = heldMessage(doc, this.uid); if (!held) continue
      // One that has not moved stays the same object: what is drawn from it is not made again.
      const before = this.rooms.get(held.chatId)?.get(held.id), same = before && JSON.stringify(before) === JSON.stringify(held.doc)
      const room = next.get(held.chatId) ?? new Map<string, FirestoreDocument>(); room.set(held.id, same ? before : held.doc); next.set(held.chatId, room)
    }
    for (const [chatId, room] of this.rooms) for (const [id, doc] of room) {
      const key = `${chatId}/${id}`, waits = this.leaving.get(key)
      if (next.get(chatId)?.has(id)) { if (waits) { clearTimeout(waits); this.leaving.delete(key) } continue }
      if (!id.startsWith(noticeMark)) continue
      if (!waits) this.leaving.set(key, setTimeout(() => this.left(chatId, id), noticeStay))
      next.set(chatId, (next.get(chatId) ?? new Map<string, FirestoreDocument>()).set(id, doc))
    }
    const moved = new Set([...new Set([...this.rooms.keys(), ...next.keys()])].filter(chatId => {
      const a = this.rooms.get(chatId) ?? none, b = next.get(chatId) ?? none
      return a.size !== b.size || [...b].some(([id, doc]) => a.get(id) !== doc)
    }))
    for (const [key, own] of [...this.mine, ...mine]) if (this.mine.get(key)?.version !== mine.get(key)?.version) moved.add(own.chatId)
    for (const [key, own] of [...this.words, ...words]) if (this.words.get(key)?.version !== words.get(key)?.version) moved.add(own.chatId)
    for (const [key, own] of [...this.checked, ...checked]) if (this.checked.get(key)?.version !== checked.get(key)?.version) moved.add(own.chatId)
    this.rooms = next; this.mine = mine; this.words = words; this.checked = checked
    for (const key of [...this.under.keys()]) if (!words.has(key)) this.under.delete(key)
    this.tell(moved)
  }
  // Read by itself while the listen had not said it: drawn at once as if it had, until it says all of them again.
  private learn(chatId: string, messageId: string, own: HeldEdit | null): void {
    const key = `${chatId}/${messageId}`; if (this.closed || this.words.get(key)?.version === own?.version) return
    this.words = new Map(this.words)
    if (own) this.words.set(key, own); else { this.words.delete(key); this.under.delete(key) }
    this.tell(new Set([chatId]))
  }
  // While the listen is not current these words may be gone from the server: the line moved since then is the message's own, given newer words by another device.
  private line(key: string, written: string): string | null {
    const own = this.words.get(key); if (!own) return null
    if (this.known) this.under.set(key, written)
    return (this.under.get(key) ?? written) === written ? own.text : null
  }
  private left(chatId: string, id: string): void {
    this.leaving.delete(`${chatId}/${id}`)
    const room = new Map(this.rooms.get(chatId)); if (!room.delete(id)) return
    if (room.size) this.rooms.set(chatId, room); else this.rooms.delete(chatId)
    this.tell(new Set([chatId]))
  }
  private tell(moved: ReadonlySet<string>): void {
    if (!moved.size || this.closed) return
    this.changed([...moved])
    for (const chatId of moved) for (const listener of [...(this.listeners.get(chatId) ?? [])]) listener()
  }
  *all(): Iterable<{ chatId: string; id: string }> { for (const [chatId, room] of this.rooms) for (const id of room.keys()) yield { chatId, id } }
  // #626: the inquiry rooms with something kept in them.
  inquiries(): string[] { return [...this.rooms.keys()].map(inquiryOfQueueChatId).filter(Boolean) }
  // A room's part of it, for what is open of that room.
  room(chatId: string): HeldRoom {
    return { list: () => this.of(chatId), get: messageId => this.get(chatId, messageId), reactions: messageId => this.reactions(chatId, messageId), checks: messageId => this.checked.get(`${chatId}/${messageId}`) ?? null,
      edit: messageId => this.words.get(`${chatId}/${messageId}`) ?? null, line: (messageId, written) => this.line(`${chatId}/${messageId}`, written), known: () => this.known,
      learn: (messageId, own) => this.learn(chatId, messageId, own as HeldEdit | null),
      changed: listener => {
        const set = this.listeners.get(chatId) ?? new Set<() => void>(); this.listeners.set(chatId, set); set.add(listener)
        return () => { set.delete(listener); if (!set.size && this.listeners.get(chatId) === set) this.listeners.delete(chatId) }
      } }
  }
  has(chatId: string, messageId: string): boolean { return this.rooms.get(chatId)?.has(messageId) ?? false }
  reactions(chatId: string, messageId: string): HeldReactions | null { return this.mine.get(`${chatId}/${messageId}`) ?? null }
  get(chatId: string, messageId: string): FirestoreDocument | null { return this.rooms.get(chatId)?.get(messageId) ?? null }
  // The room's, newest first, without those whose own time to go has come.
  of(chatId: string): FirestoreDocument[] {
    const now = serverNow()
    return newestFirst([...(this.rooms.get(chatId) ?? none).values()].filter(doc => { const ends = expiry(doc); return ends === null || ends > now }))
  }
  // The newest of a room at or before what the person saw, for clearing it that far: the room's own messages are not all of it. Read when the listen has not
  // said yet (a clear pressed without a line goes with the next connection); a server that has none of this yet refuses the read, and there is none.
  async newest(reader: Pick<FirestoreReader, 'query'>, chatId: string, seen: Pick<MessagePosition, 'seconds' | 'nanoseconds'>, signal: AbortSignal): Promise<MessagePosition | null> {
    let docs: FirestoreDocument[]
    if (this.known) docs = this.of(chatId)
    else try { docs = newestFirst(await readRoom(reader, this.uid, chatId, signal)) }
    catch (error) { if (this.heard || !(error instanceof ReadFailure && error.code === 'permission')) throw error; return null }
    return docs.map(placeOf).find(at => comparePosition({ ...at, id: '' }, { ...seen, id: '' }) <= 0) ?? null
  }
}
