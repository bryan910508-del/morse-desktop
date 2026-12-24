import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AttachmentStaging } from '../../src/main/media/attachment-staging'
import { sendGroups } from '../../src/shared/uploads'

// Backlog #478 (가) (review 12-23, reports/desktop/2026-12-23-478-heic.md): a picture this app cannot send as a photo — an
// iPhone's HEIC, say — given as «사진으로» (a pick, a drop on the photo zone, a paste) goes as a file, quietly, as tdesktop
// sends what it cannot make a photo of as a document: PrepareDetails keeps the file a document when ValidPhotoForAlbum
// fails (storage_media_prepare.cpp:463-490) and nothing is refused or said. Until now Desktop refused it («이 형식은
// 사진·동영상 전송을 지원하지 않습니다…», media-type.ts) and, among several, refused all of them.
const heic = (): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic', 'ascii'), Buffer.from([0, 0, 0, 0]),
  Buffer.from('mif1heic', 'ascii'), Buffer.alloc(64, 7)])
const png = (): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(64, 1)])

async function files(entries: [string, Buffer][]) {
  const dir = await mkdtemp(join(tmpdir(), 'morse-478-'))
  const paths: string[] = []
  for (const [name, bytes] of entries) { const path = join(dir, name); await writeFile(path, bytes); paths.push(path) }
  return { dir, paths }
}
const staging = (): AttachmentStaging => { const value = new AttachmentStaging(); value.fileThumbnail = async () => ''; return value }

test('478-1 one HEIC picked or dropped as a photo is staged as a file, its name kept — not refused', async () => {
  const { dir, paths } = await files([['IMG_0001.HEIC', heic()]])
  try {
    for (const way of ['pick', 'drop'] as const) {
      const box = staging()
      const draft = way === 'pick' ? (await box.pick('chat1', 'media', () => true, async () => paths))! : (await box.drop('chat1', paths, 'media', () => true))!
      assert.equal(draft.kind, 'file', way)
      assert.deepEqual(draft.items.map(item => [item.kind, item.name]), [['file', 'IMG_0001.HEIC']], way)
      box.clear()
    }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('478-2 among photos picked together, the HEIC is its own file message and the photos stay photos', async () => {
  const { dir, paths } = await files([['a.png', png()], ['b.heic', heic()], ['c.png', png()]])
  const box = staging()
  try {
    const draft = (await box.pick('chat1', 'media', () => true, async () => paths))!
    assert.deepEqual(draft.items.map(item => item.kind), ['image', 'file', 'image'])
    assert.equal(sendGroups(draft.items).length, 3, 'a photo, the file, a photo — each its own message in order')
  } finally { box.clear(); await rm(dir, { recursive: true, force: true }) }
})

test('478-3 a pasted HEIC is a file too; photos pasted with it stay photos', () => {
  const one = staging()
  const draft = one.receive('chat1', [{ name: 'IMG_0002.HEIC', bytes: heic() }], () => true)
  assert.equal(draft.kind, 'file')
  assert.deepEqual(draft.items.map(item => [item.kind, item.name]), [['file', 'IMG_0002.HEIC']])
  one.clear()
  const two = staging()
  const mixed = two.receive('chat1', [{ name: 'a.png', bytes: png() }, { name: 'b.heic', bytes: heic() }], () => true)
  assert.deepEqual(mixed.items.map(item => item.kind), ['image', 'file'])
  two.clear()
  // A file pasted is bound as a picked one is (50 MB).
  assert.throws(() => staging().receive('chat1', [{ name: 'big.heic', bytes: Buffer.concat([heic(), Buffer.alloc(50 * 1024 * 1024)]) }], () => true), /50 MB/)
})

test('478-4 photos alone are still one album, and a file picked «파일로» is unchanged', async () => {
  const { dir, paths } = await files([['a.png', png()], ['b.png', png()]])
  const box = staging()
  try {
    const draft = (await box.pick('chat1', 'media', () => true, async () => paths))!
    assert.deepEqual(draft.items.map(item => item.kind), ['image', 'image'])
    assert.equal(sendGroups(draft.items).length, 1)
  } finally { box.clear(); await rm(dir, { recursive: true, force: true }) }
})
