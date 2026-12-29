import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { watchMessages } from '../../src/main/accounts/held-messages'
import { createServer, type ServerHttp2Session, type ServerHttp2Stream } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { Client, credentials as grpc, status } from '@grpc/grpc-js'
import { FirestoreReader, type ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Measured 12-25 on the user's own Mac: a small read takes 0.30 s on a line that is up and 1.49–1.64 s on a new one, and nearly every action — a pin, a
// setting, a note, a channel, a story — made a line of its own for its one read and its one write, and closed it. tdesktop asks everything over the one
// line of its session (mtproto/session.cpp). Now such a reader asks on the account's line that is up.
const at = { seconds: '1790121600', nanos: 0 }, target = { query: { parent: documents, structuredQuery: { from: [{ collectionId: 'chats' }] } } }, path = `${documents}/users/u1`
const signedIn = (): ReadCredentials => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) })
const pause = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms) })
const frame = (value: object): Buffer => { const body = Buffer.from(JSON.stringify(value)), head = Buffer.alloc(5); head.writeUInt32BE(body.length, 1); return Buffer.concat([head, body]) }
const pack = (value: object): Buffer => Buffer.from(JSON.stringify(value)), unpack = (value: Buffer): object => JSON.parse(value.toString()) as object
// What the server is asked, with the line it came on; `silent`: lines that answer nothing more.
async function rig() {
  const lines: ServerHttp2Session[] = [], asked: string[] = [], silent = new Set<number>(); let refuse = 0, listens = 0
  const server = createServer(); server.on('session', line => { lines.push(line); line.on('error', () => {}) })
  server.on('stream', (stream: ServerHttp2Stream, headers) => {
    const line = lines.indexOf(stream.session as ServerHttp2Session), call = String(headers[':path']).split('/').at(-1)!
    stream.on('error', () => {}); let end = { 'grpc-status': '0' }; stream.on('wantTrailers', () => stream.sendTrailers(end))
    if (call === 'Listen') {
      const number = ++listens; stream.respond({ ':status': 200, 'content-type': 'application/grpc' }, { waitForTrailers: true })
      stream.on('data', (chunk: Buffer) => { for (let from = 0; from < chunk.length; from += 5 + chunk.readUInt32BE(from + 1)) {
        const said = unpack(chunk.subarray(from + 5, from + 5 + chunk.readUInt32BE(from + 1))) as { addTarget?: { targetId: number; resumeToken?: string }; removeTarget?: number }, add = said.addTarget; if (said.removeTarget) asked.push(`let go ${line}/${number}`); if (!add) continue
        asked.push(`Listen ${line}/${number}${add.resumeToken ? ` from ${add.resumeToken}` : ''}`)
        if (refuse && number > 1) { stream.write(frame({ targetChange: { targetChangeType: 'REMOVE', targetIds: [add.targetId], cause: { code: refuse, message: 'no' } } })); continue }
        for (const said of [...add.resumeToken ? [] : [{ documentChange: { document: { name: path, updateTime: { seconds: '1', nanos: 0 }, fields: {} }, targetIds: [add.targetId] } }], { targetChange: { targetChangeType: 'CURRENT', targetIds: [add.targetId] } }, { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: [], readTime: at, resumeToken: 't' } }]) stream.write(frame(said))
      } }); return
    }
    stream.once('data', () => {
      asked.push(`${call} ${line}`); if (silent.has(line)) return
      stream.respond({ ':status': 200, 'content-type': 'application/grpc' }, { waitForTrailers: true })
      if (refuse) { end = { 'grpc-status': String(refuse) }; stream.end(); return }
      const found = { name: path, updateTime: { seconds: '1', nanos: 0 }, fields: {} } as unknown as FirestoreDocument
      stream.end(frame(call === 'RunQuery' ? { document: found, readTime: at } : call === 'Commit' ? { writeResults: [{ updateTime: at }], commitTime: at } : found))
    })
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const clients: Client[] = [], readers: FirestoreReader[] = []
  const reader = (auth: ReadCredentials): FirestoreReader => {
    const made = new FirestoreReader(auth); readers.push(made); (made as unknown as { client: { close(): void } }).client.close()
    // Its own line, as newClient makes: a channel apart, which connects at its first call.
    const client = new Client(`127.0.0.1:${(server.address() as AddressInfo).port}`, grpc.createInsecure(), { 'grpc.use_local_subchannel_pool': 1 }); clients.push(client)
    const unary = (name: string) => (value: object, meta: never, options: object, done: never) => client.makeUnaryRequest(`/f/${name}`, pack, unpack, value, meta, options, done)
    ;(made as unknown as { client: unknown }).client = { getChannel: () => client.getChannel(), close: () => client.close(), getDocument: unary('GetDocument'), commit: unary('Commit'),
      runQuery: (value: object, meta: never, options: object) => client.makeServerStreamRequest('/f/RunQuery', pack, unpack, value, meta, options), listen: (meta: never, options: object) => client.makeBidiStreamRequest('/f/Listen', pack, unpack, meta, options) }
    return made
  }
  const stop = new AbortController()
  return { reader, asked, silent, lines, refuse: (code: number) => { refuse = code }, listen: async (one: FirestoreReader) => { one.watch(target, stop.signal, { snapshot: () => {}, state: () => {} }, 100); await pause(150) },
    end: () => { stop.abort(); for (const one of readers) one.close(); for (const one of clients) one.close(); for (const line of lines) line.destroy(); server.close() } }
}
const here = new AbortController().signal

test('a reader made for one read asks on the account\'s line that is up; one of another account does not', { timeout: 20000 }, async () => {
  const r = await rig()
  try {
    const auth = signedIn(); await r.listen(r.reader(auth)); r.asked.length = 0
    const one = r.reader(auth); assert.equal((await one.getDocument(path, here))?.name, path); assert.equal((await one.query(documents, { from: [{ collectionId: 'users' }] }, here)).length, 1); one.close()
    assert.deepEqual(r.asked, ['GetDocument 0', 'RunQuery 0']); await r.reader(signedIn()).getDocument(path, here); assert.equal(r.asked.at(-1), 'GetDocument 1')
  } finally { r.end() }
})
test('a write goes on that line once it has answered just now, and otherwise on one of its own, as before', { timeout: 20000 }, async () => {
  const r = await rig()
  try {
    const auth = signedIn(), lists = r.reader(auth); await r.listen(lists); const one = r.reader(auth); await one.getDocument(path, here); r.asked.length = 0
    await one.updateUserFields('u1', {}, ['a'], here); assert.deepEqual(r.asked, ['Commit 0'])
    const now = Date.now; Date.now = () => now() + 11000
    try { await r.reader(auth).updateUserFields('u1', {}, ['a'], here) } finally { Date.now = now }
    assert.equal(r.asked.at(-1), 'Commit 1')
  } finally { r.end() }
})
test('a line that looks up and answers nothing: the read is asked on one of its own a moment later', { timeout: 20000 }, async () => {
  const r = await rig()
  try {
    const auth = signedIn(); await r.listen(r.reader(auth)); r.silent.add(0); r.asked.length = 0; const from = Date.now()
    assert.equal((await r.reader(auth).getDocument(path, here))?.name, path); assert.deepEqual(r.asked, ['GetDocument 0', 'GetDocument 1']); assert.ok(Date.now() - from < 2500)
  } finally { r.end() }
})
test('a line that breaks under the read: it is asked again on one of its own; what the server refuses is not asked twice', { timeout: 20000 }, async () => {
  const r = await rig()
  try {
    const auth = signedIn(); await r.listen(r.reader(auth)); r.asked.length = 0; r.refuse(status.PERMISSION_DENIED)
    await assert.rejects(r.reader(auth).getDocument(path, here), (error: { code: string }) => error.code === 'permission'); assert.deepEqual(r.asked, ['GetDocument 0']); r.refuse(0)
    r.silent.add(0); setTimeout(() => r.lines[0]!.destroy(), 100); assert.equal((await r.reader(auth).getDocument(path, here))?.name, path); assert.equal(r.asked.at(-1)!.startsWith('GetDocument'), true); assert.notEqual(r.asked.at(-1), 'GetDocument 0')
  } finally { r.end() }
})
test('a read let go is let go on both lines, and a reader whose own line is up keeps to it', { timeout: 20000 }, async () => {
  const r = await rig()
  try {
    const auth = signedIn(), lists = r.reader(auth), other = r.reader(auth); await r.listen(lists); await r.listen(other); r.asked.length = 0
    await other.getDocument(path, here); assert.deepEqual(r.asked, ['GetDocument 1']); r.silent.add(0)
    const stop = new AbortController(), read = r.reader(auth).getDocument(path, stop.signal); setTimeout(() => stop.abort(), 200)
    await assert.rejects(read, (error: { code: string }) => error.code === 'cancelled'); const asked = r.asked.length; await pause(1000); assert.equal(r.asked.length, asked)
  } finally { r.end() }
})

test('a line that answers nothing, and the server refuses on the other: that is the answer, without waiting for the first', { timeout: 20000 }, async () => {
  const r = await rig()
  try {
    const auth = signedIn(); await r.listen(r.reader(auth)); r.silent.add(0); r.refuse(status.PERMISSION_DENIED); r.asked.length = 0; const from = Date.now()
    await assert.rejects(r.reader(auth).getDocument(path, here), (error: { code: string }) => error.code === 'permission'); assert.ok(Date.now() - from < 2500); assert.deepEqual(r.asked, ['GetDocument 0', 'GetDocument 1'])
  } finally { r.end() }
})

// A list a person opens — the notes, who saw a story, a public channel — was a new line and a new stream on it: 0.9 s and 1.7 s. A target added to the stream
// the account's lists keep open for rooms is answered in 0.35 s (reports/desktop/2026-12-14-first-open-ms).
test('a list opened by a reader of its own is a target on the account\'s open stream; that reader closing, it goes on by itself from where it was', { timeout: 20000 }, async () => {
  const r = await rig()
  try {
    const auth = signedIn(), lists = r.reader(auth); await r.listen(lists); lists.warmHistory(); await pause(150); r.asked.length = 0
    const one = r.reader(auth), stop = new AbortController(), shown: number[] = [], said: string[] = []
    one.watch(target, stop.signal, { snapshot: docs => { shown.push(docs.size) }, state: state => { if (said.at(-1) !== state) said.push(state) }, reconnecting: () => { if (said.at(-1) !== 'reconnecting') said.push('reconnecting') } }, 100, undefined, undefined, { shared: true }); await pause(300)
    assert.deepEqual([r.asked, shown, said], [['Listen 0/2'], [1], ['loading', 'ready']]); said.length = 0; r.asked.length = 0
    lists.close(); await pause(400); assert.deepEqual([r.asked, shown, said], [['Listen 1/3 from t'], [1, 1], ['reconnecting', 'ready']])
    r.asked.length = 0; stop.abort(); await pause(200); assert.deepEqual(r.asked, ['let go 1/3'])
  } finally { r.end() }
})
test('without the account\'s open stream, or for another account, the list has a stream of its own; one that keeps such a stream itself keeps to it', { timeout: 20000 }, async () => {
  const r = await rig()
  try {
    const auth = signedIn(), lists = r.reader(auth); await r.listen(lists); const events = { snapshot: () => {}, state: () => {} }, open = async (one: FirestoreReader): Promise<string> => { one.watch(target, here, events, 100, undefined, undefined, { shared: true }); await pause(250); return r.asked.at(-1)! }
    assert.equal(await open(r.reader(auth)), 'Listen 1/2'); lists.warmHistory(); await pause(150); assert.equal(await open(r.reader(signedIn())), 'Listen 2/4')
    // One that keeps such a stream itself keeps to it; one that only listens (the contacts) does not begin another.
    const own = r.reader(auth); own.warmHistory(); await pause(250); assert.match(await open(own), /^Listen 3\//)
    const listens = r.reader(auth); await r.listen(listens); assert.match(await open(listens), /^Listen 0\//)
  } finally { r.end() }
})
// The channels tab left rests its reader and keeps what it showed; seen again, it waits for a snapshot of each list (ChannelHome.setVisible).
test('a reader that rests lets its targets on that stream go; woken, each is listened to again and says so', { timeout: 20000 }, async () => {
  const r = await rig()
  try {
    const auth = signedIn(), lists = r.reader(auth); await r.listen(lists); lists.warmHistory(); await pause(150)
    const one = r.reader(auth); let shown = 0; one.watch(target, here, { snapshot: () => { shown++ }, state: () => {}, reconnecting: () => {} }, 100, undefined, undefined, { shared: true }); await pause(200); assert.equal(shown, 1)
    r.asked.length = 0; one.pause(); await pause(200); assert.deepEqual([r.asked, shown], [['let go 0/2'], 1])
    r.asked.length = 0; one.resume(); await pause(200); assert.deepEqual([r.asked, shown], [['Listen 0/2 from t'], 2])
    // One the server refuses is not asked again as its reader wakes.
    r.refuse(7); const said: string[] = []; one.watch(target, here, { snapshot: () => {}, state: state => { said.push(state) } }, 100, undefined, undefined, { shared: true }); await pause(200); assert.deepEqual(said, ['loading', 'error']); r.refuse(0)
    one.pause(); await pause(100); r.asked.length = 0; one.resume(); await pause(200); assert.deepEqual(r.asked, ['Listen 0/2 from t'])
    // Closed while it rests, or opened while it rests: nothing is asked.
    one.pause(); await pause(100); r.asked.length = 0; one.watch(target, here, { snapshot: () => {}, state: () => {} }, 100, undefined, undefined, { shared: true }); await pause(150); one.close(); await pause(100); assert.deepEqual(r.asked, [])
  } finally { r.end() }
})
// A quoted message, a pin, a person's name: the room's own reader made a stream for each (1.35 s more than a target on one already begun).
test('the messages a room follows by their ids are targets on the open stream of its reader', { timeout: 20000 }, async () => {
  const r = await rig()
  try {
    const lists = r.reader(signedIn()); await r.listen(lists); lists.warmHistory(); await pause(150); r.asked.length = 0; let shown = 0
    const stop = watchMessages(lists, { summary: { id: 'c' } } as never, [path], here, { snapshot: () => { shown++ }, state: () => {} }, 1); await pause(200); assert.deepEqual([r.asked, shown], [['Listen 0/2'], 1])
    stop(); await pause(150); assert.deepEqual(r.asked, ['Listen 0/2', 'let go 0/2'])
  } finally { r.end() }
})
test('what a person opens is opened so: the notes, who saw a story, a contact, one\'s own story, an inquiry', () => {
  for (const [file, count] of [['space-notes', 2], ['story-view-records', 2], ['contacts', 1], ['own-story-photo', 1], ['own-story-video', 1], ['own-story-audio', 1], ['channel-inquiries', 2], ['inquiry-history', 1], ['peer-profiles', 1], ['room-media', 1], ['message-search', 1]] as const) assert.equal(readFileSync(`src/main/accounts/${file}.ts`, 'utf8').match(/, (?:undefined|resume), \{ shared: true \}\)/g)?.length, count, file)
})
