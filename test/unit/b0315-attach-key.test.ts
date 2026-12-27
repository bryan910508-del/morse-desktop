import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { test } from 'node:test'
import { AttachmentStaging } from '../../src/main/media/attachment-staging'
import { attachKey } from '../../src/shared/compose-reach'

// P2 gaps-6 #6 (review 12-05 10:05 «tdesktop 꼴 (정함)»): ⌘/Ctrl+O opens one file window, as tdesktop's chooseAttach
// (history_widget.cpp:9318-9320 → :6462-6464, every file), and the files chosen decide how they go, as tdesktop's
// PrepareMediaList does by default (storage_media_prepare.cpp): photos and videos alone go as photos — an album, or one
// selection with a video — up to the album's ten; anything else among them and they go as files. The box that opens is
// the one a drop or a paste opens.
const crc = (bytes: Buffer): number => { let c = ~0; for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)) } return ~c >>> 0 }
const chunk = (type: string, data: Buffer): Buffer => { const body = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(8 + data.length + 4); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), 8 + data.length); return out }
const png = (): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]),
  chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])), chunk('IDAT', deflateSync(Buffer.from([0, 255, 0, 0]))), chunk('IEND', Buffer.alloc(0))])
const mp4 = (): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(200, 1)])
const key = (code: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }>, value = 'o') =>
  ({ code, key: value, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods })

async function chosen(kinds: ('png' | 'mp4' | 'txt')[]) {
  const dir = await mkdtemp(join(tmpdir(), 'morse-attach-key-'))
  const paths = await Promise.all(kinds.map(async (kind, index) => {
    const path = join(dir, `${index}.${kind}`)
    await writeFile(path, kind === 'png' ? png() : kind === 'mp4' ? mp4() : Buffer.from('plain words\n')); return path
  }))
  return { paths, done: () => rm(dir, { recursive: true, force: true }) }
}

test('AC-1 ⌘O on macOS, Ctrl+O elsewhere, by the key\'s place (a Korean layout too); no other chord', () => {
  assert.equal(attachKey(key('KeyO', { metaKey: true }), 'macOS'), true)
  assert.equal(attachKey(key('KeyO', { metaKey: true }, 'ㅐ'), 'macOS'), true)
  assert.equal(attachKey(key('KeyO', { ctrlKey: true }), 'macOS'), false)
  assert.equal(attachKey(key('KeyO', { ctrlKey: true }), 'Windows'), true)
  assert.equal(attachKey(key('KeyO', { metaKey: true }), 'Windows'), false)
  assert.equal(attachKey(key('KeyO', { metaKey: true, shiftKey: true }), 'macOS'), false)
  assert.equal(attachKey(key('KeyO', { metaKey: true, altKey: true }), 'macOS'), false)
  assert.equal(attachKey(key('KeyP', { metaKey: true }), 'macOS'), false)
})

test('AC-2 the files chosen decide: photos alone an album, with a video one selection, anything else files', async () => {
  for (const [kinds, kind, count] of [[['png', 'png'], 'image', 2], [['png', 'mp4'], 'media', 2], [['png', 'txt'], 'file', 2], [['txt'], 'file', 1], [['png'], 'image', 1]] as const) {
    const { paths, done } = await chosen([...kinds])
    const staging = new AttachmentStaging()
    try {
      const draft = (await staging.pick('chat1', 'any' as never, () => true, async () => paths))!
      assert.equal(draft.kind, kind, kinds.join(','))
      assert.equal(draft.items.length, count, kinds.join(','))
    } finally { staging.discard(undefined, true); await done() }
  }
})

// P2 gaps-11 #18 takes the condition: past ten, albums of ten — refused past the selection's hundred, as «사진 또는 동영상» refuses.
test('AC-3 more photos than a selection holds are refused as «사진 또는 동영상» refuses them', async () => {
  const { paths, done } = await chosen(Array.from({ length: 101 }, () => 'png' as const))
  const staging = new AttachmentStaging()
  try { await assert.rejects(staging.pick('chat1', 'any' as never, () => true, async () => paths), /100/) }
  finally { staging.discard(undefined, true); await done() }
})

test('AC-4 wired: main opens one window of every file; the chat takes the key and opens the drop\'s box', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /if \(mode !== 'media' && mode !== 'file' && mode !== 'album' && mode !== 'any'\) throw new Error/)
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /if \(canAttach && attachKey\(event\.nativeEvent, platform\)\) \{ event\.preventDefault\(\); void pickFiles\(accountUid, chatId, 'any', \(\) => reply\.selection\) \}/)
})
