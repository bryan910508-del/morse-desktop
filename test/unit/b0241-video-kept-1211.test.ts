import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import './electron-stub'
import { MediaCache, registerMediaCache } from '../../src/main/accounts/media-cache'
import { MediaSession } from '../../src/main/media/media-session'
import { keptBytes, keptWhole, partBytes, RangedVideo, runParts, type RangeFetch, wholeInMemory } from '../../src/main/media/ranged-video'
import { VideosAhead } from '../../src/main/media/videos-ahead'
import { openEncryptedDatabase } from '../../src/main/storage/encrypted-database'
import { MediaCacheStore } from '../../src/main/storage/media-cache-table'

// #1211 (user 12-28): a received video was loaded anew at each press, and took long to save.
const film = (parts: number): Buffer => { const bytes = Buffer.alloc(Math.round(parts * partBytes)); for (let i = 0; i < bytes.length; i += 4096) bytes.writeUInt32BE(i, i); bytes.write('ftypisom', 4, 'latin1'); return bytes }
const memory = () => {
  const kept = new Map<string, Buffer>()
  return { kept, has: async (path: string) => kept.has(path), read: async (path: string) => kept.has(path) ? Buffer.from(kept.get(path)!) : null,
    write: (path: string, bytes: Buffer) => { kept.set(path, Buffer.from(bytes)) }, delete: (paths: string[]) => { for (const path of paths) kept.delete(path) } }
}
const server = (bytes: Buffer, wait = 1) => {
  const asked: [number, number][] = [], state = { version: 'v1', broken: false, live: 0, most: 0 }
  const range: RangeFetch = async (start, end, signal) => {
    asked.push([start / partBytes, Math.ceil((end + 1) / partBytes) - 1]); state.live++; state.most = Math.max(state.most, state.live)
    try {
      await new Promise(go => setTimeout(go, wait)); signal.throwIfAborted(); if (state.broken) throw new TypeError('fetch failed')
      return { status: 206, bytes: Buffer.from(bytes.subarray(start, end + 1)), total: bytes.length, version: state.version }
    } finally { state.live-- }
  }
  return { asked, state, range }
}
const until = async (done: () => boolean | Promise<boolean>): Promise<void> => { const end = Date.now() + 10000; while (!await done()) { assert.ok(Date.now() < end); await new Promise(go => setTimeout(go, 3)) } }
const quiet = (): Promise<void> => new Promise(go => setTimeout(go, 40))
const watch = async (net: ReturnType<typeof server>, store: ReturnType<typeof memory>, parts: number): Promise<void> => {
  const video = new RangedVideo({}, 'a', net.range, store, () => {}); assert.equal(await video.start(), 'stream')
  for (let i = 0; i < parts; i++) await video.part(i)
  video.close(); await quiet()
}

test('pressed again, what is here plays with nothing asked of the server; what is missing is asked as it is reached', async () => {
  const bytes = film(12.5), net = server(bytes), store = memory(); await watch(net, store, 6); net.asked.length = 0
  const again = new RangedVideo({}, 'a', net.range, store, () => {})
  assert.equal(await again.start(), 'stream'); assert.equal(again.total, bytes.length); assert.equal(again.complete, false)
  for (let i = 0; i < 6; i++) assert.ok((await again.part(i)).equals(bytes.subarray(i * partBytes, (i + 1) * partBytes)))
  assert.deepEqual(net.asked, []); await again.part(6); assert.deepEqual(net.asked, [[6, 6]]); again.close()
  const small = new RangedVideo({}, 'a', net.range, store, () => {}); net.asked.length = 0
  assert.equal(await small.start(total => total < 5), 'whole', 'one over the caller\'s limit does not play here'); assert.deepEqual(net.asked, []); small.close()
})
test('read to its end it comes in runs, two at a time, and only what is missing; the parts are the object\'s, byte for byte', async () => {
  const bytes = film(20.3), net = server(bytes, 5), store = memory(); await watch(net, store, 3); net.asked.length = 0; net.state.most = 0
  const video = new RangedVideo({}, 'a', net.range, store, () => {}); await video.start(); assert.ok((await video.finish()).equals(bytes))
  const parts = net.asked.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => from + i))
  assert.deepEqual([...parts].sort((a, b) => a - b), Array.from({ length: 18 }, (_, i) => i + 3)); assert.ok(net.asked.length <= 6 && net.asked.every(([from, to]) => to - from < runParts)); assert.ok(net.state.most <= 2)
  assert.deepEqual([...store.kept.keys()], ['a']); video.close()
})
test('a large one, whole on the disk, opens and is saved without the server, and is never one row there', async () => {
  const bytes = film(wholeInMemory / partBytes + 5.5), net = server(bytes, 0), store = memory()
  const video = new RangedVideo({}, 'a', net.range, store, () => {}); await video.start(); await video.fill(); video.close(); assert.ok(await keptWhole(store, 'a')); net.asked.length = 0
  const again = new RangedVideo({}, 'a', net.range, store, () => {}); await again.start(); assert.equal(again.complete, true); assert.ok((await again.finish()).equals(bytes)); again.close()
  assert.ok((await keptBytes(store, 'a'))!.equals(bytes)); assert.equal(store.kept.has('a'), false); assert.deepEqual(net.asked, [])
  store.kept.delete([...store.kept.keys()].find(key => key.endsWith('/s2'))!)
  assert.equal(await keptBytes(store, 'a'), null, 'a piece the cache let go of is not made up')
  const mended = new RangedVideo({}, 'a', net.range, store, () => {}); await mended.start(); assert.ok((await mended.finish()).equals(bytes)); assert.ok(net.asked.length > 0 && net.asked.every(([from, to]) => from >= 16 && to <= 23)); mended.close()
})
test('closed half-way, an opened video goes on to its end behind: before what is only on screen, one at a time, not under a viewer or the lock, and again when the line is back', async () => {
  const a = server(film(6), 4), b = server(film(5), 4), shown = server(film(2), 4), store = memory(), ahead = new VideosAhead({}, store)
  ahead.hold(true); ahead.toEnd('a', () => ({ path: 'a', range: a.range })); ahead.toEnd('b', () => ({ path: 'b', range: b.range })); ahead.show('s', () => ({ path: 's', range: shown.range }), () => 8 * partBytes)
  await quiet(); assert.equal(a.asked.length + b.asked.length + shown.asked.length, 0, 'under a viewer nothing comes')
  ahead.lock(true); ahead.hold(false); await quiet(); assert.equal(b.asked.length, 0, 'nor under the lock')
  ahead.lock(false); await until(() => b.asked.length > 0); assert.equal(a.asked.length, 0, 'the last closed first, alone')
  ahead.clear(); await until(() => store.kept.has('b') && store.kept.has('a')); assert.ok(!store.kept.has('s'), 'leaving the room stops what was only on screen')
  const late = server(film(4), 1); late.state.broken = true; ahead.toEnd('l', () => ({ path: 'l', range: late.range })); await quiet(); const tries = late.asked.length; await quiet(); assert.equal(late.asked.length, tries, 'a dead line is not asked over and over')
  late.state.broken = false; ahead.again(); await until(() => store.kept.has('l')); ahead.close()
})
test('the same video on screen and closed half-way is read by one of the two', async () => {
  const net = server(film(7), 3), store = memory(), ahead = new VideosAhead({}, store)
  ahead.show('s', () => ({ path: 'a', range: net.range }), () => 8 * partBytes); ahead.toEnd('a', () => ({ path: 'a', range: net.range })); await until(() => store.kept.has('a')); await quiet()
  const parts = net.asked.filter(([from, to]) => to > from || from > 0).flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => from + i)); assert.equal(new Set(parts).size, parts.length); ahead.close()
})
test('the viewer hands over what it had not read, and only that: not a video all here, one no longer in its message, or a one-time view', async () => {
  const signal = new AbortController().signal, bytes = film(9), store = memory(), rest: string[] = []
  const credentials = { signal, authorize: async () => ({ idToken: 'i', appCheckToken: 'c' }) }; registerMediaCache(credentials, store as never)
  const real = globalThis.fetch; let gone = false, blind = false
  globalThis.fetch = (async (_url: string, init: { headers: Record<string, string> }) => { const [, from, to] = /bytes=(\d+)-(\d+)/.exec(init.headers.Range!)!; const part = bytes.subarray(Number(from), Number(to) + 1); return new Response(new Uint8Array(part), { status: 206, headers: { 'content-range': `bytes ${from}-${Number(from) + part.length - 1}/${bytes.length}`, etag: 'v1' } }) }) as never
  try {
    const session = new MediaSession(credentials as never, (_chat, request) => gone ? null : { path: `chat_videos/c1/${request.messageId}.mp4`, streamable: true, summary: { kind: 'video', available: true, name: 'v', ...(blind ? { blind: true } : {}) } } as never, () => {}, () => true, (_chat, request) => { rest.push(request.messageId) })
    const request = (messageId: string) => ({ requestId: `r-${messageId}`, messageId, version: '1', index: 0 })
    await session.open('c1', request('m1')); session.clear(); assert.deepEqual(rest, ['m1'])
    await session.open('c1', request('m2')); gone = true; session.prune(); gone = false; assert.deepEqual(rest, ['m1'])
    await session.open('c1', request('m3')); assert.equal(await session.save('r-m3', async () => null), false); session.clear(); assert.deepEqual(rest, ['m1'])
    blind = true; await session.open('c1', request('m4')).catch(() => {}); session.clear(); assert.deepEqual(rest, ['m1'])
  } finally { globalThis.fetch = real }
})
test('the cache answers its size, its times and its types from an index, never through the bytes; one made before gets it', () => {
  const directory = mkdtempSync(join(tmpdir(), 'morse-1211-')), file = join(directory, 'media.sqlite'), key = randomBytes(32).toString('hex')
  try {
    const old = openEncryptedDatabase(file, key); old.exec('CREATE TABLE media_files (key TEXT PRIMARY KEY, data BLOB NOT NULL, size INTEGER NOT NULL, used_at INTEGER NOT NULL); CREATE INDEX media_files_used ON media_files(used_at)')
    old.prepare('INSERT INTO media_files VALUES(?,?,?,?)').run(MediaCache.key('x'), Buffer.alloc(9), 9, Date.now()); old.close()
    const store = new MediaCacheStore(file, key); assert.equal(store.execute({ kind: 'media-cache-has', key: MediaCache.key('x') }), true); assert.equal(store.execute({ kind: 'media-cache-has', key: MediaCache.key('y') }), false)
    store.execute({ kind: 'media-cache-write', key: MediaCache.key('v'), data: Buffer.alloc(5), type: 'video' }); assert.deepEqual(store.execute({ kind: 'media-cache-usage-types' }), { other: 9, video: 5 })
    store.execute({ kind: 'media-cache-clear-type', type: 'video' }); assert.equal(store.execute({ kind: 'media-cache-usage' }), 9); store.close()
    const db: Database.Database = openEncryptedDatabase(file, key), plan = (sql: string): string => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map(row => row.detail).join()
    for (const sql of ['SELECT COALESCE(SUM(size),0) AS bytes, COUNT(*) AS count FROM media_files', 'SELECT key, size FROM media_files ORDER BY used_at, key LIMIT 64', 'SELECT type, SUM(size) AS bytes FROM media_files GROUP BY type']) { assert.match(plan(sql), /COVERING INDEX media_files_kept/); assert.ok(readFileSync('src/main/storage/media-cache-table.ts', 'utf8').includes(sql), sql) }
    db.close()
  } finally { rmSync(directory, { recursive: true, force: true }) }
  assert.match(readFileSync('src/main/storage/userpic-cache-table.ts', 'utf8'), /userpics_kept ON userpics\(used_at, key, size\)/)
})
