import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import './no-line'
import { AccountSession } from '../../src/main/accounts/session'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { defaultPreferences, type HistorySnapshot } from '../../src/shared/model'
import { noReadPosition } from '../../src/shared/read-receipts'
import { unreadEntry } from '../../src/shared/unread-entry'

// #989: a whole AccountSession over a Firestore of this process — rooms, their messages, Listen targets with resume tokens,
// queries — so what a room shows in the first moment it opens is run, not read. The waits are the ones measured in the app
// (reports/desktop/2026-12-14-first-open-ms §2 · §5): a fresh target's documents 390 ms and CURRENT 960, a resumed one 370.
export interface Waits { documents: number; current: number; resumed: number; push: number; query: number }
export const measured: Waits = { documents: 390, current: 960, resumed: 370, push: 120, query: 350 }
type Wire = Record<string, any>
const pause = (ms: number): Promise<void> => new Promise(done => setTimeout(done, ms))
const stampOf = (ms: number): { seconds: string; nanos: number } => ({ seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1_000_000 })
const msOf = (doc: FirestoreDocument): number => { const at = doc.fields.createdAt!.timestampValue as { seconds: string; nanos: number }; return Number(at.seconds) * 1000 + at.nanos / 1e6 }
interface Target { id: number; wire: Wire; names: Set<string>; live: boolean }

class FakeListen extends EventEmitter {
  readonly targets = new Map<number, Target>()
  cancelled = false
  constructor(private readonly server: FakeFirestore) { super() }
  write(message: Wire): boolean {
    if (message.removeTarget) { this.targets.delete(message.removeTarget); return true }
    if (message.addTarget) void this.server.added(this, message.addTarget)
    return true
  }
  cancel(): void { this.cancelled = true; this.targets.clear() }
}

export class FakeFirestore {
  readonly rooms = new Map<string, FirestoreDocument>()
  readonly messages = new Map<string, FirestoreDocument[]>()
  // users/{self}/historyClears, by room.
  readonly clears = new Map<string, FirestoreDocument>()
  // Any other document, by its whole name; collections (and names) that are refused.
  readonly docs = new Map<string, FirestoreDocument>()
  readonly denied = new Set<string>()
  // Asked before a commit is answered: a code refuses it.
  judge: (writes: Wire[]) => number = () => 0
  doc(path: string, fields: Wire, at = Date.now()): FirestoreDocument {
    const doc = { name: `${documents}/${path}`, updateTime: stampOf(at), fields } as unknown as FirestoreDocument
    this.docs.set(doc.name, doc); return doc
  }
  private named(name: string): FirestoreDocument | undefined { return this.docs.get(name) ?? this.rooms.get(name.match(/\/chats\/([^/]+)$/)?.[1] ?? '') ?? this.messages.get(name.match(/\/chats\/([^/]+)\/messages\//)?.[1] ?? '')?.find(doc => doc.name === name) }
  // Every page asked for of a room's messages: a fresh or a resumed listen, or a query.
  readonly asked: Array<{ chatId: string; how: 'fresh' | 'resumed' | 'query'; limit: number; at: number }> = []
  readonly commits: Wire[] = []
  documentsSent = 0
  // Nothing is answered while it is away; what was asked meanwhile is lost with its stream.
  away = false
  private readonly streams = new Set<FakeListen>()
  private version = 0
  private changes: Array<{ version: number; name: string }> = []
  constructor(readonly self: string, readonly waits: Waits) {}
  client(): Wire {
    return {
      listen: () => { const stream = new FakeListen(this); this.streams.add(stream); return stream },
      runQuery: (request: Wire) => this.query(request),
      getDocument: (request: Wire, _metadata: unknown, _options: unknown, done: (error: unknown, response?: unknown) => void) => { setTimeout(() => { const doc = this.docs.size ? this.named(request.name) : undefined; if (doc) done(null, doc); else done({ code: 5, details: 'none' }) }, 50); return { cancel() {} } },
      commit: (request: Wire, _metadata: unknown, _options: unknown, done: (error: unknown, response?: unknown) => void) => { this.commits.push(request); const code = this.judge(request.writes ?? [])
        setTimeout(() => code ? done({ code, details: 'refused' }) : done(null, { writeResults: this.docs.size ? (request.writes ?? []).map(() => ({ updateTime: stampOf(Date.now()) })) : [], commitTime: stampOf(Date.now()) }), 50); return { cancel() {} } },
      close: () => {}, getChannel: () => ({ getConnectivityState: () => 2, watchConnectivityState: () => {} })
    }
  }
  room(chatId: string, peer: string, options: { unread?: number; read?: number; kind?: string; fields?: Wire } = {}): void {
    const list = this.messages.get(chatId) ?? [], last = list[0]
    this.rooms.set(chatId, { name: `${documents}/chats/${chatId}`, updateTime: stampOf(Date.now()), fields: {
      type: { stringValue: options.kind ?? 'direct' }, participantUids: { arrayValue: { values: [{ stringValue: this.self }, { stringValue: peer }] } },
      participantInfo: { mapValue: { fields: { [this.self]: { mapValue: { fields: { displayName: { stringValue: 'me' } } } }, [peer]: { mapValue: { fields: { displayName: { stringValue: peer } } } } } } },
      createdBy: { stringValue: peer }, lastMessage: { stringValue: last ? (last.fields.text!.stringValue as string) : '' }, lastMessageType: { stringValue: 'text' },
      ...(last ? { lastMessageId: { stringValue: last.name.split('/').at(-1)! }, lastMessageSenderId: last.fields.senderId!, lastMessageAt: last.fields.createdAt! } : {}),
      unreadCounts: { mapValue: { fields: { [this.self]: { integerValue: String(options.unread ?? 0) } } } },
      ...(options.read ? { lastReadAt: { mapValue: { fields: { [this.self]: { timestampValue: stampOf(options.read) } } } } } : {}), ...options.fields } } as unknown as FirestoreDocument)
  }
  put(chatId: string, id: string, at: number, sender: string, text = id): FirestoreDocument {
    const doc = { name: `${documents}/chats/${chatId}/messages/${id}`, updateTime: stampOf(at), fields: { createdAt: { timestampValue: stampOf(at) }, senderId: { stringValue: sender },
      text: { stringValue: text }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } } } as unknown as FirestoreDocument
    this.messages.set(chatId, [doc, ...(this.messages.get(chatId) ?? [])]); this.changes.push({ version: ++this.version, name: doc.name })
    return doc
  }
  remove(chatId: string, id: string): void {
    const name = `${documents}/chats/${chatId}/messages/${id}`
    this.messages.set(chatId, (this.messages.get(chatId) ?? []).filter(doc => doc.name !== name)); this.changes.push({ version: ++this.version, name })
  }
  // What was put or written goes to every target it changes, as one consistent snapshot.
  publish(): void { for (const stream of this.streams) for (const target of stream.targets.values()) if (target.live) setTimeout(() => this.send(stream, target), this.waits.push) }
  // Messages a list of names is refused for.
  readonly refused = new Set<string>()
  // Every stream ends, as when the line was cut.
  drop(): void { for (const stream of [...this.streams]) { this.streams.delete(stream); if (!stream.cancelled) stream.emit('error', Object.assign(new Error('cut'), { code: 14, details: 'cut' })) } }
  private rowsOf(wire: Wire): FirestoreDocument[] | null {
    if (wire.documents) return (wire.documents.documents as string[]).flatMap(name => this.named(name) ?? [])
    const query = wire.query?.structuredQuery ?? {}, parent: string = wire.query?.parent ?? '', from = query.from?.[0]?.collectionId
    if (from === 'chats' && parent === documents && JSON.stringify(query.where ?? '').includes('participantUids')) return [...this.rooms.values()].filter(doc => JSON.stringify(doc.fields.participantUids).includes(`"${query.where.fieldFilter?.value?.stringValue ?? this.self}"`))
    if (from === 'historyClears') return [...this.clears.values()]
    const chat = parent.match(/\/chats\/([^/]+)$/)?.[1], filter = query.where?.fieldFilter
    if (from !== 'messages' && this.docs.size) return [...this.docs.values()].filter(doc => doc.name.startsWith(`${parent}/${from}/`) && !doc.name.slice(parent.length + from.length + 2).includes('/') &&
      (!filter || (doc.fields[filter.field.fieldPath] as Wire | undefined)?.stringValue === filter.value?.stringValue))
    return from === 'messages' && chat ? this.page(chat, query) : []
  }
  private page(chatId: string, query: Wire): FirestoreDocument[] {
    let rows = [...(this.messages.get(chatId) ?? [])].sort((a, b) => msOf(b) - msOf(a) || (a.name < b.name ? 1 : -1))
    if (query.orderBy?.[0]?.direction === 'ASCENDING') rows.reverse()
    for (const filter of query.where?.compositeFilter?.filters ?? (query.where ? [query.where] : [])) {
      const { field, op, value } = filter.fieldFilter ?? {}
      if (field?.fieldPath !== 'createdAt') continue
      const at = Number(value.timestampValue.seconds) * 1000 + (value.timestampValue.nanos ?? 0) / 1e6
      rows = rows.filter(doc => op === 'GREATER_THAN' ? msOf(doc) > at : op === 'GREATER_THAN_OR_EQUAL' ? msOf(doc) >= at : true)
    }
    if (query.startAt) {
      const index = rows.findIndex(doc => doc.name === query.startAt.values[1].referenceValue)
      if (index >= 0) rows = rows.slice(query.startAt.before ? index : index + 1)
    }
    return rows.slice(0, query.limit?.value ?? undefined)
  }
  async added(stream: FakeListen, wire: Wire): Promise<void> {
    const target: Target = { id: wire.targetId, wire, names: new Set(), live: false }
    stream.targets.set(target.id, target)
    if (wire.documents?.documents.some((name: string) => this.refused.has(name.split('/').at(-1)!) || this.denied.has(name)) || this.denied.has(wire.query?.structuredQuery?.from?.[0]?.collectionId)) {
      await pause(5); stream.targets.delete(target.id); stream.emit('data', { targetChange: { targetChangeType: 'REMOVE', targetIds: [target.id], cause: { code: 7, message: 'denied' } } }); return
    }
    const chat = wire.query?.parent?.match(/\/chats\/([^/]+)$/)?.[1], messages = chat && wire.query.structuredQuery.from[0].collectionId === 'messages', resumed = Boolean(wire.resumeToken)
    if (messages) this.asked.push({ chatId: chat, how: resumed ? 'resumed' : 'fresh', limit: wire.query.structuredQuery.limit?.value ?? 0, at: Date.now() })
    const here = (): boolean => !this.away && !stream.cancelled && stream.targets.get(target.id) === target
    const rows = this.rowsOf(wire)
    if (resumed) {
      await pause(this.waits.resumed)
      if (!here()) return
      const since = Number(String(wire.resumeToken).split('.')[1])
      const changed = new Set(this.changes.filter(change => change.version > since).map(change => change.name))
      const now = this.rowsOf(wire) ?? [], names = new Set(now.map(doc => doc.name))
      for (const doc of now) if (changed.has(doc.name)) this.document(stream, target, doc)
      // The server names what left the page since the token: deleted, or pushed out of its limit.
      for (const name of new Set([...changed, ...(this.messages.get(chat ?? '') ?? []).map(doc => doc.name)])) if (!names.has(name)) stream.emit('data', { documentRemove: { document: name, removedTargetIds: [target.id], readTime: stampOf(Date.now()) } })
      target.names = names
    } else if (!messages) { await pause(5); if (!here()) return; for (const doc of this.rowsOf(wire) ?? []) this.document(stream, target, doc) }
    else {
      await pause(this.waits.documents); if (!here()) return
      for (const doc of rows ?? []) this.document(stream, target, doc)
      await pause(this.waits.current - this.waits.documents); if (!here()) return
    }
    stream.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [target.id] } })
    target.live = true
    this.send(stream, target)
  }
  private document(stream: FakeListen, target: Target, doc: FirestoreDocument): void { this.documentsSent++; target.names.add(doc.name); stream.emit('data', { documentChange: { document: doc, targetIds: [target.id] } }) }
  private send(stream: FakeListen, target: Target): void {
    if (this.away || stream.cancelled || stream.targets.get(target.id) !== target) return
    const rows = this.rowsOf(target.wire)
    if (rows) {
      const names = new Set(rows.map(doc => doc.name))
      for (const name of [...target.names]) if (!names.has(name)) { target.names.delete(name); stream.emit('data', { documentRemove: { document: name, removedTargetIds: [target.id], readTime: stampOf(Date.now()) } }) }
      const chats = ['chats', 'historyClears'].includes(target.wire.query?.structuredQuery?.from?.[0]?.collectionId)
      for (const doc of rows) if (chats || this.docs.has(doc.name) || this.rooms.has(doc.name.split('/').at(-1)!) || !target.names.has(doc.name)) this.document(stream, target, doc)
    }
    stream.emit('data', { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: [], readTime: stampOf(Date.now()), resumeToken: Buffer.from(`t.${this.version}`) } })
  }
  private query(request: Wire): EventEmitter & { cancel(): void } {
    const stream = Object.assign(new EventEmitter(), { cancel() {} })
    const chat = request.parent?.match(/\/chats\/([^/]+)$/)?.[1], messages = chat && request.structuredQuery.from?.[0]?.collectionId === 'messages'
    const rows = messages ? this.page(chat, request.structuredQuery) : []
    if (messages) this.asked.push({ chatId: chat, how: 'query', limit: request.structuredQuery.limit?.value ?? 0, at: Date.now() })
    // The first document ≈350 ms, 81 of them ≈800.
    setTimeout(() => {
      if (this.away) return
      for (const document of rows) { this.documentsSent++; stream.emit('data', { document, readTime: stampOf(Date.now()) }) }
      stream.emit('end')
    }, messages ? this.waits.query + rows.length * 5.5 * (this.waits.query / 350) : 5)
    return stream
  }
}

export function fake(name: string, overrides: Record<string, unknown> = {}): any {
  return new Proxy(function () {}, {
    get: (_t, key) => key in overrides ? overrides[key as string] : key === 'then' ? undefined : typeof key === 'symbol' ? undefined : fake(`${name}.${String(key)}`),
    apply: () => undefined
  })
}

export interface Opened { session: AccountSession; server: FakeFirestore; shown: Map<string, HistorySnapshot>; heard: Array<(chatId: string, snapshot: HistorySnapshot) => void>; close(): Promise<void> }
// The account open, with its list there.
export async function openAccount(server: FakeFirestore, overrides: Record<string, unknown> = {}): Promise<Opened> {
  const dir = mkdtempSync(join(tmpdir(), 'morse-fake-')), abort = new AbortController(), shown = new Map<string, HistorySnapshot>(), heard: Opened['heard'] = []
  const credentials = fake('credentials', { uid: server.self, storageScope: 'fake', signal: abort.signal,
    authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }), sender: { ready: false, send: () => new Promise(() => {}), markRead: () => new Promise(() => {}) } })
  const events = fake('events', { notifications: { preferences: () => ({ ...defaultPreferences }), locked: () => false, appActive: () => true, show: () => null, open: () => {}, openInquiry: () => {}, openChannel: () => {}, report: () => {} }, storyStealth: () => false, canRead: () => true, windowAway: () => false, changed: () => {},
    // As over IPC: the window hears once what told it is done.
    history: (chatId: string, snapshot: HistorySnapshot) => { shown.set(chatId, snapshot); setImmediate(() => { for (const hear of [...heard]) hear(chatId, snapshot) }) }, ...overrides })
  const session = new AccountSession({ uid: server.self, userId: 'me', displayName: 'me' }, credentials, events, dir, Promise.resolve())
  const refresh = session.refresh.bind(session)
  // The reader the session makes talks to this server, from its first stream on.
  session.refresh = () => { refresh(); const reader = (session as unknown as { reader: { client: unknown } | null }).reader; if (reader) reader.client = server.client() }
  session.setConnection('ready')
  const until = Date.now() + 5000
  while ((session as unknown as { status: string }).status !== 'ready' && Date.now() < until) await pause(5)
  return { session, server, shown, heard, close: async () => { abort.abort(); await Promise.race([session.close(), pause(3000)]); rmSync(dir, { recursive: true, force: true }) } }
}
export const later = pause

// The room as the window opens it (history-widget.tsx applyHistory · earlyUnreadJump): nothing is decided on a page marked
// stale, a first unread that is not in the page is read around. Resolves with how long it took until `messageId` — the
// first unread — stood in a page the window decides on, and how many different pages it drew before.
export async function enter(account: Opened, chatId: string, messageId: string): Promise<{ ms: number; pages: number; first: 'empty' | 'stale' | 'new' }> {
  const { session, heard, server } = account, began = Date.now()
  let pages = 0, first: 'empty' | 'stale' | 'new' | null = null, jumping = false
  return new Promise((resolve, reject) => {
    const over = setTimeout(() => { stop(); reject(new Error('the room never showed it')) }, 30000)
    const stop = (): void => { clearTimeout(over); const index = heard.indexOf(hear); if (index >= 0) heard.splice(index, 1) }
    const jump = (): void => { jumping = true; void session.jumpUnread(chatId).then(next => { jumping = false; if (next && typeof next === 'object') apply(next); else apply(account.shown.get(chatId)!) }) }
    const apply = (snapshot: HistorySnapshot): void => {
      if (jumping || !snapshot) return
      if (snapshot.status !== 'ready') { first ??= 'empty'; return }
      pages++
      const has = snapshot.messages.some(message => message.id === messageId)
      if (snapshot.keptStale) { first ??= 'stale'; return }
      const row = session.contextDialog(chatId), cursor = row?.readPositions[server.self]
      if (!has && unreadEntry(snapshot, row?.unreadCount ?? 0, cursor ?? (row?.unreadCount ? noReadPosition : null), server.self, null, row).kind === 'around') { first ??= 'empty'; jump(); return }
      if (!has) return
      first ??= 'new'
      stop(); resolve({ ms: Date.now() - began, pages, first })
    }
    const hear = (id: string, snapshot: HistorySnapshot): void => { if (id === chatId) apply(snapshot) }
    heard.push(hear)
    void session.history(chatId).then(snapshot => { if ((session.contextDialog(chatId)?.unreadCount ?? 0) > 80 && !jumping) { first ??= 'empty'; jump() } else apply(snapshot) }, reject)
  })
}
