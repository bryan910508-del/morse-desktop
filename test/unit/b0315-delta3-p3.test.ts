import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import { controller, ui } from '../../src/renderer/src/app/ui'
import { partBytes, RangedVideo, type RangeFetch } from '../../src/main/media/ranged-video'
import { grantedRange } from '../../src/main/network/granted-range'
import { storageRange } from '../../src/main/media/download-media'
import { storageBucket } from '../../src/main/media/media-document'
import { stackFrames } from '../../src/main/platform/problem-report'
import { FirestoreReader, type ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// 0.241.55 delta3 security pass P3 (reports/desktop/2026-12-03-0241-55-delta3-security.md; review 12-03 18:1x), fixed on
// the next bundle's line: ⓐ the lock screen drew any layer opened after the lock — a toast's button pressed then opened
// its confirm box over it; ⓑ the ranged video's parts handed out were dropped unzeroed at finish() and unload(); ⓒ a range
// read zeroed its copies but not the stream's own chunks, nor the chunk that ran over; ⓓ the problem report took a message
// line shaped «at words (x:1:2)» as a frame; ⓔ a held listen kept its last snapshot. Plus the two test gaps: a quiet
// renewal refused by the rules, and the lock's layers by behaviour, not by text.

test('X-1 ⓐ while locked no layer opens unless it is the lock screen\'s own; locking drops the toasts\' buttons', () => {
  const closed: string[] = []
  controller.showLayer(() => null, { onClose: () => closed.push('before') })
  controller.toast('plain'); controller.toast('with a button', 'default', { label: 'go', run: () => {} })
  controller.setLocked(true)
  assert.deepEqual(closed, ['before'], 'what was open closes')
  assert.equal(ui().layers.length, 0)
  assert.ok(!ui().toasts.some(toast => toast.action), 'no toast keeps a button')
  assert.ok(ui().toasts.some(toast => toast.text === 'plain'))
  let refused = false
  assert.equal(controller.showLayer(() => null, { onClose: () => { refused = true } }), '', 'refused while locked')
  assert.equal(refused, true, 'and told, so a confirm box answers «no»')
  assert.equal(ui().layers.length, 0)
  assert.notEqual(controller.showLayer(() => null, { overLock: true }), '', 'the lock screen\'s own box opens')
  controller.setLocked(false); controller.closeAllLayers()
  assert.notEqual(controller.showLayer(() => null), '', 'unlocked again')
  controller.closeAllLayers()
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /useLayoutEffect\(\(\) => \{ controller\.setLocked\(locked\) \}, \[locked\]\)/)
  assert.match(readFileSync('src/renderer/src/ui/layers.tsx', 'utf8'), /\{ onClose: \(\) => settle\(false\), overLock: options\.overLock \}/)
  assert.match(readFileSync('src/renderer/src/window/lock-screen.tsx', 'utf8'), /confirmBox\(\{ title: tr\('로그아웃'\)[^\n]*(?:\n[^\n]*)?overLock: true \}\)/)
})

function object(total: number): Buffer {
  const bytes = Buffer.alloc(total)
  bytes.writeUInt32BE(32, 0); bytes.write('ftyp', 4, 'latin1'); bytes.fill(0xab, 8)
  return bytes
}
const server = (bytes: Buffer): RangeFetch => async (start, end) => ({ status: 206, bytes: Buffer.from(bytes.subarray(start, end + 1)), total: bytes.length, version: 'v1' })
const memory = () => { const kept = new Map<string, Buffer>(); return { read: async (path: string) => kept.get(path) ? Buffer.from(kept.get(path)!) : null, write: (path: string, bytes: Buffer) => { kept.set(path, Buffer.from(bytes)) }, delete: (paths: string[]) => { for (const path of paths) kept.delete(path) } } }

test('X-2 ⓑ the parts finish() lets go are zeroed once the responses have copied them', async () => {
  const bytes = object(Math.round(2.5 * partBytes))
  const video = new RangedVideo({}, 'chat_videos/c1/mx.mp4', server(bytes), memory(), () => {})
  assert.equal(await video.start(), 'stream')
  const held: Buffer[] = []
  for (let index = 0; index < Math.ceil(bytes.length / partBytes); index++) held.push(await video.part(index, false))
  const whole = await video.finish()
  assert.ok(whole.equals(bytes))
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(held.every(part => part.every(byte => byte === 0)), 'every part let go is zeroed')
  assert.ok(whole.equals(bytes), 'the whole file is its own copy')
  video.close()
})

const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) } as unknown as ReadCredentials
const path = 'channel_videos/ch1/v1.mp4'
// The stream's own chunks, to look at after the read ends.
function answering(given: Uint8Array[], range: string, grant: boolean) {
  const original = globalThis.fetch, queue = [...given]
  globalThis.fetch = (async (input: string | URL) => {
    if (grant && String(input).includes('authorizeMorseMediaRead')) return new Response(JSON.stringify({ result: { ok: true, resourceURL: `gs://${storageBucket}/${path}` } }), { status: 200 })
    const response = new Response(null, { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': range, 'x-goog-generation': '42', 'x-goog-meta-postId': 'p1', etag: 'e' } })
    Object.defineProperty(response, 'body', { value: { cancel: async () => {}, getReader: () => ({ read: async () => queue.length ? { done: false, value: queue.shift()! } : { done: true, value: undefined }, cancel: async () => {}, releaseLock: () => {} }) } })
    return response
  }) as typeof fetch
  return () => { globalThis.fetch = original }
}
const pieces = (): Uint8Array[] => [new Uint8Array(8).fill(7), new Uint8Array(8).fill(7)]
const zero = (list: Uint8Array[]): boolean => list.every(piece => piece.every(byte => byte === 0))

test('X-3 ⓒ a range read zeroes the stream\'s own chunks — read whole, or refused for running over', async () => {
  const read = (granted: boolean, end: number) => granted
    ? grantedRange(auth, path, { label: 'Channel media', custom: { postId: 'p1' }, contentTypes: ['video/mp4'] })(0, end, new AbortController().signal)
    : storageRange(auth, 'chat_media/c1/m1.mp4', [])(0, end, new AbortController().signal)
  for (const granted of [true, false]) {
    let given = pieces(), restore = answering(given, 'bytes 0-15/100', granted)
    try { const answer = await read(granted, 15); assert.ok(answer.bytes.every(byte => byte === 7)); assert.ok(zero(given), `${granted ? 'granted' : 'chat'}: whole read`) } finally { restore() }
    given = pieces(); restore = answering(given, 'bytes 0-9/100', granted)
    try { await assert.rejects(read(granted, 9)); assert.ok(zero(given), `${granted ? 'granted' : 'chat'}: the chunk that ran over too`) } finally { restore() }
  }
})

test('X-4 ⓓ only V8 frames: a known name and a real place; a message line in a frame\'s shape is not one', () => {
  const kept = ['at send (main.js:42:7)', 'at /Applications/Morse.app/Contents/Resources/app.asar/out/main/index.js:12:3', 'at new Promise (<anonymous>)',
    'at Array.map (native)', 'at async Promise.all (index 0)', 'at process.processTicksAndRejections (node:internal/process/task_queues:95:5)',
    'at send (C:\\Program Files (x86)\\Morse\\resources\\app.asar\\out\\main\\index.js:3:4)', 'at eval (eval at run (main.js:1:2), <anonymous>:1:1)',
    'at f (morse://app/assets/index-a1.js:1:2)', 'at file:///C:/x/y.js:1:2', 'at Object.<anonymous> (/x/y.js:1:2)', 'at Foo.bar [as baz] (/x.js:1:2)']
  const message = ['at 임의글 (x:1:2)', 'at 임의글:1:2', 'at 임의글 (native)', 'at 비밀 (index 3)', 'at secret (x:1:2)', 'at secret words (x.js:1:2)', 'at home (나만 아는 곳)']
  assert.deepEqual(stackFrames(['Error: x', ...message, ...kept.map(line => `    ${line}`)].join('\n')), kept)
})

test('X-5 ⓔ a held or cancelled listen lets its last snapshot go', () => {
  const rpc = readFileSync('src/main/network/firestore-rpc.ts', 'utf8')
  assert.match(rpc, /hold: \(\): void => \{ resting = true; lastConsistent = undefined;/)
  assert.match(rpc, /const cancel = \(\): void => \{ lastConsistent = undefined; clearTimeout\(retry\);/)
})

// The gap the pass named: a quiet renewal the rules refuse ends in «error» and lets the old stream go (it does not keep
// drawing what the account may no longer read).
class FakeStream extends EventEmitter { written: unknown[] = []; cancelled = false; write(message: unknown): boolean { this.written.push(message); return true } cancel(): void { this.cancelled = true } }
const room = (id: string): FirestoreDocument => ({ name: `${documents}/chats/${id}`, updateTime: { seconds: '1', nanos: 0 }, fields: {} } as unknown as FirestoreDocument)
test('X-6 a quiet renewal refused by the rules ends in error and drops the old stream', { timeout: 20000 }, async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 31500 }) }
  const reader = new FirestoreReader(credentials), streams: FakeStream[] = [], said: string[] = []
  ;(reader as unknown as { client: unknown }).client = { listen: () => { const stream = new FakeStream(); streams.push(stream); return stream }, close: () => {}, getChannel: () => ({ getConnectivityState: () => 2 }) }
  const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)) }
  const stop = reader.watch({ query: { parent: documents, structuredQuery: { from: [{ collectionId: 'chats' }] } } }, new AbortController().signal,
    { snapshot: () => {}, state: state => said.push(state), reconnecting: () => said.push('reconnecting') }, 100)
  try {
    await flush()
    streams[0]!.emit('data', { documentChange: { document: room('a'), targetIds: [1] } })
    streams[0]!.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [1] } })
    streams[0]!.emit('data', { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: [], readTime: { seconds: '1790121600', nanos: 0 }, resumeToken: Buffer.from('t1') } })
    mock.timers.tick(1600); await flush()
    assert.equal(streams.length, 2, 'renewed quietly')
    streams[1]!.emit('data', { targetChange: { targetChangeType: 'REMOVE', targetIds: [1], cause: { code: 7, message: 'denied' } } })
    assert.ok(said.includes('error'), 'the refusal is told')
    assert.equal(streams[0]!.cancelled, true, 'the old stream goes')
  } finally { stop(); mock.timers.reset() }
})
