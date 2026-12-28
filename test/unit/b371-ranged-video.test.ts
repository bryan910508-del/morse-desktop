import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aheadBytes, packSlice, partBytes, RangedVideo, RangedVideoFailure, unpackSlice, type RangeFetch } from '../../src/main/media/ranged-video'
import { mediaResources } from '../../src/main/media/media-document'

// B371 1판 (contracts/B371-video-range-download.md §7-1 – §7-5).
const total = 20 * partBytes + 300 * 1024
function object(brand = 'ftyp'): Buffer {
  const bytes = Buffer.alloc(total)
  for (let i = 0; i < total; i += 4096) bytes.writeUInt32BE(i, i)
  bytes.writeUInt32BE(32, 0); bytes.write(brand, 4, 'latin1'); bytes.write('isom', 8, 'latin1')
  return bytes
}
function server(bytes: Buffer, over: { status?: number; version?: () => string } = {}) {
  const asked: [number, number][] = []
  let active = 0, most = 0
  const fetch: RangeFetch = async (start, end, signal) => {
    asked.push([start, end]); active++; most = Math.max(most, active)
    await new Promise(resolve => setTimeout(resolve, 2))
    active--
    signal.throwIfAborted()
    if (over.status === 200) return { status: 200, bytes: Buffer.alloc(0), total: null, version: 'v1' }
    return { status: 206, bytes: Buffer.from(bytes.subarray(start, end + 1)), total: bytes.length, version: over.version?.() ?? 'v1' }
  }
  return { fetch, asked, most: () => most, active: () => active }
}
function memory() {
  const kept = new Map<string, Buffer>()
  return { kept, read: async (path: string) => kept.get(path) ? Buffer.from(kept.get(path)!) : null,
    write: (path: string, bytes: Buffer) => { kept.set(path, Buffer.from(bytes)) }, delete: (paths: string[]) => { for (const path of paths) kept.delete(path) } }
}
const path = 'chat_videos/c1/m1.mp4'
async function body(response: Response): Promise<Buffer> { return Buffer.from(await response.arrayBuffer()) }
// Until nothing is on its way and nothing new is asked for 60 ms — a fixed 60 ms counted parts still on their way as kept on a busy machine.
async function settle(net: ReturnType<typeof server>): Promise<void> {
  for (let quiet = 0, seen = -1, until = Date.now() + 10000; quiet < 6 && Date.now() < until;) {
    quiet = net.active() === 0 && net.asked.length === seen ? quiet + 1 : 0; seen = net.asked.length
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

test('a slice keeps which of its parts are here, and a damaged one reads as nothing', () => {
  const parts = [Buffer.from('aa'), null, Buffer.from('ccc')]
  assert.deepEqual(unpackSlice(packSlice(parts), [2, 4, 3])?.map(part => part?.toString() ?? null), ['aa', null, 'ccc'])
  assert.equal(unpackSlice(packSlice(parts).subarray(0, 4), [2, 4, 3]), null)
  assert.equal(unpackSlice(Buffer.concat([packSlice(parts), Buffer.from('x')]), [2, 4, 3]), null)
})

test('only a file whose first box is ftyp streams; a range the server ignores means the whole download', async () => {
  assert.equal(await new RangedVideo({}, path, server(object('mdat')).fetch, memory(), () => {}).start(), 'whole')
  assert.equal(await new RangedVideo({}, path, server(object(), { status: 200 }).fetch, memory(), () => {}).start(), 'whole')
  const video = new RangedVideo({}, path, server(object()).fetch, memory(), () => {})
  assert.equal(await video.start(), 'stream')
  assert.equal(video.total, total)
  video.close()
})

test('the window reads the whole video by ranges; every request is one range of at least 1 MiB (the last one shorter)', async () => {
  const bytes = object(), net = server(bytes)
  const video = new RangedVideo({}, path, net.fetch, memory(), () => {})
  await video.start()
  const response = video.response(new Request('morse://app/__media/x', { headers: { Range: 'bytes=0-' } }))
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('content-range'), `bytes 0-${total - 1}/${total}`)
  assert.ok((await body(response)).equals(bytes))
  for (const [start, end] of net.asked) assert.ok(end - start + 1 === partBytes || end === total - 1, `${start}-${end}`)
  assert.equal(new Set(net.asked.map(([start]) => start)).size, net.asked.length, 'no part asked twice')
  assert.ok(net.most() <= 2, 'two requests at a time')
  video.close()
})

test('a range in the middle is answered exactly, and no more than 8 MiB ahead of it is fetched meanwhile', async () => {
  const bytes = object(), net = server(bytes)
  const video = new RangedVideo({}, path, net.fetch, memory(), () => {})
  await video.start()
  const from = 5 * partBytes + 123, to = 5 * partBytes + 4000
  const answer = video.response(new Request('morse://app/__media/x', { headers: { Range: `bytes=${from}-${to}` } }))
  assert.ok((await body(answer)).equals(bytes.subarray(from, to + 1)))
  await settle(net)
  const furthest = Math.max(...net.asked.map(([start]) => start))
  assert.ok(furthest <= from + aheadBytes, 'within 8 MiB ahead')
  assert.equal(video.response(new Request('morse://app/__media/x', { headers: { Range: `bytes=${total}-` } })).status, 416)
  video.close()
})

test('when every part is here the file is kept whole under its own key and the slices go', async () => {
  const bytes = object(), store = memory()
  const video = new RangedVideo({}, path, server(bytes).fetch, store, () => {})
  await video.start()
  const whole = await video.finish()
  assert.ok(whole.equals(bytes))
  assert.ok(store.kept.get(path)?.equals(bytes), 'kept under the object key the viewer, saving and forwarding read')
  assert.deepEqual([...store.kept.keys()].filter(key => key.includes('#b371')), [], 'no slice or meta left')
  video.close()
})

test('closed half-way, the next opening fetches only what is missing', async () => {
  const bytes = object(), store = memory(), first = server(bytes)
  const video = new RangedVideo({}, path, first.fetch, store, () => {})
  await video.start()
  await body(video.response(new Request('morse://app/__media/x', { headers: { Range: `bytes=0-${10 * partBytes - 1}` } })))
  await settle(first)
  video.close()
  // What the first opening kept is what its meta names (written with the slices at close). A read-ahead part still on
  // its way when the viewer closed was cut off (close aborts it) and is rightly asked again — under load the 60 ms above
  // does not always cover the read-ahead, so «asked» is not «kept» (review 12-01 10:4x ①: 22 of 1,280 loaded runs asked 12–16 again,
  // none of them had arrived).
  const kept = new Set((JSON.parse(store.kept.get(`${path}#b371/meta`)!.toString('utf8')) as { parts: number[] }).parts)
  for (let index = 0; index < 10; index++) assert.ok(kept.has(index), `the part played is kept (${index})`)
  assert.ok([...kept].every(index => first.asked.some(([start]) => start === index * partBytes)), 'only what was fetched is kept')
  const again = server(bytes), next = new RangedVideo({}, path, again.fetch, store, () => {})
  await next.start()
  assert.ok((await next.finish()).equals(bytes))
  const refetched = again.asked.map(([start]) => start / partBytes)
  assert.deepEqual(refetched.filter(index => kept.has(index)), [], 'nothing kept is asked for again')
  next.close()
})

test('another object under the same name throws the kept slices away', async () => {
  const store = memory()
  const old = new RangedVideo({}, path, server(object()).fetch, store, () => {})
  await old.start()
  await body(old.response(new Request('morse://app/__media/x', { headers: { Range: `bytes=0-${9 * partBytes - 1}` } })))
  old.close()
  assert.ok([...store.kept.keys()].some(key => key.includes('/v1/')))
  const changed = new RangedVideo({}, path, server(object(), { version: () => 'v2' }).fetch, store, () => {})
  // #1211: what is kept plays at once; the first range the server gives says it is another object.
  assert.equal(await changed.start(), 'stream')
  await assert.rejects(changed.part(15), RangedVideoFailure)
  assert.ok(![...store.kept.keys()].some(key => key.includes('/v1/')), 'the v1 slices are gone')
  changed.close()
  assert.deepEqual([...store.kept.keys()], [], 'nor is anything of it kept again at the close')
  const next = new RangedVideo({}, path, server(object(), { version: () => 'v2' }).fetch, store, () => {})
  await next.start(); assert.ok((await next.finish()).equals(object())); next.close()
})

test('an object that changes while it plays is refused, not mixed', async () => {
  let version = 'v1'
  const video = new RangedVideo({}, path, server(object(), { version: () => version }).fetch, memory(), () => {})
  await video.start()
  version = 'v2'
  await assert.rejects(video.part(3), RangedVideoFailure)
  video.close()
})

test('two places reading the same range of the same video share one request (B560)', async () => {
  const bytes = object(), net = server(bytes), account = {}
  const one = new RangedVideo(account, path, net.fetch, memory(), () => {}), two = new RangedVideo(account, path, net.fetch, memory(), () => {})
  await one.start(); await two.start()
  const before = net.asked.length
  const [a, b] = await Promise.all([one.part(7), two.part(7)])
  assert.ok(a.equals(b))
  assert.equal(net.asked.filter(([start]) => start === 7 * partBytes).length, 1)
  assert.equal(net.asked.length - before, 1)
  one.close(); two.close()
})

test('an ordinary chat or inquiry video streams; a round one, a photo or a hidden one does not', () => {
  const doc = (fields: Record<string, unknown>) => ({ name: 'projects/p/databases/(default)/documents/chats/c1/messages/m1', fields: { type: { stringValue: 'video' }, ...fields } }) as never
  const at = (name: string) => ({ stringValue: `gs://talky-a38c3.firebasestorage.app/${name}` })
  assert.equal(mediaResources(doc({ text: at('chat_videos/c1/m1.mp4') }), 'c1', 'video', false)[0]?.streamable, true)
  assert.equal(mediaResources(doc({ text: at('chat_videos/c1/m1.mp4'), isCircleVideo: { booleanValue: true } }), 'c1', 'video', false)[0]?.streamable, true, '#631: a round one plays as it comes too')
  assert.equal(mediaResources(doc({ text: at('chat_videos/c1/m1.mp4'), thumbnailUrl: { stringValue: '__blind__' } }), 'c1', 'video', false)[0]?.streamable, undefined)
  assert.equal(mediaResources(doc({ mediaUrl: at('chat_media/c1/m1.jpg'), type: { stringValue: 'image' } }), 'c1', 'image', false)[0]?.streamable, undefined)
  assert.equal(mediaResources(doc({ text: at('inquiry_videos/q1/m1.mp4') }), 'q1', 'video', false, 'inquiry')[0]?.streamable, true)
})

// B371 (joint 11-09 ②): a seek moves the line — tdesktop Reader::checkLoadWillBeFirst → PriorityQueue::resetPriorities.
test('after a seek the new position and its 8 MiB ahead are asked before what was waiting for the old one', async () => {
  const bytes = object(), net = server(bytes)
  const video = new RangedVideo({}, path, net.fetch, memory(), () => {})
  await video.start()
  const before = net.asked.length
  // Playing from the start: parts 1–8 are asked ahead, two go out and the rest wait.
  const opening = video.response(new Request('morse://app/__media/x', { headers: { Range: `bytes=0-${partBytes - 1}` } }))
  await body(opening)
  // The viewer jumps near the end before the old ahead parts are out.
  const seek = 15 * partBytes
  const jumped = await body(video.response(new Request('morse://app/__media/x', { headers: { Range: `bytes=${seek}-${seek + partBytes - 1}` } })))
  assert.ok(jumped.equals(bytes.subarray(seek, seek + partBytes)))
  await settle(net)
  const order = net.asked.slice(before).map(([start]) => start / partBytes)
  // Before: 1,2,15,3,4,5,6,7,16,… — the old position's waiting parts went first. Now 16–20 come before 5–7; nothing sent is cancelled.
  assert.ok(order.indexOf(15) < order.indexOf(3), order.join(','))
  for (const index of [16, 17, 18, 19, 20]) assert.ok(order.indexOf(index) >= 0 && order.indexOf(index) < order.indexOf(5), order.join(','))
  assert.equal(new Set(order).size, order.length, 'no part asked twice')
  video.close()
})

// Three apps alike (review 11-09 10:0x): a chat or inquiry video's range read asks again on a dropped line, a stall or
// 429/5xx, and ends at once on a refusal (range-retry.ts, shared with granted-range.ts).
test('a chat video range read is asked again after a dropped line or 503, and ends at once on 404 or a second 401', async () => {
  const { storageRange, MediaFailure } = await import('../../src/main/media/download-media')
  const credentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) } as never
  const bytes = object(), original = globalThis.fetch
  const serve = (script: (string | number)[]) => {
    const log: string[] = []
    globalThis.fetch = (async (_input: string | URL, init?: RequestInit) => {
      const step = script.shift() ?? 206, range = new Headers(init?.headers).get('range') ?? ''
      log.push(String(step))
      if (step === 'drop') throw new TypeError('fetch failed')
      if (step !== 206) return new Response('no', { status: Number(step) })
      const m = /^bytes=(\d+)-(\d+)$/.exec(range)!, start = Number(m[1]), end = Number(m[2])
      return new Response(new Uint8Array(bytes.subarray(start, end + 1)), { status: 206, headers: { 'content-range': `bytes ${start}-${end}/${bytes.length}`, etag: 'v1' } })
    }) as typeof fetch
    return log
  }
  const quick = [5, 5, 5], range = () => storageRange(credentials, 'chat_videos/c1/m1.mp4', quick)(0, partBytes - 1, new AbortController().signal)
  try {
    let log = serve(['drop', 503, 206])
    assert.equal((await range()).status, 206); assert.deepEqual(log, ['drop', '503', '206'])
    log = serve([404])
    await assert.rejects(range(), MediaFailure); assert.deepEqual(log, ['404'])
    log = serve([401, 401])
    await assert.rejects(range(), MediaFailure); assert.deepEqual(log, ['401', '401'])
    log = serve(['drop', 'drop', 'drop', 'drop', 'drop'])
    await assert.rejects(range(), TypeError); assert.equal(log.length, 4, 'the first try and three more')
  } finally { globalThis.fetch = original }
})
