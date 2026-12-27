import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as hold from '../../src/renderer/src/history/sticker-hold'

// P2 gaps-14 #3 (reports/desktop/2026-12-06-p2-gaps-14.md, overnight «더») @42f8a36d4: a sticker held in the panel for the system's drag
// time shows large (StickersListWidget::mousePressEvent → _previewTimer.callOnce(QApplication::startDragTime()) → showPreview,
// stickers_list_widget.cpp:2515-2517 · :3866-3876); moved onto another while shown, that one shows (:3849-3860); let go, the preview
// closes and nothing is sent (mouseReleaseEvent, :2903-2916). A press shorter than the time sends as before.
type Timer = { run(): void; ms: number; cancelled: boolean }
const clock = () => {
  const timers: Timer[] = []
  return { timers, schedule: (run: () => void, ms: number) => { const timer = { run, ms, cancelled: false }; timers.push(timer); return timer },
    cancel: (handle: unknown) => { (handle as Timer).cancelled = true }, fire: () => { const timer = timers.find(item => !item.cancelled)!; timer.cancelled = true; timer.run() } }
}

test('G14F-1 held: shown after the drag time; moved: the other shows; let go: closed and the click swallowed', () => {
  const Hold = (hold as unknown as Record<string, unknown>).StickerHold as (new (onPreview: (key: string | null) => void, schedule: unknown, cancel: unknown) => {
    press(key: string | null, button: number): void; move(key: string | null): void; release(): boolean; cancel(): void }) | undefined
  assert.equal(typeof Hold, 'function', 'sticker-hold.ts StickerHold')
  assert.equal((hold as unknown as Record<string, unknown>).stickerHoldMs, 500, 'Qt\'s default startDragTime')
  const time = clock(), shown: (string | null)[] = []
  const h = new Hold!(key => shown.push(key), time.schedule, time.cancel)
  h.press('a', 0); assert.equal(time.timers[0]!.ms, 500)
  assert.equal(h.release(), false, 'a short press: the click goes through'); assert.deepEqual(shown, [])
  h.press('a', 0); time.fire(); assert.deepEqual(shown, ['a'])
  h.move('a'); h.move(null); h.move('b'); assert.deepEqual(shown, ['a', 'b'], 'onto another sticker: that one; off the stickers: the last one stays')
  assert.equal(h.release(), true, 'let go of a preview: the click is swallowed'); assert.deepEqual(shown, ['a', 'b', null])
  h.press('a', 2); assert.equal(time.timers.filter(item => !item.cancelled).length, 0, 'the right button opens the menu, no preview')
  h.press(null, 0); assert.equal(time.timers.filter(item => !item.cancelled).length, 0, 'not on a sticker')
  h.press('c', 0); h.move('d'); time.fire(); assert.deepEqual(shown.at(-1), 'c', 'moving before it shows does not change what was pressed')
  h.cancel(); assert.deepEqual(shown.at(-1), null, 'the panel closing closes it')
})

test('G14F-2 the panel\'s sticker grids hold; the preview shows the sticker large over the panel', () => {
  const panel = readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8')
  // gaps-14 #2 adds the search's grid: every sticker grid holds.
  assert.ok([...panel.matchAll(/<div className="entity-stickers" \{\.\.\.held\.handlers\}>/g)].length >= 2, 'both grids')
  assert.match(panel, /data-hold=\{`p:\$\{item\.id\}`\}/)
  assert.match(panel, /data-hold=\{`f:\$\{item\.id\}`\}/)
  assert.match(panel, /data-hold=\{`r:\$\{item\.id\}`\}/)
  assert.match(panel, /\{held\.preview && <div className="sticker-hold-preview" aria-hidden="true">/)
  assert.match(readFileSync('src/renderer/src/styles/history.css', 'utf8'), /\.sticker-hold-preview \{/)
})
