import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { cacheTypeOf, mediaCacheTypes } from '../../src/shared/cache-types'
import { MediaCacheStore } from '../../src/main/storage/media-cache-table'
import { MediaCache } from '../../src/main/accounts/media-cache'

// #161 stage 2 (review 12-03 12:1x ⑥; plan reports/desktop/2026-12-03-plan-161-stage2-desktop.md): tdesktop's local storage
// box shows and clears the cache by type (settings_local_storage.cpp:1911-1918) while its size and time stay one. Each
// cached object now keeps its type; the usage is told per type and one type is cleared alone; older rows count as «other».
test('K-1 the types, and an attachment\'s kind as one', () => {
  assert.deepEqual(mediaCacheTypes, ['photo', 'video', 'voice', 'file', 'sticker', 'channel', 'story', 'other'])
  assert.equal(cacheTypeOf('image'), 'photo')
  assert.equal(cacheTypeOf('video'), 'video')
  assert.equal(cacheTypeOf('voice'), 'voice')
  assert.equal(cacheTypeOf('file'), 'file')
  assert.equal(cacheTypeOf('sticker'), 'sticker')
  assert.equal(cacheTypeOf(undefined), 'other')
  assert.equal(cacheTypeOf('poll'), 'other')
})

test('K-2 the store keeps the type: usage per type, one type cleared alone, the rest kept', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'morse-cache-types-'))
  try {
    const store = new MediaCacheStore(join(folder, 'media.db'), randomBytes(32).toString('hex'))
    const cache = new MediaCache(command => Promise.resolve(store.execute(command)) as never)
    cache.write('a/photo.jpg', Buffer.alloc(100, 1), 'photo')
    cache.write('a/clip.mp4', Buffer.alloc(300, 2), 'video')
    cache.write('a/old.bin', Buffer.alloc(50, 3))
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.deepEqual(await cache.usageByType(), { photo: 100, video: 300, other: 50 })
    await cache.clearType('video')
    assert.deepEqual(await cache.usageByType(), { photo: 100, other: 50 })
    assert.equal((await cache.read('a/photo.jpg'))?.length, 100)
    assert.equal(await cache.read('a/clip.mp4'), null)
    assert.throws(() => store.execute({ kind: 'media-cache-clear-type', type: 'everything' } as never))
    store.close()
  } finally { await rm(folder, { recursive: true, force: true }) }
})

test('K-3 wired: the writers name their type; the IPC and the box', () => {
  const read = (path: string) => readFileSync(path, 'utf8')
  assert.match(read('src/main/media/media-session.ts'), /writeOnce\(cache, path, bytes, cacheTypeOf\(owner\.resource\.summary\.kind\)\)/)
  assert.match(read('src/main/media/opened-files.ts'), /writeOnce\(cache, path, bytes, 'file'\)/)
  assert.match(read('src/main/media/photo-previews.ts'), /writeOnce\(this\.cache, resource\.path, bytes, 'photo'\)/)
  assert.match(read('src/main/accounts/channel-post-media.ts'), /writeOnce\(cache, media\.path, downloaded, 'channel'\)/)
  assert.match(read('src/main/accounts/channel-post-pictures.ts'), /writeOnce\(cache, object, bytes, 'channel'\)/)
  assert.match(read('src/main/media/ranged-video.ts'), /this\.store\?\.write\(this\.path, whole, 'video'\)/)
  const main = read('src/main/index.ts')
  assert.match(main, /handle\('cache-usage-types', async \(\) => \{/)
  assert.match(main, /handle\('clear-cache-type', async type => \{\n\s+if \(screenLocked\)/)
  // Rehearsal -5 security pass P3: «파일» takes the opened plain copies too; picture types the memory held.
  assert.match(main, /type === 'file' \? \(await Promise\.all\(accounts\.all\.map\(session => session\.files\.clear\(\)\)\)\)/)
  // #587: how many of them the person had changed, and so went to the downloads folder first.
  assert.match(read('src/renderer/src/settings/settings-box.tsx'), /const kept = await window\.morse\.clearCacheType\(type\); if \(kept > 0\) controller\.toast\(changedFilesKept\(kept\)\)/)
  assert.match(main, /for \(const session of accounts\.all\) session\.clearMediaCaches\(\)\n\s+return kept/)
  // The box is handed the old «모두 정리» and a re-count (the fix's shape).
  assert.match(read('src/renderer/src/settings/settings-box.tsx'), /onClick=\{\(\) => showCacheTypesBox\(/)
})
