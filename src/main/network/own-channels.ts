import type { ClientUnaryCall, Metadata, ServiceError } from '@grpc/grpc-js'
import { documents, ReadFailure, stringField, type FirestoreDocument, type WireObject } from './firestore-values'
import type { WatchEvents, WatchReadTime } from './firestore-rpc'

// #564 (contracts/564-596-channel-identity.md, reports/server/2026-12-24-564-step2-app-notes.md): a channel that does not name who runs it has its own id
// wherever the owner's account stood — ownerId of its document, createdBy and the people of its discussion, channelOwnerId of its inquiries, the author of
// its posts and of the owner's words. users/{me}/ownedChannels alone says it is mine. Everything Firestore gives or takes passes the reader
// (firestore-rpc.ts), so there the channel's id is read as this account and written back as the channel's: the rest of the app knows the owner by one number,
// as before (Android 1.0.48 OwnChannels.kt has the same door). Nothing changes for anybody else, nor in a channel that names its owner. tdesktop needs none of
// this: its server says who made a channel beside the channel (channel#… creator:flags.0?true).
type Wire = Record<string, any>
// Where a document stands: its channel, and the document that says whose place it is — the channel's own, its discussion room's or an inquiry's.
interface Place { channelId: string; key: string }
export interface ChannelCard { name: string; photoURL: string }
interface Commit { commit(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall
  getDocument(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall }

const discussion = 'channel_discuss_', permissionDenied = 7
// What means the channel itself, not who runs it — its id in a room, a card, a forward or a link, the owner of its story — and what people write.
const written = new Set(['id', 'originalOwnerId', 'text', 'caption', 'name', 'description', 'displayName', 'lastMessage', 'question', 'title'])
const meansChannel = (key: string): boolean => written.has(key) || /channelid$|story/i.test(key)
const unique = (values: unknown[], same: (value: any) => unknown, to: string): unknown[] => {
  let seen = false
  return values.filter(value => { if (same(value) !== to) return true; if (seen) return false; seen = true; return true })
}
// One id in the place of another through a value as Firestore sends it; what has none is given back as it is.
export function swapWire(value: any, key: string, from: string, to: string): any {
  if (!value || typeof value !== 'object') return value
  if (typeof value.stringValue === 'string') return value.stringValue === from && !meansChannel(key) ? { ...value, stringValue: to } : value
  if (Array.isArray(value.arrayValue?.values)) {
    const old = value.arrayValue.values as unknown[], next = old.map(item => swapWire(item, key, from, to))
    return next.every((item, index) => item === old[index]) ? value : { ...value, arrayValue: { ...value.arrayValue, values: unique(next, item => item?.stringValue, to) } }
  }
  if (value.mapValue?.fields) {
    const next = swapFields(value.mapValue.fields, from, to)
    return next === value.mapValue.fields ? value : { ...value, mapValue: { ...value.mapValue, fields: next } }
  }
  return value
}
// While a channel is being moved a map may have both: the newer of them is `from`'s.
export function swapFields(fields: Wire, from: string, to: string): Wire {
  let changed = false
  const both = from in fields, next: Wire = {}
  for (const [name, inner] of Object.entries(fields)) {
    if (both && name === to) { changed = true; continue }
    const value = swapWire(inner, name, from, to), as = name === from ? to : name
    if (value !== inner || as !== name) changed = true
    next[as] = value
  }
  return changed ? next : fields
}
// The same through what the socket sends.
export function swapPlain(value: any, key: string, from: string, to: string): any {
  if (typeof value === 'string') return value === from && !meansChannel(key) ? to : value
  if (Array.isArray(value)) return unique(value.map(item => swapPlain(item, key, from, to)), item => item, to)
  if (!value || typeof value !== 'object' || ArrayBuffer.isView(value)) return value
  const both = from in value
  return Object.fromEntries(Object.entries(value).flatMap(([name, inner]) => both && name === to ? [] : [[name === from ? to : name, swapPlain(inner, name, from, to)]]))
}
const quoted = (id: string): string => /^[A-Za-z_][A-Za-z0-9_]*$/.test(id) ? id : `\`${id}\``
function swapPath(path: string, from: string, to: string): string {
  return path.split(/\.(?=(?:[^`]*`[^`]*`)*[^`]*$)/).map(part => part === from || part === `\`${from}\`` ? quoted(to) : part).join('.')
}
const later = (a: WireObject | undefined, b: WireObject | undefined): boolean => {
  if (!a || !b) return true
  const left = [BigInt(String(a.seconds ?? 0)), BigInt(String(a.nanos ?? 0))], right = [BigInt(String(b.seconds ?? 0)), BigInt(String(b.nanos ?? 0))]
  return left[0]! > right[0]! || (left[0] === right[0] && left[1]! >= right[1]!)
}

export class OwnChannels {
  // Each of this account's channels and its discussion room, as the server lists them. Null: not told yet in this run.
  private owned: Map<string, string> | null = null
  // What each place said last: whether it has the channel's id for its owner.
  private readonly places = new Map<string, { moved: boolean; at?: WireObject }>()
  private readonly cards = new Map<string, ChannelCard>()
  private readonly heard = new Set<(mine: boolean) => void>()
  // #1178: posts of moved channels that are not mine, and whether I wrote them — told by the document beside each (posts/{p}/writer/author, for the channel's admins).
  private readonly writers = new Map<string, boolean>()
  // Channels whose posts' writers are not told to me: I am no admin there.
  private readonly untold = new Set<string>()
  constructor(readonly uid: string) {}

  get known(): boolean { return this.owned !== null }
  get rooms(): ReadonlyMap<string, string> { return this.owned ?? new Map() }
  owns(channelId: string): boolean { return this.owned?.has(channelId) === true }
  // `mine`: the channels themselves changed, so what was read before is read again; otherwise a place of one did.
  subscribe(hear: (mine: boolean) => void): () => void { this.heard.add(hear); return () => { this.heard.delete(hear) } }
  private tell(mine: boolean): void { queueMicrotask(() => { for (const hear of [...this.heard]) hear(mine) }) }

  // The server's whole list. A server without the place refuses it: nothing is this account's in this way, as before.
  listed(rows: Iterable<FirestoreDocument>): void {
    const next = new Map([...rows].map(doc => { const id = doc.name.slice(doc.name.lastIndexOf('/') + 1); return [id, stringField(doc.fields, 'discussionChatId', 160) || discussion + id] as const }))
    const same = this.owned && this.owned.size === next.size && [...next].every(([id, room]) => this.owned!.get(id) === room)
    this.owned = next
    if (!same) this.tell(true)
  }
  refused(): void { if (!this.owned) { this.owned = new Map(); this.tell(true) } }
  // A channel just made here: its owner needs no answer of the list to be its owner.
  made(channelId: string, room: string, moved: boolean): void {
    this.owned = new Map([...this.rooms, [channelId, room || discussion + channelId]])
    for (const key of [`channels/${channelId}`, `chats/${room || discussion + channelId}`]) if (!this.places.has(key)) this.places.set(key, { moved })
    this.tell(true)
  }
  // Waits for the list where a document needs it: a moved channel looks like somebody else's until then.
  async ready(signal: AbortSignal, wait = 8000): Promise<void> {
    if (this.known) return
    await new Promise<void>((resolve, reject) => {
      const end = (error?: ReadFailure): void => { clearTimeout(timer); stop(); signal.removeEventListener('abort', cancel); if (error) reject(error); else resolve() }
      const cancel = (): void => end(new ReadFailure('cancelled')), timer = setTimeout(() => end(new ReadFailure('network')), wait), stop = this.subscribe(() => { if (this.known) end() })
      signal.addEventListener('abort', cancel, { once: true }); if (signal.aborted) cancel()
    })
  }

  private place(name: string): Place | null {
    if (!name.startsWith(`${documents}/`)) return null
    const [collection, id = ''] = name.slice(documents.length + 1).split('/', 2)
    if (!id) return null
    if (collection === 'channels') return { channelId: id, key: `channels/${id}` }
    if (collection === 'chats') {
      const channelId = id.startsWith(discussion) ? id.slice(discussion.length) : [...this.rooms].find(([, room]) => room === id)?.[0]
      return channelId ? { channelId, key: `chats/${id}` } : null
    }
    // {channelId}_{subscriber} (firestore.rules ownsInquiry…).
    const cut = collection === 'channelInquiries' ? id.lastIndexOf('_') : 0
    return cut > 0 ? { channelId: id.slice(0, cut), key: `channelInquiries/${id}` } : null
  }
  // An invitation stands outside its channel and says itself whose it is (firestore.rules channelInvites): whoever holds the link reads who made it.
  private inviteTo(write: Wire): Place | null {
    const channelId = String(write.update?.name ?? '').startsWith(`${documents}/channelInvites/`) ? write.update.fields?.channelId?.stringValue : null
    return typeof channelId === 'string' && channelId ? { channelId, key: `channels/${channelId}` } : null
  }
  private movedAt(place: Place): boolean { return (this.places.get(place.key) ?? this.places.get(`channels/${place.channelId}`))?.moved === true }
  // Its room moves before its inquiries, and its own document last (the server's order).
  moving(channelId: string): boolean { return this.places.get(`channels/${channelId}`)?.moved === true || this.places.get(`chats/${this.rooms.get(channelId) ?? discussion + channelId}`)?.moved === true }

  // Whose place a document has just said it is.
  learn(doc: FirestoreDocument): boolean {
    const place = this.place(doc.name)
    if (!place || doc.name !== `${documents}/${place.key}`) return false
    const owner = (doc.fields[place.key.startsWith('channels/') ? 'ownerId' : place.key.startsWith('chats/') ? 'createdBy' : 'channelOwnerId'] as Wire | undefined)?.stringValue
    if (typeof owner !== 'string' || !owner) return false
    const before = this.places.get(place.key), moved = owner === place.channelId
    if (before && !later(doc.updateTime, before.at)) return moved
    this.places.set(place.key, { moved, at: doc.updateTime })
    if (place.key.startsWith('channels/')) {
      const text = (key: string): string => { const value = (doc.fields[key] as Wire | undefined)?.stringValue; return typeof value === 'string' ? value : '' }
      this.cards.set(place.channelId, { name: text('name'), photoURL: text('photoURL') })
    }
    if (before?.moved !== moved && (moved || before) && this.owns(place.channelId)) this.tell(false)
    return moved
  }
  // Not told yet whether this moved channel is mine.
  unsure(doc: FirestoreDocument): boolean {
    if (this.known) return false
    const place = this.place(doc.name)
    return Boolean(place && this.movedAt(place))
  }
  // A document of my channel with its owner's place read as me. A story keeps what it says: it names both (firestore.rules stories).
  asMe(doc: FirestoreDocument): FirestoreDocument {
    if (this.writers.get(doc.name) === true && this.byChannel(doc)) return { ...doc, fields: { ...doc.fields, authorId: { stringValue: this.uid } } }
    const place = this.owned?.size ? this.place(doc.name) : null
    if (!place || !this.owns(place.channelId) || /^channels\/[^/]+\/(?:stories|storyStats)\//.test(doc.name.slice(documents.length + 1))) return doc
    const fields = swapFields(doc.fields, place.channelId, this.uid)
    return fields === doc.fields ? doc : { ...doc, fields: fields as FirestoreDocument['fields'] }
  }
  // A post that names its channel for its writer. Of a channel of mine it is read as mine before this.
  byChannel(doc: FirestoreDocument): boolean {
    const inside = /^channels\/([^/]+)\/posts\/[^/]+$/.exec(doc.name.slice(documents.length + 1))
    return inside !== null && (doc.fields.authorId as Wire | undefined)?.stringValue === inside[1]
  }
  private wrote(name: string, mine: boolean): void {
    if (this.writers.get(name) === mine) return
    this.writers.delete(name); this.writers.set(name, mine)
    if (this.writers.size > 500) this.writers.delete(this.writers.keys().next().value!)
    if (mine) this.tell(true)
  }
  // Asked once, of the server; a line that is away says nothing (thrown). `admin`: I am one there, whatever was said before.
  async writes(name: string, admin: boolean, read: (path: string) => Promise<FirestoreDocument | null>): Promise<boolean> {
    const known = this.writers.get(name), channelId = this.place(name)?.channelId
    if (known !== undefined) return known
    if (!channelId || this.owns(channelId) || (!admin && this.untold.has(channelId))) return false
    try {
      const mine = stringField((await read(`${name}/writer/author`))?.fields ?? {}, 'uid', 160) === this.uid
      this.untold.delete(channelId); this.wrote(name, mine); return mine
    } catch (error) {
      if (!(error instanceof ReadFailure) || error.reason !== 'PERMISSION_DENIED') throw error
      this.untold.add(channelId); return false
    }
  }
  take(doc: FirestoreDocument): FirestoreDocument { this.learn(doc); return this.asMe(doc) }
  // The same of what the socket says of a room. Null: it cannot be told yet whose words these are.
  event(body: unknown): unknown {
    if (!body || typeof body !== 'object') return body
    const said = body as Wire, room = typeof said.inquiryId === 'string' && said.inquiryId ? `channelInquiries/${said.inquiryId}` : typeof said.chatId === 'string' ? `chats/${said.chatId}` : ''
    const place = room ? this.place(`${documents}/${room}`) : null
    if (!place) return body
    if (!this.known) return said.senderId === place.channelId ? null : body
    return this.owns(place.channelId) ? swapPlain(body, '', place.channelId, this.uid) : body
  }

  // What a command answered of a room of mine (its people are the channel's ids, too).
  said(room: string, answer: Record<string, unknown>): Record<string, unknown> { const place = this.place(`${documents}/${room}`); return place && this.owns(place.channelId) ? swapPlain(answer, '', place.channelId, this.uid) : answer }
  // Where what is kept under my number stands: under the channel's in a moved one.
  path(path: string): string {
    const cut = path.lastIndexOf('/')
    if (path.slice(cut + 1) !== this.uid || !/\/(?:pollVotes|readTimes|watchers)$/.test(path.slice(0, cut))) return path
    return `${path.slice(0, cut + 1)}${this.writer(this.place(path))}`
  }

  // Whose id I write for myself in a place of the channel.
  private writer(place: Place | null): string { return place && this.owns(place.channelId) && this.movedAt(place) ? place.channelId : this.uid }
  inChannel(channelId: string): string { return this.writer({ channelId, key: `channels/${channelId}` }) }
  inRoom(room: string): string { return this.writer(this.place(`${documents}/${room}`)) }
  card(channelId: string): ChannelCard | null { return this.cards.get(channelId) ?? null }
  // A file of mine: in the channel's rooms the server is told also that the channel is meant (storage.rules).
  file(room: string): { ownerUid: string; asChannel?: string } { const me = this.inRoom(room); return me === this.uid ? { ownerUid: me } : { ownerUid: me, asChannel: me } }
  // Who a «deleted for everyone» mark names in a room: deleting somebody else's words is the channel's, or the mark would name its admins.
  revoker(chatId: string, sender: string): string {
    const place = this.place(`${documents}/chats/${chatId}`)
    return place && this.movedAt(place) && sender !== this.uid ? place.channelId : this.writer(place)
  }

  // What this account writes, as the places take it: my number is the channel's id in what is the channel's and mine, a post in a moved channel names the channel
  // with who wrote it beside it in the same commit, and its document takes neither a copy of my profile nor a list of admins. `extra`: how many writes were added.
  outgoing(writes: readonly Wire[]): { writes: Wire[]; extra: number } {
    const added: Wire[] = []
    const next = writes.map(write => {
      const invite = this.inviteTo(write)
      if (invite) return this.writer(invite) === this.uid ? write : { ...write, update: { ...write.update, fields: swapFields(write.update.fields, this.uid, invite.channelId) } }
      const name: string = write.update?.name ?? write.delete ?? '', place = this.place(name)
      if (!place || !this.movedAt(place)) return write
      const inside = name.slice(documents.length + 1 + place.key.length + 1).split('/')
      if (place.key.startsWith('channels/') && ['stories', 'storyStats'].includes(inside[0]!)) return write
      const mine = this.owns(place.channelId), post = place.key.startsWith('channels/') && inside.length === 2 && inside[0] === 'posts'
      let out: Wire = write
      if (mine) {
        const to = place.channelId, at = inside[0] === 'watchers' && inside[1] === this.uid ? `${name.slice(0, -this.uid.length)}${to}` : name
        out = { ...write }
        if (write.delete) out.delete = at
        if (write.update) out.update = { ...write.update, name: at, fields: swapFields(write.update.fields ?? {}, this.uid, to) }
        if (write.updateMask) out.updateMask = { ...write.updateMask, fieldPaths: (write.updateMask.fieldPaths as string[]).map(path => swapPath(path, this.uid, to)) }
        if (write.updateTransforms) out.updateTransforms = (write.updateTransforms as Wire[]).map(item => ({ ...item, fieldPath: swapPath(item.fieldPath, this.uid, to),
          ...Object.fromEntries(['appendMissingElements', 'removeAllFromArray'].filter(key => item[key]).map(key => [key, swapWire({ arrayValue: item[key] }, item.fieldPath, this.uid, to).arrayValue])) }))
        if (out.update && !inside[0] && place.key.startsWith('channels/')) {
          const { adminIds: _adminIds, ownerInfo: _ownerInfo, ...fields } = out.update.fields
          out.update = { ...out.update, fields }
          if (out.updateMask) out.updateMask = { ...out.updateMask, fieldPaths: out.updateMask.fieldPaths.filter((path: string) => !/^(?:adminIds|ownerInfo)(?:\.|$)/.test(path)) }
        }
      }
      if (post && write.update && write.currentDocument?.exists === false) {
        out = { ...out, update: { ...out.update, fields: { ...out.update.fields, authorId: { stringValue: place.channelId } } } }
        added.push({ update: { name: `${name}/writer/author`, fields: { uid: { stringValue: this.uid } } }, currentDocument: { exists: false } })
      }
      return out
    })
    return { writes: added.length ? [...next, ...added] : next, extra: added.length }
  }
  // A refused write may be the first to meet a channel moved a moment ago: the document that would say so.
  private doubt(writes: readonly Wire[]): string | null {
    for (const write of writes) {
      const name: string = write.update?.name ?? write.delete ?? '', place = this.inviteTo(write) ?? this.place(name)
      if (!place || this.movedAt(place)) continue
      const post = write.currentDocument?.exists === false && /^channels\/[^/]+\/posts\/[^/]+$/.test(name.slice(documents.length + 1))
      if (this.owns(place.channelId) || post) return `${documents}/${place.key}`
    }
    return null
  }
  // The line writes go on. One with nothing of this kind is the line itself.
  line<T extends Commit>(client: T, read: (raw: WireObject) => FirestoreDocument): T {
    const own = this, through = Object.create(client) as T
    through.commit = (request, metadata, options, callback) => {
      const writes = (request.writes ?? []) as Wire[]
      let call: ClientUnaryCall, stopped = false
      const send = (last: boolean): void => {
        const out = own.outgoing(writes)
        call = client.commit({ ...request, writes: out.writes }, metadata, options, (error, response) => {
          const name = error?.code === permissionDenied && !last && !stopped ? own.doubt(writes) : null
          if (!error) for (const write of out.writes.slice(writes.length)) own.wrote(String(write.update.name).slice(0, -'/writer/author'.length), true)
          if (!name) { callback(error, error || !out.extra || !Array.isArray(response?.writeResults) ? response : { ...response, writeResults: response.writeResults.slice(0, writes.length) }); return }
          call = client.getDocument({ name }, metadata, options, (failed, found) => {
            let moved = false
            try { moved = !failed && own.learn(read(found)) } catch { /* It says nothing: the refusal stands. */ }
            if (moved && !stopped) send(true); else callback(error, response)
          })
        })
      }
      send(false)
      return { cancel: () => { stopped = true; call.cancel() } } as ClientUnaryCall
    }
    return through
  }
}

// Whose file it is, as the storage's rules look at it.
export function fileOwner(auth: { uid?: string }, uid: string, room: string): { ownerUid: string; asChannel?: string } { return typeof auth.uid === 'string' && auth.uid ? ownChannels(auth.uid).file(room) : { ownerUid: uid } }

const accounts = new Map<string, OwnChannels>()
export function ownChannels(uid: string): OwnChannels {
  let own = accounts.get(uid)
  if (!own) { own = new OwnChannels(uid); accounts.set(uid, own) }
  return own
}

// The lists asked for by the owner's account — the chats I am in, the channels I own, the inquiries to them — have none of a channel that does not name me.
// What is mine and not among their rows is asked for beside them and given as if it had been.
export type OwnList = 'chats' | 'channels' | 'channelInquiries'
export function ownList(target: Wire, uid: string): OwnList | null {
  const query = target.query?.structuredQuery ?? target.structuredQuery, filter = query?.where?.fieldFilter, from = query?.from?.[0]?.collectionId
  if (filter?.value?.stringValue !== uid || (target.query?.parent ?? target.parent) !== documents) return null
  const field = filter.field?.fieldPath
  return from === 'chats' && field === 'participantUids' ? 'chats' : from === 'channels' && field === 'ownerId' ? 'channels' : from === 'channelInquiries' && field === 'channelOwnerId' ? 'channelInquiries' : null
}
export function ownNames(list: 'chats' | 'channels', own: OwnChannels, has: (name: string) => boolean): string[] {
  return [...own.rooms].map(([id, room]) => `${documents}/${list}/${list === 'chats' ? room : id}`).filter(name => !has(name))
}
// Mine as the list means it: a room I am in, a channel I own.
export const inOwnList = (list: OwnList, doc: FirestoreDocument, uid: string): boolean => list === 'channels' ? (doc.fields.ownerId as Wire | undefined)?.stringValue === uid
  : list === 'chats' ? ((doc.fields.participantUids as Wire | undefined)?.arrayValue?.values ?? []).some((value: Wire) => value.stringValue === uid) : true

// How long a first answer waits for what belongs beside it, and when what was refused is asked for again.
const besideMs = 1500, againMs = 60000
export function watchOwnList(list: OwnList, own: OwnChannels, target: Wire, events: WatchEvents, listen: (target: Wire, events: WatchEvents) => () => void): () => void {
  let base: Map<string, FirestoreDocument> | null = null, readTime: WatchReadTime | undefined, live = false, ready = false, over = false, late = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const beside = new Map<string, { rows: Map<string, FirestoreDocument> | null; refusedAt: number; stop: () => void }>()
  const wanted = (): Map<string, Wire> => list === 'channelInquiries'
    ? new Map([...own.rooms.keys()].filter(id => own.moving(id)).map(id => { const query = target.query, asked = query.structuredQuery, where = asked.where.fieldFilter
      return [id, { ...target, query: { ...query, structuredQuery: { ...asked, where: { fieldFilter: { ...where, value: { stringValue: id } } } } } }] }))
    : new Map(ownNames(list, own, name => base!.has(name)).map(name => [name, { documents: { documents: [name] } }]))
  const give = (): void => {
    if (over || !live || !base) return
    if (!late && (!own.known || [...beside.values()].some(item => !item.rows))) { timer ??= setTimeout(() => { timer = undefined; late = true; give() }, besideMs); return }
    clearTimeout(timer); timer = undefined
    const rows = new Map(base)
    for (const { rows: more } of beside.values()) for (const [name, doc] of more ?? []) if (!rows.has(name) && inOwnList(list, doc, own.uid)) rows.set(name, doc)
    events.snapshot(rows, readTime)
    if (ready && !over) { ready = false; events.state('ready') }
  }
  const follow = (): void => {
    if (over || !base || !own.known) return
    const wants = wanted()
    for (const [key, item] of [...beside]) if (!wants.has(key) || (item.refusedAt && Date.now() - item.refusedAt > againMs)) { beside.delete(key); item.stop() }
    for (const [key, wire] of wants) {
      if (beside.has(key)) continue
      const item = { rows: null as Map<string, FirestoreDocument> | null, refusedAt: 0, stop: (): void => {} }
      beside.set(key, item); late = false
      item.stop = listen(wire, {
        snapshot: rows => { if (beside.get(key) !== item) return; item.rows = rows; give() },
        reconnecting: () => {},
        // A room that is gone, or a channel that is somebody else's now, is refused: it is left out.
        state: state => { if (state === 'error' && beside.get(key) === item) { item.rows = new Map(); item.refusedAt = Date.now(); give() } }
      })
    }
  }
  const unhear = own.subscribe(() => { follow(); give() })
  const stopBeside = (): void => { over = true; unhear(); clearTimeout(timer); for (const item of beside.values()) item.stop(); beside.clear() }
  const stopMain = listen(target, {
    ...events,
    snapshot: (rows, at) => { base = rows; readTime = at; live = true; follow(); give() },
    // The line is told of itself, as without the rest: nothing is given until it answers again.
    ...(events.reconnecting ? { reconnecting: (error?: ReadFailure) => { live = false; events.reconnecting!(error) } } : {}),
    state: (state, error) => {
      if (state === 'ready') { if (timer) ready = true; else events.state('ready'); return }
      live = false; ready = false
      if (state === 'error') stopBeside()
      events.state(state, error)
    }
  })
  return () => { stopBeside(); stopMain() }
}
