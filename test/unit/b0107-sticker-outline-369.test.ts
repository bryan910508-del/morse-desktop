import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { stickerPackFromDocument } from '../../src/main/network/sticker-pack-read'
import { stickerPackItemValue } from '../../src/main/network/sticker-pack-write'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import * as packs from '../../src/shared/sticker-packs'
import * as media from '../../src/main/network/sticker-pack-media'

// backlog #369 (contracts/sticker-outline-369-draft.md §3-6, review 12-17 00:0x): a pack's cells draw before their stickers
// have come, as Telegram's do — the server writes each sticker's outline and small thumbnail in the pack document's
// top-level map thumbs.{sha} = {o, t}; the app checks both itself and fills a cell in TA StickerEmojiCell's order
// (StickerEmojiCell.java:241-260 · TI EmojiKeyboardItemLayer.swift:206-210): a sticker already shown → it; else the
// outline (or a rounded square, TA DocumentObject.getSvgRectThumb :110-121, for a pack the server has not filled and
// every mp4) → the thumbnail → the sticker. Synthetic values only.
const shared = packs as unknown as Record<string, (...args: unknown[]) => unknown>
const setId = 'set1'
const hex = (n: number): string => n.toString(16).padStart(64, '0')
const line = (n: number, kind = 'png') => ({ mapValue: { fields: { id: { stringValue: hex(n) }, kind: { stringValue: kind },
  path: { stringValue: `sticker_sets/${setId}/${hex(n)}.${kind}` }, emoji: { stringValue: '😀' }, bytes: { integerValue: '10' } } } })
const entry = (o?: string, t?: string) => ({ mapValue: { fields: { ...(o === undefined ? {} : { o: { stringValue: o } }), ...(t === undefined ? {} : { t: { stringValue: t } }) } } })
const doc = (lines: unknown[], thumbs?: Record<string, unknown>): FirestoreDocument => ({ name: `${documents}/stickerSets/${setId}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { ownerUid: { stringValue: 'me' }, title: { stringValue: '팩' }, stickers: { arrayValue: { values: lines } }, count: { integerValue: String(lines.length) },
    ...(thumbs ? { thumbs: { mapValue: { fields: thumbs } } } : {}) } } as unknown as FirestoreDocument)
const square = 'M0 0L512 0L512 512L0 512Z'

test('the outline the server writes: M · L · Z shapes of whole numbers 0-512, at most 2048 characters', () => {
  const valid = shared.validStickerOutline
  assert.equal(typeof valid, 'function')
  for (const good of [square, 'M10 20L30 40Z', `${square}M1 2L3 4L5 6Z`, `M0 0${'L1 1'.repeat(509)}Z`]) assert.equal(valid(good), true, good)
  for (const bad of ['', 'M0 0Z', 'M0 0L1 1', 'M0 0 L1 1Z', 'M513 0L1 1Z', 'M01 0L1 1Z', 'M-1 0L1 1Z', 'm0 0l1 1z', 'M0 0C1 1 2 2 3 3Z', 'M0 0L1.5 1Z',
    `M0 0${'L1 1'.repeat(511)}Z`, 7, null])
    assert.equal(valid(bad), false, String(bad).slice(0, 40))
})

test('the thumbnail path: exactly sticker_thumbs/<that sticker>.v<n>.webp', () => {
  const valid = shared.validStickerThumbPath
  assert.equal(typeof valid, 'function')
  assert.equal(valid(`sticker_thumbs/${hex(1)}.v1.webp`, hex(1)), true)
  assert.equal(valid(`sticker_thumbs/${hex(1)}.v12.webp`, hex(1)), true)
  for (const bad of [`sticker_thumbs/${hex(2)}.v1.webp`, `sticker_thumbs/${hex(1)}.v0.webp`, `sticker_thumbs/${hex(1)}.webp`, `sticker_thumbs/${hex(1)}.v1.png`,
    `sticker_files/${hex(1)}.png`, `sticker_thumbs/../${hex(1)}.v1.webp`, `/sticker_thumbs/${hex(1)}.v1.webp`, `sticker_thumbs/${hex(1)}.v01.webp`, 3])
    assert.equal(valid(bad, hex(1)), false, String(bad))
})

test('a pack read takes each sticker\'s checked outline and thumbnail from thumbs, and nothing else', () => {
  const read = stickerPackFromDocument(doc([line(1), line(2), line(3), line(4, 'mp4')], {
    [hex(1)]: entry(square, `sticker_thumbs/${hex(1)}.v1.webp`),
    [hex(2)]: entry('M0 0L999 0Z', `sticker_thumbs/${hex(9)}.v1.webp`),
    [hex(3)]: entry(undefined, `sticker_thumbs/${hex(3)}.v1.webp`),
    [hex(9)]: entry(square, `sticker_thumbs/${hex(9)}.v1.webp`)
  }))!
  const [one, two, three, four] = read.items as Array<Record<string, unknown>>
  assert.equal(one!.outline, square)
  assert.equal(one!.thumb, `sticker_thumbs/${hex(1)}.v1.webp`)
  assert.equal('outline' in two! || 'thumb' in two!, false, 'a wrong outline and another sticker\'s path are not taken')
  assert.equal(three!.thumb, `sticker_thumbs/${hex(3)}.v1.webp`)
  assert.equal('outline' in three!, false)
  assert.equal('outline' in four! || 'thumb' in four!, false)
  assert.equal(read.items.length, 4, 'an entry for a sticker not in the pack adds nothing')
  const old = stickerPackFromDocument(doc([line(1)]))!
  assert.deepEqual(Object.keys(old.items[0]!).sort(), ['bytes', 'emoji', 'id', 'kind', 'path'], 'a pack the server has not filled reads as before')
  const odd = stickerPackFromDocument({ ...doc([line(1)]), fields: { ...doc([line(1)]).fields, thumbs: { stringValue: 'x' } } } as unknown as FirestoreDocument)!
  assert.equal(odd.items.length, 1, 'a thumbs field of another shape is passed over')
})

test('the app writes a sticker\'s five fields only — the server\'s thumbs never go back into the list', () => {
  const item = { id: hex(1), kind: 'png', path: `sticker_sets/${setId}/${hex(1)}.png`, emoji: '😀', bytes: 10, outline: square, thumb: `sticker_thumbs/${hex(1)}.v1.webp` }
  const value = stickerPackItemValue(item as packs.StickerPackItem) as { mapValue: { fields: Record<string, unknown> } }
  assert.deepEqual(Object.keys(value.mapValue.fields).sort(), ['bytes', 'emoji', 'id', 'kind', 'path'])
})

test('a cell\'s layers: a sticker already shown alone; else outline or rounded square, thumbnail, sticker', () => {
  const layers = shared.stickerCellLayers
  assert.equal(typeof layers, 'function')
  assert.deepEqual(layers({ outline: square, thumb: 't' }, true), ['original'])
  assert.deepEqual(layers({ outline: square, thumb: 't' }, false), ['outline', 'thumb', 'original'])
  assert.deepEqual(layers({ thumb: 't' }, false), ['placeholder', 'thumb', 'original'])
  assert.deepEqual(layers({ outline: square }, false), ['outline', 'original'])
  assert.deepEqual(layers({}, false), ['placeholder', 'original'])
})

test('a thumbnail is a WebP of at most 32 KB', () => {
  const webp = (media as unknown as Record<string, (bytes: Uint8Array) => boolean>).stickerThumbBytesValid
  assert.equal(typeof webp, 'function')
  const riff = (size: number): Uint8Array => { const bytes = new Uint8Array(size); bytes.set(Buffer.from('RIFF'), 0); bytes.set(Buffer.from('WEBP'), 8); return bytes }
  assert.equal(webp(riff(64)), true)
  assert.equal(webp(riff(32 * 1024)), true)
  assert.equal(webp(riff(32 * 1024 + 1)), false)
  assert.equal(webp(new Uint8Array(64)), false)
  assert.equal(webp(Buffer.concat([Buffer.from('\x89PNG'), Buffer.alloc(60)])), false)
})

test('main serves a sticker\'s thumbnail at /__sticker-pack/<set>/<sticker>/thumb, checked again before it is read', () => {
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /rest\.length === 1 && rest\[0\] === 'thumb' \? accounts\.active\?\.stickerPackThumbResponse\(setId, itemId, request\)/)
  const download = readFileSync('src/main/network/sticker-pack-media.ts', 'utf8')
  assert.match(download, /if \(!item\.thumb \|\| !validStickerThumbPath\(item\.thumb, item\.id\)\) throw new StickerFileFailure\('Sticker thumbnail path scope mismatch'\)/)
  assert.match(download, /readBody\(response, maxStickerThumbBytes, signal, validate\)/)
  const view = readFileSync('src/renderer/src/history/sticker-pack-sheet.tsx', 'utf8')
  assert.match(view, /stickerCellLayers\(item, shownStickers\.has\(item\.id\)\)/)
  assert.match(view, /stickerPackThumbURL\(pack\.id, item\.id\)/)
})

// Review 12-17 02:0x: Telegram-iOS draws the square before a sticker with a fixed 10 pt corner, not a share of its side
// (GenerateStickerPlaceholderImage.swift:558, cornerRadii 10 × 10); the three apps take that — 10 px here.
test('review 12-17 02:0x: the rounded square has a fixed 10 px corner (TI GenerateStickerPlaceholderImage.swift:558), over the sticker picture\'s own square, in the outline\'s colour, still', () => {
  const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
  assert.match(css, /\.sticker-placeholder \{ border-radius: 10px; background: var\(--divider\) \}/)
  assert.doesNotMatch(css, /\.sticker-placeholder \{[^}]*%/)
  // The square is the picture's square: every layer of the cell fills the cell, the picture contained in it.
  assert.match(css, /\.sticker-cell > \* \{ position: absolute; inset: 0; width: 100%; height: 100% \}/)
  assert.match(css, /\.sticker-cell img, \.sticker-cell video \{ width: 100%; height: 100%; object-fit: contain \}/)
  assert.match(css, /\.sticker-outline path \{ fill: var\(--divider\) \}/)
  assert.doesNotMatch(css.slice(css.indexOf('.sticker-cell {'), css.indexOf('.sticker-thumb.shown')), /animation|@keyframes|shimmer/)
})
