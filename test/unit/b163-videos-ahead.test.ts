import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { MediaCache } from '../../src/main/accounts/media-cache'
import { partBytes, RangedVideo, type RangeFetch } from '../../src/main/media/ranged-video'
import { probeBytes, VideosAhead, videosAtOnce, wholeInMemory, type AheadVideo } from '../../src/main/media/videos-ahead'
import { MediaCacheStore, type MediaCacheCommand } from '../../src/main/storage/media-cache-table'
import { autoDownloadFromPhotos, autoDownloadVideoBytes, migrateAutoDownload } from '../../src/shared/auto-download'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'

// #163 (user 12-21: «텔레그램은 보이는 사진 · 동영상이 자동으로 받아지는데 우리는 왜 눌러야 하나»), contracts/auto-download.md §3 · §7.
const mb = 1024 * 1024
function film(size: number, brand = 'ftyp'): Buffer {
  const bytes = Buffer.alloc(size, 7); bytes.writeUInt32BE(32, 0); bytes.write(brand, 4, 'latin1'); bytes.write('isom', 8, 'latin1'); return bytes
}
// A server holding videos; `gate` keeps every answer until it is opened.
function server(videos: Record<string, Buffer>, wait = 1) {
  const asked: { path: string; start: number; end: number }[] = [], live = new Set<string>()
  let most = 0, broken = false
  const at = (path: string): AheadVideo => ({ path, range: (async (start, end, signal) => {
    asked.push({ path, start, end }); live.add(path); most = Math.max(most, live.size)
    try {
      await new Promise((go, no) => { const timer = setTimeout(go, wait); signal.addEventListener('abort', () => { clearTimeout(timer); no(new Error('aborted')) }, { once: true }) })
      if (broken) throw new TypeError('fetch failed')
      const bytes = videos[path]!
      return { status: 206, bytes: Buffer.from(bytes.subarray(start, Math.min(end + 1, bytes.length))), total: bytes.length, version: 'v1' }
    } finally { live.delete(path) }
  }) as RangeFetch })
  return { asked, at, most: () => most, bytes: () => asked.reduce((sum, item) => sum + Math.min(item.end + 1, videos[item.path]!.length) - item.start, 0), breakLine: (value: boolean) => { broken = value } }
}
function memory() {
  const kept = new Map<string, Buffer>()
  return { kept, has: async (path: string) => kept.has(path), read: async (path: string) => kept.has(path) ? Buffer.from(kept.get(path)!) : null,
    write: (path: string, bytes: Buffer) => { kept.set(path, Buffer.from(bytes)) }, delete: (paths: string[]) => { for (const path of paths) kept.delete(path) } }
}
async function until(done: () => boolean): Promise<void> { for (let i = 0; i < 2000 && !done(); i++) await new Promise(go => setTimeout(go, 2)); assert.ok(done()) }
const quiet = (ms = 40): Promise<void> => new Promise(go => setTimeout(go, ms))

test('#163-1: a video on screen under the limit is kept whole before it is pressed; opening it then asks the server for nothing but what opening always asks', async () => {
  const bytes = film(3 * mb + 77), net = server({ a: bytes }), cache = memory(), ahead = new VideosAhead({}, cache)
  ahead.show('1', () => net.at('a'), () => 8 * mb)
  await until(() => cache.kept.has('a'))
  assert.ok(cache.kept.get('a')!.equals(bytes))
  assert.deepEqual([...cache.kept.keys()], ['a'], 'no slices left beside it')
  const before = net.asked.length
  ahead.hide('1'); ahead.show('1', () => net.at('a'), () => 8 * mb); await quiet()
  assert.equal(net.asked.length, before, 'shown again: it is here')
  ahead.close()
})

test('#163-2: a video over the limit costs its first 1 KiB, once; the limit raised, it comes', async () => {
  const net = server({ big: film(9 * mb) }), cache = memory(), ahead = new VideosAhead({}, cache)
  let limit = 8 * mb
  const show = (): void => ahead.show('1', () => net.at('big'), () => limit)
  show(); await until(() => net.asked.length === 1); await quiet()
  ahead.hide('1'); show(); await quiet()
  assert.equal(net.bytes(), probeBytes); assert.equal(cache.kept.size, 0)
  limit = 20 * mb; show(); await until(() => cache.kept.has('big'))
  ahead.close()
})

test('#163-3: «받지 않음», a place main will not open, and a file that cannot be read in ranges fetch nothing', async () => {
  const net = server({ a: film(mb), b: film(mb, 'mdat') }), cache = memory(), ahead = new VideosAhead({}, cache)
  ahead.show('off', () => net.at('a'), () => 0); ahead.show('gone', () => null, () => 8 * mb); await quiet()
  assert.equal(net.asked.length, 0)
  ahead.show('other', () => net.at('b'), () => 8 * mb); await until(() => net.asked.length === 1); await quiet()
  assert.equal(net.bytes(), probeBytes); assert.equal(cache.kept.size, 0)
  ahead.close()
})

test('#163-4: two at a time, the last shown first; one that left the screen stops, and shown again goes on from what came', async () => {
  const names = ['a', 'b', 'c', 'd', 'e'], net = server(Object.fromEntries(names.map(name => [name, film(2 * mb)])), 3), cache = memory(), ahead = new VideosAhead({}, cache)
  for (const name of names) ahead.show(name, () => net.at(name), () => 8 * mb)
  await until(() => names.every(name => cache.kept.has(name)))
  assert.ok(net.most() <= videosAtOnce, `${net.most()} at once`)
  const order = [...new Set(net.asked.map(item => item.path))]
  assert.deepEqual(order.slice(2), ['e', 'd', 'c'], 'after the two that had begun, the newest on screen')
  const slow = server({ long: film(10 * mb) }, 5), two = new VideosAhead({}, memory()), store = memory(), three = new VideosAhead({}, store)
  two.close(); three.show('1', () => slow.at('long'), () => 20 * mb)
  await until(() => slow.asked.length >= 5); three.hide('1'); await quiet()
  const sent = slow.asked.length; await quiet(); assert.equal(slow.asked.length, sent, 'nothing more is asked')
  three.show('1', () => slow.at('long'), () => 20 * mb); await until(() => store.kept.has('long'))
  assert.ok(slow.asked.length - sent < 10, `went on: ${slow.asked.length - sent} more`)
  ahead.close(); three.close()
})

test('#163-5: while the person has an attachment open nothing is fetched ahead; closed, it goes on', async () => {
  const net = server({ a: film(4 * mb), b: film(mb) }, 5), cache = memory(), ahead = new VideosAhead({}, cache)
  ahead.show('a', () => net.at('a'), () => 8 * mb); await until(() => net.asked.length >= 2)
  ahead.hold(true); await quiet(); const sent = net.asked.length
  ahead.show('b', () => net.at('b'), () => 8 * mb); await quiet(); assert.equal(net.asked.length, sent)
  ahead.hold(false); await until(() => cache.kept.has('a') && cache.kept.has('b'))
  ahead.close()
})

test('#163-6: a dropped line leaves it for the next showing, not to be asked over and over; closing stops everything', async () => {
  const net = server({ a: film(mb) }), cache = memory(), ahead = new VideosAhead({}, cache)
  net.breakLine(true); ahead.show('1', () => net.at('a'), () => 8 * mb); await quiet(); assert.equal(net.asked.length, 1)
  net.breakLine(false); ahead.show('1', () => net.at('a'), () => 8 * mb); await until(() => cache.kept.has('a'))
  ahead.close(); const sent = net.asked.length; ahead.show('2', () => net.at('a'), () => 8 * mb); await quiet(); assert.equal(net.asked.length, sent)
})

test('#163-7: a large video is never put together in memory: it stays in its slices, and opens from them', async () => {
  const size = wholeInMemory + 3 * mb + 5, bytes = film(size), net = server({ big: bytes }, 0), cache = memory(), ahead = new VideosAhead({}, cache)
  let largest = 0; const write = cache.write; cache.write = (path, data) => { largest = Math.max(largest, data.length); write(path, data) }
  ahead.show('1', () => net.at('big'), () => 50 * mb)
  await until(() => { const meta = cache.kept.get('big#b371/meta'); return Boolean(meta) && JSON.parse(meta!.toString()).parts.length === Math.ceil(size / partBytes) }); await quiet()
  assert.ok(largest <= 8 * mb + 1 && !cache.kept.has('big'))
  const sent = net.asked.length; ahead.hide('1'); ahead.show('1', () => net.at('big'), () => 50 * mb); await quiet()
  assert.equal(net.asked.length, sent, 'it is here: nothing is asked')
  const video = new RangedVideo({}, 'big', net.at('big').range, cache, () => {})
  assert.equal(await video.start(), 'stream'); assert.ok((await video.finish()).equals(bytes))
  assert.equal(net.asked.length, sent + 1, 'opening asks its first part only'); video.close(); ahead.close()
})

test('#163-8: the cache keeps its own limit however many videos are fetched ahead, the oldest going first', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'morse-ahead-')); let now = 1_000
  const store = new MediaCacheStore(join(directory, 'media.sqlite'), randomBytes(32).toString('hex'), () => now++, { bytes: 5 * mb, entries: 100, age: 1e9 })
  try {
    const cache = new MediaCache(async <T,>(command: MediaCacheCommand) => store.execute(command) as T)
    const names = ['a', 'b', 'c', 'd', 'e'], net = server(Object.fromEntries(names.map(name => [name, film(2 * mb)]))), ahead = new VideosAhead({}, cache)
    for (const name of names) {
      ahead.show(name, () => net.at(name), () => 8 * mb)
      for (let i = 0; i < 500 && !await cache.has(name); i++) await quiet(2)
      assert.ok(await cache.has(name)); assert.ok(await cache.usage() <= 5 * mb)
    }
    assert.equal(await cache.has('a'), false); ahead.close()
  } finally { store.close(); rmSync(directory, { recursive: true, force: true }) }
})

// The March merge (review 12-23 ②): the setting is contracts/auto-download.md's; the 12-21 values are its defaults, and the
// sizes 2-18 kept (autoDownloadVideos) are carried into it.
test('#163-9: the setting — people and groups 8 MB, channels off; the sizes kept before are carried over, and one who had turned photos off gets no videos either', () => {
  const all = (settings: Parameters<typeof autoDownloadVideoBytes>[0]): number[] => (['user', 'group', 'channel'] as const).map(source => autoDownloadVideoBytes(settings, source))
  assert.deepEqual(all(defaultPreferences.autoDownload), [8 * mb, 8 * mb, 0])
  const photos = { user: 8 * mb, group: 8 * mb, channel: 8 * mb }
  assert.deepEqual(all(autoDownloadFromPhotos(photos, { user: 8 * mb, group: 8 * mb, channel: 0 })), [8 * mb, 8 * mb, 0])
  assert.deepEqual(all(autoDownloadFromPhotos(photos, { user: 200 * mb, group: 0, channel: 20 * mb })), [20 * mb, 0, 20 * mb], 'one bar now: the smallest chosen, never more than was')
  assert.deepEqual(all(autoDownloadFromPhotos(photos, { user: 0, group: 0, channel: 0 })), [0, 0, 0])
  assert.deepEqual(all(autoDownloadFromPhotos({ user: 0, group: 8 * mb, channel: 8 * mb })), [0, 8 * mb, 0], 'no video setting yet: off where photos were')
  for (const value of [{ user: -5, group: 0, channel: 0 }, { user: 0 }, 'off', true, null]) assert.throws(() => autoDownloadFromPhotos(photos, value), /자동 미디어 다운로드/)
  const moved = migrateAutoDownload({ theme: 'dark', autoDownloadPhotos: photos, autoDownloadVideos: { user: 50 * mb, group: 50 * mb, channel: 0 } })
  assert.deepEqual(Object.keys(moved).sort(), ['autoDownload', 'theme'], 'the old keys go')
  assert.deepEqual(all(moved.autoDownload as never), [50 * mb, 50 * mb, 0])
  assert.deepEqual(all(preferencePatch({ autoDownloadPhotos: photos, autoDownloadVideos: { user: 20 * mb, group: 0, channel: 0 } }).autoDownload!), [20 * mb, 0, 0])
  assert.match(readFileSync('src/main/platform/settings.ts', 'utf8'), /migrateAutoDownload\(migrateCloseToTray\(/)
})

test('#163-10: a one-time view, a round video and the shared media grid are left alone; locking, leaving the room and closing stop it', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(session, /resource\.streamable && resource\.summary\.available && !resource\.summary\.blind/)
  assert.match(message, /useVideoShown\(tile, part\.kind === 'video' && part\.available && !part\.blind && !grid/)
  assert.match(session, /if \(locked\) \{[^}]*this\.videosAhead\.clear\(\)/); assert.match(session, /this\.videosAhead\.close\(\)\n\s+await this\.media\.close\(\)/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /videoShown\(identifier\(chatId\), mediaRequest\(request\), shown === true && !screenLocked\)/)
})
