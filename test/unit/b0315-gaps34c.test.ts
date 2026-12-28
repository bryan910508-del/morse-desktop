import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as localMedia from '../../src/renderer/src/history/local-media'

// P2 gaps-34 #4 (reports/desktop/2026-12-14-p2-gaps-34.md): an album on its way drew one ring over the whole group; tdesktop
// draws each photo's own radial over it (history_view_photo.cpp:772 · :975 — the grouped photo paints its own upload).
// The outbox sends the photos one after another (outbox.ts current · count), so each tile tells its own: gone up (no ring),
// going up (its share), or waiting its turn.
type Part = (progress: unknown, index: number) => { state: 'done' } | { state: 'going'; value: number | null } | { state: 'waiting' } | null
const albumPart = (localMedia as unknown as { albumPartProgress?: Part }).albumPartProgress

test('#4 each photo of an album on its way has its own state: gone up, its own share, or waiting', () => {
  assert.equal(typeof albumPart, 'function', 'albumPartProgress')
  const progress = { loaded: 1500, total: 3000, current: 2, count: 3, partLoaded: 500, partTotal: 1000 }
  assert.deepEqual(albumPart!(progress, 0), { state: 'done' })
  assert.deepEqual(albumPart!(progress, 1), { state: 'going', value: .5 })
  assert.deepEqual(albumPart!(progress, 2), { state: 'waiting' })
  assert.deepEqual(albumPart!({ loaded: 0, total: 3000, current: 1, count: 3 }, 0), { state: 'going', value: null }, 'no share known yet: a turning ring')
  assert.equal(albumPart!(undefined, 0), null, 'nothing known: the group keeps its one ring')
})

test('#4 the outbox tells the share of the photo going up; the album draws a ring per tile at its place', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(outbox, /current: part\.index \+ 1, count: intent\.parts\.length, partLoaded: 0, partTotal: part\.upload\.size \}/)
  assert.match(outbox, /current: part\.index \+ 1, count: intent\.parts!\.length, partLoaded: loaded, partTotal: part\.upload\.size \}/)
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /albumPartProgress\(local\.upload, part\.index\)/)
  assert.match(message, /className="album-ring"/)
  const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
  assert.match(css, /\.album-ring \{ position: absolute;/)
})
