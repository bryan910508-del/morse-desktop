import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { dragShapedCrop, shapedCrop } from '../../src/renderer/src/media/photo-edit-geometry'
import { cropPart, cropRect, cropShapes, strokeOnPart } from '../../src/renderer/src/media/video-editor'
import { videoCrop } from '../../src/shared/video-crop'

// #1040 (contracts/1040-video-crop.md; the user 12-26 «넣어라»): a video's picture is cut to one of the phones' shapes before it is sent.
const read = (file: string): string => readFileSync(file, 'utf8'), wide = { width: 1920, height: 1080 }, tall = { width: 1080, height: 1920 }
test('the shapes of the phones, each the largest of it in the middle of the picture', () => {
  assert.deepEqual(cropShapes.map(shape => shape.name), ['1:1', '4:3', '16:9', '3:4', '9:16'])
  assert.deepEqual(shapedCrop(wide, 1), { x: 420, y: 0, width: 1080, height: 1080 }); assert.deepEqual(shapedCrop(tall, 1), { x: 0, y: 420, width: 1080, height: 1080 }); assert.deepEqual(shapedCrop(wide, 16 / 9), { x: 0, y: 0, ...wide })
})
test('a corner draws it with the other corner where it is, the shape kept, inside the picture and never too small', () => {
  const start = { x: 420, y: 0, width: 1080, height: 1080 }
  assert.deepEqual(dragShapedCrop(start, 'se', -500, -80, wide, 48), { x: 420, y: 0, width: 1000, height: 1000 }); assert.deepEqual(dragShapedCrop(start, 'nw', 480, 480, wide, 48), { x: 900, y: 480, width: 600, height: 600 })
  assert.deepEqual(dragShapedCrop(start, 'se', 900, 900, wide, 48), start, 'no taller than the picture'); assert.deepEqual(dragShapedCrop(start, 'move', 9999, 50, wide, 48), { ...start, x: 840 })
  for (const { value } of cropShapes) for (const handle of ['ne', 'nw', 'se', 'sw'] as const) for (const by of [-3000, -300, 0, 300, 3000]) {
    const rect = dragShapedCrop({ ...shapedCrop(tall, value) }, handle, by, by / 2, tall, 48)
    assert.ok(Math.abs(rect.width / rect.height - value) < 1e-9 && rect.x >= -1e-9 && rect.y >= -1e-9 && rect.x + rect.width <= tall.width + 1e-6 && rect.y + rect.height <= tall.height + 1e-6 && Math.min(rect.width, rect.height) >= 47.9)
  }
})
test('kept in fractions, so it is the same part at any size; a drawing lies on it where it lay on the picture', () => {
  const part = cropPart(shapedCrop(wide, 1), wide); assert.deepEqual(cropRect(part, { width: 960, height: 540 }), { x: 210, y: 0, width: 540, height: 540 })
  const line = strokeOnPart({ color: '#fff', width: .01, points: [{ x: 420 / 1920, y: 0 }, { x: 960 / 1920, y: .5 }] }, part)
  assert.ok(Math.abs(line.points[0]!.x) < 1e-9 && Math.abs(line.points[1]!.x - .5) < 1e-9 && line.points[1]!.y === .5 && Math.abs(line.width * 1080 - 19.2) < 1e-9)
})
test('a part that cannot be read stops the edit instead of sending what was cut off', () => {
  assert.deepEqual(videoCrop({ x: 0, y: .1, width: .5, height: .9 }), { x: 0, y: .1, width: .5, height: .9 })
  for (const bad of [null, 1, {}, { x: 0, y: 0, width: 0, height: 1 }, { x: .6, y: 0, width: .5, height: 1 }, { x: -1, y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: Number.NaN, height: 1 }, { x: '0', y: 0, width: 1, height: 1 }]) assert.equal(videoCrop(bad), null)
  assert.match(read('src/main/index.ts'), /crop = value\.crop === undefined \? undefined : videoCrop\(value\.crop\)\n/); assert.match(read('src/main/index.ts'), /\|\| crop === null\) throw/)
  const helper = read('native/morse-media/main.swift')
  assert.match(helper, /if request\["crop"\] != nil && parts == nil \{ await output\.send\(\["id": id, "status": "failed"\]\); return \}/); assert.match(helper, /if overlay != nil \|\| crop != nil \{/)
  assert.match(helper, /translationX: -upright\.minX - part\.minX, y: -upright\.minY - part\.minY/)
})
test('it goes with the edit, and is there when the video is opened again; the whole picture is as before', () => {
  const editor = read('src/renderer/src/media/video-editor.tsx')
  assert.match(read('src/renderer/src/boxes/send-files-box.tsx'), /\.\.\.\(value\.crop \? \{ crop: value\.crop\.part \} : \{\}\) \}/); assert.match(editor, /useState<VideoEditCrop \| null>\(initial\?\.crop \?\? null\)/)
  assert.match(editor, /!initial && !strokes\.length && !crop\) \{ close\(\); return \}/); assert.match(read('src/main/platform/media-helper.ts'), /\.\.\.\(crop \? \{ crop: \[crop\.x, crop\.y, crop\.width, crop\.height\] \} : \{\}\)/)
})
