import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { imageBox, rotatedLeft, turned } from '../../src/renderer/src/media/viewer-zoom'

// P2 gaps-4 #8 (review 11-28 13:0x 3): the media viewer cannot turn or flip a photo, where tdesktop's can — its rotate button
// turns it a quarter to the left each press (playbackControlsRotate, media_view_overlay_widget.cpp:5493-5500 · Over::Rotate
// :8513) and H / V flip it (:7432-7452); the picture is fitted again as turned.

test('a quarter to the left a press; a quarter turn fits the picture with its sides swapped', () => {
  assert.equal(rotatedLeft(0), 270)
  assert.equal(rotatedLeft(270), 180)
  assert.equal(rotatedLeft(90), 0)
  assert.deepEqual(turned({ width: 400, height: 100 }, 90), { width: 100, height: 400 })
  assert.deepEqual(turned({ width: 400, height: 100 }, 180), { width: 400, height: 100 })
  // The image keeps its own sides, centred in the turned box.
  assert.deepEqual(imageBox({ level: 0, x: 10, y: 20, width: 100, height: 400 }, 270), { left: -140, top: 170, width: 400, height: 100 })
  assert.deepEqual(imageBox({ level: 0, x: 10, y: 20, width: 100, height: 400 }, 0), { left: 10, top: 20, width: 100, height: 400 })
})

test('the viewer: a turn button for a photo, H and V flip it, a new item starts as it is', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /aria-label=\{tr\('왼쪽으로 돌리기'\)\}/)
  assert.match(viewer, /onClick=\{\(\) => setTurn\(value => \(\{ \.\.\.value, rotation: rotatedLeft\(value\.rotation\) \}\)\)\}/)
  assert.match(viewer, /const plain = ready\?\.presentation === 'image' && !event\.metaKey && !event\.ctrlKey && !event\.altKey/)
  assert.match(viewer, /if \(plain && \(event\.key === 'h' \|\| event\.key === 'H'\)\) \{ setTurn\(value => \(\{ \.\.\.value, flipX: !value\.flipX \}\)\); return \}/)
  assert.match(viewer, /rotation=\{turn\.rotation\} flipX=\{turn\.flipX\} flipY=\{turn\.flipY\}/)
  const zoom = readFileSync('src/renderer/src/media/zoom-image.tsx', 'utf8')
  assert.match(zoom, /transform: `rotate\(\$\{-rotation\}deg\) scale\(\$\{flipX \? -1 : 1\}, \$\{flipY \? -1 : 1\}\)`/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  assert.ok(en['왼쪽으로 돌리기'] && ru['왼쪽으로 돌리기'])
})
