import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { MediaCacheStore, type MediaCacheCommand } from '../../src/main/storage/media-cache-table'
import { MediaCache, registerMediaCache } from '../../src/main/accounts/media-cache'
import { SavedFiles } from '../../src/main/media/saved-files'
import { MediaSession } from '../../src/main/media/media-session'
import { OpenedFiles } from '../../src/main/media/opened-files'
import type { MediaResource } from '../../src/main/media/media-document'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { viewerMenu } from '../../src/renderer/src/media/viewer-menu'

// #509 (user, 0.241.61): a photo saved said «파일을 저장했습니다.» and no more. tdesktop's line opens the folder with the file picked
// (media_view_overlay_widget.cpp:3565 · :3140 showSaveMsgFile).
const picture = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(40)])
const movie = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(40)])
async function kept(resource: MediaResource, bytes: Buffer) {
  const root = mkdtempSync(join(tmpdir(), 'morse-b509-')), store = new MediaCacheStore(join(root, 'media.sqlite'), randomBytes(32).toString('hex'))
  const cache = new MediaCache(async command => store.execute(command as MediaCacheCommand) as never)
  cache.write(resource.path!, bytes); for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve))
  const credentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('no network') } } as unknown as ReadCredentials
  registerMediaCache(credentials, cache)
  return { root, credentials, done: () => { store.close(); rmSync(root, { recursive: true, force: true }) } }
}
const photo: MediaResource = { path: 'chat_images/c1/p1.png', summary: { index: 0, kind: 'image', name: '사진', available: true, blind: false } }
const clip: MediaResource = { path: 'chat_videos/c1/v1.mp4', summary: { index: 0, kind: 'video', name: '동영상', available: true, blind: false } }

// The March merge (review 12-23 ③): the way to a saved file is gaps-21's one token, held by main (saved-files.ts).
test('#509: a saved photo is found where it was saved, also after its viewer closed; moved away, it says so', async () => {
  const h = await kept(photo, picture)
  try {
    const media = new MediaSession(h.credentials, () => photo, () => {}), saved = new SavedFiles(), to = join(h.root, 'saved.png'), shown: string[] = []
    await media.open('c1', { requestId: 'r1', messageId: 'm1', version: '1:0', index: 0 })
    assert.equal(await media.save('r1', async () => null), false)
    assert.equal(await media.save('r1', async () => to), true)
    const token = saved.remember(to)
    media.clear('r1')
    assert.equal(saved.show(token, path => { shown.push(path) }), true); assert.deepEqual(shown, [to])
    assert.equal(saved.show(token, path => { shown.push(path) }), true, 'the menu and the toast may both be pressed')
    renameSync(to, join(h.root, 'elsewhere.png'))
    assert.equal(saved.show(token, () => assert.fail('nothing to show')), false)
    await media.close()
  } finally { h.done() }
})

test('#509: the viewer\'s menu has «폴더에서 보기» for a photo saved from it, and not before', () => {
  const base = { confirmed: true, presentation: 'image' as const, ready: true, copyProtected: false, forwardable: true, removable: false, fileHere: false }
  assert.ok(!viewerMenu(base).includes('폴더에서 보기'))
  assert.deepEqual(viewerMenu({ ...base, savedHere: true }), ['대화에서 보기', '폴더에서 보기', '복사', '전달', '다른 이름으로 저장…'])
  assert.ok(!viewerMenu({ ...base, savedHere: true, copyProtected: true }).includes('폴더에서 보기'))
})

test('#509: a video\'s «폴더에서 보기» shows it as a file with an extension; it is still not opened as a file', async () => {
  const h = await kept(clip, movie)
  try {
    const shown: string[] = [], request = { requestId: 'r1', messageId: 'm1', version: '1:0', index: 0 }
    const files = new OpenedFiles(h.credentials, () => clip, join(h.root, 'opened'), () => {}, { open: async () => '', show: path => { shown.push(path) }, confirm: async () => true })
    await files.show('c1', request)
    assert.equal(basename(shown[0]!), '동영상.mp4'); assert.ok(existsSync(shown[0]!))
    await assert.rejects(files.open('c1', request))
  } finally { h.done() }
})

test('#509: every «파일을 저장했습니다.» of a chat\'s media carries the way to it, and the path stays in the main process', () => {
  for (const file of ['media/media-viewer.tsx', 'history/history-widget.tsx']) {
    const source = readFileSync(`src/renderer/src/${file}`, 'utf8')
    assert.match(source, /savedToast\((saved|token)\)/); assert.doesNotMatch(source, /tr\('파일을 저장했습니다\.'\)/)
  }
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /savedFiles\.show\(token, path => shell\.showItemInFolder\(path\)\)/)
})
