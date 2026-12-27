import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AttachmentStaging } from '../../src/main/media/attachment-staging'
import * as uploads from '../../src/shared/uploads'

// P2 gaps-11 #18 (review 12-05 21:5x ④, «정함 — tdesktop 같음 · 서버 0») @42f8a36d4: photos past ten are taken and go as several
// albums of ten, in their order (Ui::GroupRanges, attach_prepare.cpp:31 kMaxAlbumCount · :163-200; the box's blocks of
// MaxAlbumItems, send_files_box.cpp:1368-1393). tdesktop prepares the first ten and holds the rest as their paths until their
// turn (PrepareMediaList files / filesToProcess, storage_media_prepare.cpp:404-410) — here the same: a photo past the tenth is
// read for its preview when asked and for its send on its turn (load), never kept the while. Morse bounds one selection at a
// hundred photos (maxPhotoSelection); with a video among them it stays ten, as before.
const png = (fill: number): Buffer => Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(64, fill)])
const jpeg = (fill: number): Uint8Array => new Uint8Array(Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(40, fill)]))
const read = async (staging: AttachmentStaging, url: string): Promise<number | Buffer> => {
  const path = url.slice('morse://app/__draft-media/'.length)
  const response = staging.response('c1', path, new Request(url.replace('morse://', 'http://')))
  try { return response.status === 200 ? Buffer.from(await response.arrayBuffer()) : response.status } catch { return -1 }
}
async function photos(count: number) {
  const dir = await mkdtemp(join(tmpdir(), 'morse-g11i-'))
  const paths = await Promise.all(Array.from({ length: count }, async (_, n) => { const path = join(dir, `p${n}.png`); await writeFile(path, png(n)); return path }))
  return { dir, paths }
}

test('G11I-1 twenty-three photos are one selection sent as albums of ten, ten and three, each its own message', async () => {
  const limit = (uploads as unknown as Record<string, unknown>).maxPhotoSelection
  assert.equal(limit, 100, 'uploads.ts maxPhotoSelection')
  const { dir, paths } = await photos(23)
  const staging = new AttachmentStaging()
  try {
    const draft = (await staging.pick('c1', 'media', () => true, async () => paths))!
    assert.equal(draft.items.length, 23)
    assert.equal(draft.kind, 'media', 'several messages: the box sends it by sendGroups')
    assert.deepEqual(uploads.sendGroups(draft.items).map(group => group.length), [10, 10, 3])
    const groups = uploads.sendGroups(draft.items), ids = groups.map(group => staging.messageId(draft.id, group))
    assert.equal(new Set(ids).size, 3, 'each album its own message id')
    const dropped = (await new AttachmentStaging().drop('c1', paths, 'media', () => true))!
    assert.equal(dropped.items.length, 23, 'a drop takes them too')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('G11I-2 a photo past the tenth is read from its file when asked, its edit kept through its turn, and the original back on «원래대로»', async () => {
  const { dir, paths } = await photos(12)
  const staging = new AttachmentStaging()
  try {
    const draft = (await staging.pick('c1', 'media', () => true, async () => paths))!
    const eleventh = draft.items[10]!
    assert.deepEqual(await read(staging, eleventh.previewUrl!), png(10), 'its preview, read from the file')
    assert.deepEqual(await read(staging, eleventh.originalUrl!), png(10), 'the editor\'s original too')
    const edited = staging.replaceImage('c1', draft.id, eleventh.id, jpeg(7))
    await staging.load(draft.id, [eleventh.id])
    assert.deepEqual(await read(staging, edited.items[10]!.previewUrl!), Buffer.from(jpeg(7)), 'the turn\'s read does not put the file back over the edit')
    assert.deepEqual(await read(staging, edited.items[10]!.originalUrl!), png(10))
    const restored = staging.restoreImage('c1', draft.id, eleventh.id)
    await staging.load(draft.id, [eleventh.id])
    assert.deepEqual(await read(staging, restored.items[10]!.previewUrl!), png(10), '«원래대로»: the file again')
    await writeFile(paths[11]!, png(99))
    assert.notDeepEqual(await read(staging, draft.items[11]!.previewUrl!), png(99), 'a file changed since the pick gives no picture')
    await assert.rejects(staging.load(draft.id, [draft.items[11]!.id]), /변경/, 'nor is it sent')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('G11I-3 with a video among them, ten as before; the window\'s drop, paste and main take a hundred photos', async () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /if \(!Array\.isArray\(paths\) \|\| !paths\.length \|\| \(mode === 'media' && paths\.length > maxPhotoSelection\) \|\|/, 'files have no cap (D1)')
  assert.match(main, /if \(!Array\.isArray\(items\) \|\| !items\.length \|\| items\.length > maxPhotoSelection\) throw new Error\(tr\('첨부 목록을 확인해 주세요\.'\)\)/)
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), /if \(mode === 'media' && files\.length > maxPhotoSelection\) \{ controller\.toast\(tr\('사진은 한 번에 \{0\}장까지 보낼 수 있습니다\.', \[maxPhotoSelection\]\), 'error'\); return \}/)
  assert.match(readFileSync('src/renderer/src/history/compose.tsx', 'utf8'), /files\.slice\(0, maxPhotoSelection\)/)
  const staging = readFileSync('src/main/media/attachment-staging.ts', 'utf8')
  assert.match(staging, /if \(paths\.length > \(kinds\.every\(kind => kind === 'image'\) \? maxPhotoSelection : maxAlbumPhotos\)\)/)
})
