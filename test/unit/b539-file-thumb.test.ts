import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mediaMetadata } from '../../src/shared/media-metadata'
import { messageMediaMetadata } from '../../src/main/media/message-media-metadata'
import { mediaOfFields } from '../../src/main/messaging/sending-media'
import { AttachmentStaging } from '../../src/main/media/attachment-staging'
import { Attachments } from '../../src/renderer/src/history/message'
import { localChatMessage } from '../../src/renderer/src/history/local-media'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'
import type { LocalOutgoing } from '../../src/shared/delivery'
import type { ChatMessage } from '../../src/shared/model'

// #539 (contracts/539-file-thumb.md, user 12-22 «텔래그램처럼»): a file sent as a file carries a small JPEG of itself in
// thumbData — the sending app makes it, as Telegram's server does — and the bubble draws it in a 74 px tile before the file
// is fetched. tdesktop: HistoryDocumentThumbed (history_view_document.cpp:540) laid out by msgFileThumbLayout
// (chat.style:388-395) and drawn at :844-905 with the download circle in the tile's middle while it is not loaded.
// A JPEG of the real shape (review 12-22 23:5x: a placeholder is drawn only when its frame header says a size that may be
// decoded): SOI, a frame of 320 × 240, then about `body` bytes of comment segments, EOI.
const jpeg = (body = 40): string => {
  const parts = [Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 240, 1, 64, 1, 1, 0x11, 0])]
  for (let left = Math.max(0, body - 15); left > 0; left -= 65533) { const size = Math.min(65533, left); parts.push(Buffer.from([0xff, 0xfe, (size + 2) >> 8, (size + 2) & 255]), Buffer.alloc(size, 7)) }
  return Buffer.concat([...parts, Buffer.from([0xff, 0xd9])]).toString('base64')
}
const doc = (fields: Record<string, unknown>): FirestoreDocument => ({ name: 'x', fields } as unknown as FirestoreDocument)
const fileDoc = (thumb: string) => doc({ fileName: { stringValue: 'a.pdf' }, fileSize: { integerValue: '1000' }, thumbData: { stringValue: thumb } })

test('#539 read: a file message keeps its thumbData; one that is not a JPEG, or past the bound, is left out and the message stays', () => {
  const thumb = jpeg()
  assert.deepEqual(messageMediaMetadata(fileDoc(thumb), 'file', 1, false), { thumbData: thumb }, 'before: the whole metadata was null')
  assert.deepEqual(messageMediaMetadata(fileDoc(Buffer.from('not a picture at all').toString('base64')), 'file', 1, false), {}, 'not FFD8…FFD9')
  assert.deepEqual(messageMediaMetadata(fileDoc(Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(30)]).toString('base64')), 'file', 1, false), {}, 'cut short: no FFD9')
  assert.deepEqual(messageMediaMetadata(fileDoc('/9j/' + 'A'.repeat(100_000)), 'file', 1, false), {}, 'past 100,000 characters')
  assert.deepEqual(messageMediaMetadata(doc({ fileName: { stringValue: 'a.zip' } }), 'file', 1, false), {}, 'none: as before')
})

test('#539 the metadata a forward copies: a file takes thumbData only, and only a JPEG', () => {
  const thumb = jpeg()
  assert.deepEqual(mediaMetadata({ thumbData: thumb }, 'file', 1), { thumbData: thumb })
  assert.throws(() => mediaMetadata({ thumbData: Buffer.from('plain words').toString('base64') }, 'file', 1))
  assert.throws(() => mediaMetadata({ videoDuration: 3 }, 'file', 1), 'nothing else a file does not have')
})

test('#539 a file on its way up is drawn with the picture it will carry', () => {
  const thumb = jpeg()
  assert.equal(mediaOfFields({ type: 'file', fileName: 'a.pdf', fileSize: 9, thumbData: thumb }, [{ index: 0, name: 'a.pdf', size: 9 }])?.metadata.thumbData, thumb)
})

const thumb = jpeg()
const message = (extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'm1', chatId: 'c1', senderId: 'peer', text: 'a.pdf', kind: 'file', createdAt: 1790121600000, version: 1,
  attachments: [{ index: 0, name: 'a.pdf', size: 1000, available: true }], mediaMetadata: { thumbData: thumb }, ...extra } as unknown as ChatMessage)
const draw = (value: ChatMessage, local?: { progress: number | null; going: boolean; cancel?(): void }) =>
  renderToStaticMarkup(createElement(Attachments, { accountUid: 'me', chatId: 'c1', message: value, own: false, onOpen: () => {}, ...(local ? { local } : {}) }))

test('#539 the bubble: a file with a picture draws it in its tile, one without keeps the round button', () => {
  const html = draw(message())
  assert.match(html, /class="file-message thumbed[^"]*"/)
  assert.match(html, new RegExp(`<span class="file-message-thumb"><img src="data:image/jpeg;base64,${thumb.replace(/[+/]/g, '\\$&')}" alt="" aria-hidden="true"`))
  assert.doesNotMatch(html, /file-message-icon/, 'no round button beside the tile')
  const plain = draw(message({ mediaMetadata: {} }))
  assert.doesNotMatch(plain, /thumbed|file-message-thumb/)
  assert.match(plain, /file-message-icon/)
  const hidden = draw(message({ attachments: [{ index: 0, name: 'a.pdf', size: 1000, available: true, blind: true }] } as Partial<ChatMessage>))
  assert.match(hidden, /file-message-thumb blurred/, 'a hidden message\'s picture is blurred (TA :12891-12893)')
  assert.match(hidden, /lucide-lock-keyhole/)
})

const outgoing = (): LocalOutgoing => ({ id: 'm1', chatId: 'c1', sequence: 1, text: '', createdAt: 1790121600000, state: 'uploading', reason: '', busy: true, retryable: false,
  media: { kind: 'file', parts: [{ index: 0, name: 'a.pdf', size: 5 * 1024 * 1024 }], caption: '', metadata: { thumbData: thumb } } } as unknown as LocalOutgoing)
test('#539 going up: the ring and its ✕ sit in the tile\'s middle', () => {
  const html = draw(localChatMessage(outgoing(), 'me'), { progress: .5, going: true, cancel: () => {} })
  assert.match(html, /class="file-message thumbed sending"/)
  assert.match(html, /file-message-thumb"><img[^>]*><span class="file-thumb-button">[\s\S]*file-message-stop/)
})

test('#539 the tile\'s measures are iOS 1.0.34\'s (74 · corner 8 · text from 86 · 44 button, black 45 % with a white arrow)', () => {
  const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
  assert.match(css, /\.file-message-thumb \{[^}]*width: 74px; height: 74px;[^}]*border-radius: 8px/)
  assert.match(css, /\.file-message\.thumbed \{[^}]*gap: 4px/, 'the name starts 86 from the bubble edge: 8 + 74 + 4 (iOS MorseFileBubbleLayout thumbToText)')
  assert.match(css, /\.bubble\.media-only \.file-message\.thumbed \{ margin: 4px 0 0 4px \}/, 'the tile at (8, 8): the file bubble\'s own 4 px and 4 more')
  assert.match(css, /\.file-thumb-button \{[^}]*width: 44px; height: 44px;[^}]*background: rgb\(0 0 0 \/ \.45\); color: #fff/)
  assert.match(css, /\.file-message-thumb\.blurred img \{[^}]*filter: blur/)
})

// The sending side: Electron's thumbnail of the file (QuickLook on a Mac, the shell on Windows) for a photo, a video's
// first frame or a PDF's first page, long side 320, JPEG from quality 50 down by 10 until it fits 40,000 characters.
test('#539 send: what a file\'s thumbnail is made of, and when there is none', async () => {
  const made = await import('../../src/main/media/file-thumb').catch(() => null)
  assert.ok(made, 'src/main/media/file-thumb.ts')
  const { fileThumbnail, maxSentFileThumbChars } = made!
  assert.equal(maxSentFileThumbChars, 40_000)
  const asked: { path: string; size: unknown }[] = [], qualities: number[] = []
  const picture = (bytesAt: (quality: number) => Buffer, size = { width: 640, height: 480 }) => {
    const image = { isEmpty: () => false, getSize: () => size, resize: (to: unknown) => { asked.push({ path: 'resize', size: to }); return image },
      toJPEG: (quality: number) => { qualities.push(quality); return bytesAt(quality) } }
    return image
  }
  const real = (length: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(length), Buffer.from([0xff, 0xd9])])
  const made1 = await fileThumbnail('/x/report.PDF', async (path, size) => { asked.push({ path, size }); return picture(quality => real(quality >= 30 ? 40_000 : 1_000)) })
  assert.deepEqual(asked[0], { path: '/x/report.PDF', size: { width: 320, height: 320 } })
  assert.deepEqual(asked[1], { path: 'resize', size: { width: 320, quality: 'good' } }, 'long side 320')
  assert.deepEqual(qualities, [50, 40, 30, 20], 'down by 10 until it fits')
  assert.ok(made1.length <= 40_000 && made1.startsWith('/9j'))
  assert.equal(await fileThumbnail('/x/a.zip', async () => { throw new Error('not asked') }), '', 'not a kind that has one')
  assert.equal(await fileThumbnail('/x/a.mov', async () => { throw new Error('QuickLook failed') }), '', 'a failure sends none')
  assert.equal(await fileThumbnail('/x/a.png', async () => ({ ...picture(() => real(10)), isEmpty: () => true })), '', 'an empty picture sends none')
  assert.equal(await fileThumbnail('/x/a.jpg', async () => picture(() => real(60_000))), '', 'never fits: none')
  for (const name of ['a.jpg', 'a.jpeg', 'a.png', 'a.heic', 'a.gif', 'a.webp', 'a.mp4', 'a.mov', 'a.m4v', 'a.pdf']) {
    assert.notEqual(await fileThumbnail(`/x/${name}`, async () => picture(() => real(10))), '', name)
  }
})

test('#539 send: a file picked «파일로» goes with its thumbnail; one held for its turn gets it when it is read', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'morse-b539-')), one = join(dir, 'photo.png'), two = [join(dir, 'a.pdf'), join(dir, 'b.zip')]
  await writeFile(one, 'png bytes'); await writeFile(two[0]!, 'pdf bytes'); await writeFile(two[1]!, 'zip bytes')
  const staging = new AttachmentStaging(), made: string[] = []
  staging.fileThumbnail = async path => { made.push(path); return path.endsWith('.zip') ? '' : jpeg(path.length) }
  try {
    const draft = await staging.pick('c1', 'file', () => true, async () => [one])
    const { wire } = staging.prepare('me', 'c1', draft!.id, '', [draft!.items[0]!.id])
    assert.equal(wire.type, 'file'); assert.equal(wire.thumbData, jpeg(one.length))
    assert.equal(staging.take('c1', draft!.id, draft!.items[0]!.id)?.thumb, jpeg(one.length), 'the inquiry room\'s send takes it too')
    const many = await staging.pick('c1', 'file', () => true, async () => two)
    assert.deepEqual(made, [one], 'held files are not opened at the pick')
    await staging.load(many!.id, many!.items.map(item => item.id))
    const sent = many!.items.map(item => staging.prepare('me', 'c1', many!.id, '', [item.id], null, false, item.id).wire)
    assert.equal(sent[0]!.thumbData, jpeg(two[0]!.length)); assert.equal(sent[1]!.thumbData, undefined)
  } finally { staging.clear(); await rm(dir, { recursive: true, force: true }) }
})

test('#539 inquiry room: a file goes with the thumbnail its pick made', () => {
  const inquiries = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.match(inquiries, /if \(kind === 'file'\) return \{ type: 'file', text: name, fileName: name, fileSize: size, \.\.\.\(thumb \? \{ thumbData: thumb \} : \{\}\) \}/)
  assert.match(inquiries, /inquiryAttachmentFields\(kind, part\.name, part\.size, request\.caption, video, part\.thumb\)/)
})
