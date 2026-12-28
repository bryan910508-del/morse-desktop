import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as zoom from '../../src/renderer/src/info/media-grid-zoom'

// P2 gaps-7 next three (deep queue 12-05 day §Desktop 2, «정함(권장)», reports/desktop/2026-12-05-p2-gaps-7.md) @42f8a36d4:
// #4 a channel's description keeps its links pressable (AboutWithEntities keeps external links for a broadcast channel,
//    info_profile_values.cpp:241-262; users' and groups' are stripped there, so only the channel's).
// #6 the shared media's menu offers «전달» where the message may be forwarded (info_media_list_widget.cpp:1643-1647
//    canForward → forwardItem) — media tile, link row and file row.
// #8 Ctrl/⌘+wheel (a trackpad pinch) makes the media grid's cells larger or smaller, kept on this device
//    (info_media_widget.cpp:153-156 · ListZoom info_media_grid_zoom.cpp:21-22 · :106-117 · :177-213, Core::Settings
//    mediaGridZoomStep): fewer columns zoomed in, more zoomed out, within its bounds.
const mod = zoom as unknown as Record<string, unknown>

test('G7B-1 a channel\'s description is linked text; InfoRow takes it', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-info-panel.tsx', 'utf8')
  assert.match(panel, /<InfoRow icon=\{<FileText size=\{20\} \/>\} value=\{<LinkedText accountUid=\{accountUid\} text=\{ready\.description\} \/>\} label=\{tr\('소개'\)\} (?:onMenu=[^\n]*)?\/>/)
  assert.match(readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8'), /export function InfoRow\(\{ icon, value, label, onClick(?:, onMenu)? \}: \{ icon: ReactNode; value: ReactNode; label: string; onClick\?\(\): void(?:; onMenu\?\(event: ReactMouseEvent<HTMLElement>\): void)? \}\)/)
})

test('G7B-2 «전달» in the shared media menus where the message may go on', () => {
  const media = readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8')
  assert.match(media, /forwardItem\(accountUid, message, copyProtected\)/)
  assert.match(media, /const forwardItem = \(accountUid: string, message: ChatMessage, roomProtected: boolean\) => canForwardMessage\(message, roomProtected\)\s*\? \{ label: tr\('전달'\), icon: <Forward size=\{18\} \/>, onSelect: \(\) => showShareBox\(accountUid, \[message\]\) \} : null/)
  assert.ok((media.match(/forwardItem\(accountUid, /g) ?? []).length >= 2, 'the item menu and the file row')
})

test('G7B-3 Ctrl/⌘+wheel: zoomed in fewer columns, out more, within bounds; a whole wheel step at a time; kept here', () => {
  const next = mod.nextGridColumns as ((columns: number, direction: 1 | -1) => number) | undefined
  const Wheel = mod.ZoomWheel as (new () => { push(deltaY: number): 0 | 1 | -1 }) | undefined
  const read = mod.readGridColumns as ((storage: unknown) => number) | undefined
  const save = mod.saveGridColumns as ((storage: unknown, columns: number) => void) | undefined
  assert.equal(typeof next, 'function', 'media-grid-zoom.ts nextGridColumns'); assert.equal(typeof Wheel, 'function'); assert.equal(typeof read, 'function'); assert.equal(typeof save, 'function')
  assert.equal(next!(3, 1), 2, 'zoom in: larger cells'); assert.equal(next!(2, 1), 2, 'not past the largest')
  assert.equal(next!(3, -1), 4); assert.equal(next!(5, -1), 5, 'not past the smallest')
  const wheel = new Wheel!()
  assert.equal(wheel.push(-40), 0); assert.equal(wheel.push(-40), 0); assert.equal(wheel.push(-40), 1, 'a wheel step (120) up zooms in')
  assert.equal(wheel.push(120), -1, 'down zooms out')
  const items = new Map<string, string>()
  const storage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => { items.set(k, v) } }
  assert.equal(read!(storage), 3, 'three by default'); save!(storage, 4); assert.equal(read!(storage), 4)
  items.set([...items.keys()][0]!, '9'); assert.equal(read!(storage), 3, 'out of bounds: the default')
  assert.equal(read!({ getItem: () => { throw new Error('blocked') } }), 3)
  const media = readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8')
  assert.match(media, /addEventListener\('wheel', zoomWheel, \{ passive: false \}\)/)
  assert.match(media, /style=\{\{ gridTemplateColumns: `repeat\(\$\{columns\}, 1fr\)` \}\}/)
})
