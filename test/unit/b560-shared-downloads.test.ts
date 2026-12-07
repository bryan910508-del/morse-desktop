import assert from 'node:assert/strict'
import { test } from 'node:test'
import { objectKey, sharedDownload, writeOnce, type DownloadLimit } from '../../src/main/media/shared-downloads'
import { downloadMedia } from '../../src/main/media/download-media'
import type { MediaResource } from '../../src/main/media/media-document'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'

// B560: one download per stored object at a time (tdesktop data_cloud_file.cpp:248-262 — one loader per file).
const limit = (maxBytes = 1000): DownloadLimit => ({ maxBytes, over: length => length >= maxBytes, error: () => new Error(`over ${maxBytes}`) })
function gate() {
  let open!: (bytes: Buffer) => void, fail!: (error: Error) => void
  const starts: AbortSignal[] = []
  const start = (signal: AbortSignal) => { starts.push(signal); return new Promise<Buffer>((resolve, reject) => { open = resolve; fail = reject }) }
  return { start, starts, open: (bytes: Buffer) => open(bytes), fail: (error: Error) => fail(error) }
}
const tick = () => new Promise(resolve => setImmediate(resolve))
const none = () => {}

test('two asks for the same object at once share one download, and each gets its own copy', async () => {
  const account = {}, g = gate()
  const a = sharedDownload(account, objectKey('chat_media/c1/m1.jpg'), limit(), new AbortController().signal, none, none, g.start)
  const b = sharedDownload(account, objectKey('chat_media/c1/m1.jpg'), limit(), new AbortController().signal, none, none, g.start)
  await tick()
  assert.equal(g.starts.length, 1)
  g.open(Buffer.from('abc'))
  const [first, second] = await Promise.all([a, b])
  assert.notEqual(first, second)
  first.fill(0)
  assert.equal(second.toString(), 'abc', 'zeroing one copy leaves the other')
})

test('one caller stopping leaves the download for the other; when all stop, it stops', async () => {
  const account = {}, g = gate(), one = new AbortController(), two = new AbortController()
  const a = sharedDownload(account, 'k', limit(), one.signal, none, none, g.start)
  const b = sharedDownload(account, 'k', limit(), two.signal, none, none, g.start)
  await tick()
  one.abort(new Error('closed'))
  await assert.rejects(a, /closed/)
  assert.equal(g.starts[0]!.aborted, false, 'the other still waits')
  two.abort(new Error('closed too'))
  await assert.rejects(b, /closed too/)
  assert.equal(g.starts[0]!.aborted, true, 'no one waits: the request stops')
})

test('a caller whose own target changed leaves; the download goes on for the rest', async () => {
  const account = {}
  let check!: () => void, finish!: (bytes: Buffer) => void
  // The download ends when the test says, after check() (review 12-01 20:1x: a 5 ms timer ended it first on a busy machine,
  // and check() on a download with no one left waiting says «no longer wanted»).
  const start = (_signal: AbortSignal, given: () => void) => { check = given; return new Promise<Buffer>(resolve => { finish = resolve }) }
  const a = sharedDownload(account, 'k', limit(), new AbortController().signal, () => { throw new Error('changed') }, none, start)
  const b = sharedDownload(account, 'k', limit(), new AbortController().signal, none, none, start)
  await tick()
  check()
  await assert.rejects(a, /changed/)
  finish(Buffer.from('x'))
  assert.equal((await b).toString(), 'x')
})

test('a larger ask joins a smaller download; each is held to its own limit; a failure of the smaller is not handed to the larger', async () => {
  const account = {}, small = gate(), large = gate()
  // The automatic preview (smaller limit) is on its way when the person opens the viewer (larger limit).
  const auto = sharedDownload(account, 'k', limit(10), new AbortController().signal, none, none, small.start)
  const asked = sharedDownload(account, 'k', limit(1000), new AbortController().signal, none, none, large.start)
  await tick()
  assert.equal(small.starts.length + large.starts.length, 1, 'one request')
  small.open(Buffer.alloc(8, 1))
  assert.equal((await auto).length, 8)
  assert.equal((await asked).length, 8, 'the object fits the larger limit too')
  // Now the object is over the smaller limit: the automatic ask fails, the person's starts its own.
  const auto2 = sharedDownload(account, 'k2', limit(10), new AbortController().signal, none, none, small.start)
  const asked2 = sharedDownload(account, 'k2', limit(1000), new AbortController().signal, none, none, large.start)
  await tick()
  small.fail(new Error('over 10'))
  await assert.rejects(auto2, /over 10/)
  await tick()
  assert.equal(large.starts.length, 1, 'the larger ask asked itself')
  large.open(Buffer.alloc(50, 1))
  assert.equal((await asked2).length, 50)
  // A smaller ask joining a larger download is held to its own limit.
  const big = sharedDownload(account, 'k3', limit(1000), new AbortController().signal, none, none, large.start)
  const little = sharedDownload(account, 'k3', limit(10), new AbortController().signal, none, none, large.start)
  await tick()
  large.open(Buffer.alloc(50, 2))
  assert.equal((await big).length, 50)
  await assert.rejects(little, /over 10/)
})

test('a failure reaches everyone waiting, and an ask after the end starts anew', async () => {
  const account = {}, g = gate()
  const a = sharedDownload(account, 'k', limit(), new AbortController().signal, none, none, g.start)
  const b = sharedDownload(account, 'k', limit(), new AbortController().signal, none, none, g.start)
  await tick()
  g.fail(new Error('403'))
  await assert.rejects(a, /403/)
  await assert.rejects(b, /403/)
  await tick()
  const c = sharedDownload(account, 'k', limit(), new AbortController().signal, none, none, g.start)
  await tick()
  assert.equal(g.starts.length, 2)
  g.open(Buffer.from('y'))
  assert.equal((await c).toString(), 'y')
})

test('the same path granted through another post, or under another account, is another download', async () => {
  assert.notEqual(objectKey('channel_posts/ch1/a.jpg', 'p1'), objectKey('channel_posts/ch1/a.jpg', 'p2'))
  assert.notEqual(objectKey('channel_posts/ch1/a.jpg', 'p1'), objectKey('channel_posts/ch1/a.jpg'))
  const g = gate()
  void sharedDownload({}, 'k', limit(), new AbortController().signal, none, none, g.start).catch(none)
  void sharedDownload({}, 'k', limit(), new AbortController().signal, none, none, g.start).catch(none)
  await tick()
  assert.equal(g.starts.length, 2)
  g.fail(new Error('end'))
})

test('progress reaches every caller, and one whose progress refuses leaves alone', async () => {
  const account = {}, seen: number[] = []
  let fan!: (loaded: number, total: number | null) => void
  let finish!: (bytes: Buffer) => void
  const start = (_signal: AbortSignal, _check: () => void, progress: typeof fan) => { fan = progress; return new Promise<Buffer>(resolve => { finish = resolve }) }
  const a = sharedDownload(account, 'k', limit(), new AbortController().signal, none, loaded => { if (loaded > 5) throw new Error('too much for me') }, start)
  const b = sharedDownload(account, 'k', limit(), new AbortController().signal, none, loaded => { seen.push(loaded) }, start)
  await tick()
  fan(3, 10); fan(8, 10)
  await assert.rejects(a, /too much for me/)
  finish(Buffer.from('z'))
  assert.equal((await b).toString(), 'z')
  assert.deepEqual(seen, [3, 8])
})

test('the disk keeps a shared download once, whichever copy is written first', async () => {
  const account = {}, g = gate(), writes: string[] = []
  const cache = { write: (path: string) => { writes.push(path) } }
  const a = sharedDownload(account, 'k', limit(), new AbortController().signal, none, none, g.start)
  const b = sharedDownload(account, 'k', limit(), new AbortController().signal, none, none, g.start)
  await tick()
  g.open(Buffer.from('w'))
  writeOnce(cache, 'chat_media/c1/m1.jpg', await b)
  writeOnce(cache, 'chat_media/c1/m1.jpg', await a)
  writeOnce(cache, 'chat_media/c1/m2.jpg', Buffer.from('read from elsewhere'))
  assert.deepEqual(writes, ['chat_media/c1/m1.jpg', 'chat_media/c1/m2.jpg'])
})

test('downloadMedia: the bubble and the viewer asking at once make one request', async () => {
  const credentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'token', appCheckToken: 'check' }) } as unknown as ReadCredentials
  const resource: MediaResource = { path: 'chat_media/c1/m1.jpg', summary: { index: 0, kind: 'image', name: '사진', available: true, blind: false } }
  const original = globalThis.fetch
  let requests = 0
  const body = Buffer.alloc(64, 9)
  globalThis.fetch = (async () => { requests++; await tick(); return new Response(new Uint8Array(body), { status: 200, headers: { 'content-length': String(body.length) } }) }) as typeof fetch
  try {
    const [preview, viewer] = await Promise.all([
      downloadMedia(credentials, resource, new AbortController().signal, none, none, 16 * 1024 * 1024),
      downloadMedia(credentials, resource, new AbortController().signal, none, none)])
    assert.equal(requests, 1)
    assert.equal(preview.length, 64)
    assert.equal(viewer.length, 64)
  } finally { globalThis.fetch = original }
})
