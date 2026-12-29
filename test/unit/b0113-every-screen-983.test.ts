import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { menuPlace } from '../../src/renderer/src/ui/popup-menu'
import { cropFrameWidth } from '../../src/renderer/src/boxes/photo-crop-frame'

// #983 (the user, 12-26: «메인화면 등 화면 전부 확인해라»): every screen opened at 380 × 480, just under 640 and wide, light and
// dark (test/harness/every-screen.ts) — what stood under the window's own buttons, was cut, or lay outside the window.
const read = (name: string): string => readFileSync(`src/renderer/src/${name}`, 'utf8')

test('a menu opens at its point, and above it where there is no room below, as before', () => {
  const window = { width: 1200, height: 800 }
  assert.deepEqual(menuPlace({ x: 300, y: 100 }, { width: 220, height: 300 }, window, true), { left: 300, top: 100 })
  assert.deepEqual(menuPlace({ x: 300, y: 700 }, { width: 220, height: 300 }, window, true), { left: 300, top: 400 })
  assert.deepEqual(menuPlace({ x: 1190, y: 100 }, { width: 220, height: 300 }, window, true), { left: 972, top: 100 })
  // Opened by key from the button at the window's foot (#1191): all of it shows, nothing rolls.
  assert.deepEqual(menuPlace({ x: 300, y: window.height - 3 }, { width: 220, height: 300 }, window, true), { left: 300, top: window.height - 308 })
  assert.deepEqual(menuPlace({ x: 500, y: 100, button: true }, { width: 220, height: 300 }, window, true), { left: 280, top: 100 })
})
test('a menu pushed to the top of the window stops under the window\'s own buttons on mac, and only there', () => {
  const window = { width: 380, height: 480 }, size = { width: 220, height: 420 }
  assert.deepEqual(menuPlace({ x: 20, y: 300 }, size, window, true), { left: 20, top: 30 })
  assert.deepEqual(menuPlace({ x: 20, y: 300 }, size, window, false), { left: 20, top: 8 }, 'on Windows and in full screen there are none')
  assert.deepEqual(menuPlace({ x: 120, y: 300 }, size, window, true), { left: 120, top: 8 }, 'beside them it may go up')
})
test('a menu higher than the window ends at its edge and rolls: every choice can be reached', () => {
  const window = { width: 380, height: 480 }, size = { width: 220, height: 620 }
  assert.deepEqual(menuPlace({ x: 120, y: 200 }, size, window, true), { left: 120, top: 8, maxHeight: 464 })
  assert.deepEqual(menuPlace({ x: 20, y: 200 }, size, window, true), { left: 20, top: 30, maxHeight: 442 })
  assert.match(read('ui/popup-menu.tsx'), /overflowY: 'auto'/)
})
test('the main menu\'s own picture stands below the window\'s buttons', () => {
  assert.match(read('styles/window.css'), /:root\[data-platform="macOS"\]:not\(\[data-full-screen="true"\]\) \.main-menu-cover \{ height: calc\(var\(--main-menu-cover\) \+ 12px\) \}/)
})
test('the viewer\'s time is cut with dots, not in the middle of a letter', () => {
  assert.match(read('styles/info.css'), /\.media-viewer-meta span \{ [^}]*overflow: hidden; text-overflow: ellipsis; white-space: nowrap/)
})
test('the emoji of a box («빠른 반응») are no wider than the box in a narrow window; in a menu they keep their width', () => {
  assert.match(read('styles/history.css'), /\.box \.reaction-panel \{ max-width: 100% \}/)
  assert.match(read('styles/history.css'), /\.reaction-panel \{ width: 304px;/)
})

// The review, 12-26 02:35 «예»: the empty ring of a picked person stood 1.1 : 1 on a dark box (1.4 on light and black) — not to be seen before it was chosen.
test('an empty ring to choose by can be seen on a box, in the light, the dark and the black look', () => {
  const read = (file: string): string => readFileSync(`src/renderer/src/styles/${file}`, 'utf8'), ring = /\n\.round-check \{[^}]*border: 2px solid var\((--[a-z-]+)\)/.exec(read('base.css'))
  assert.ok(ring, 'a ring'); assert.match(read('base.css'), /\.round-check\.checked \{ background: var\(--accent\); border-color: var\(--accent\) \}/, 'chosen: blue as before')
  const values = (name: string): string[] => [...read('tokens.css').matchAll(new RegExp(`\\n\\s*${name}: (#[0-9A-Fa-f]{6});`, 'g'))].map(match => match[1]!)
  const light = (hex: string): number => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
    .reduce((sum, value, at) => sum + value * [.2126, .7152, .0722][at]!, 0)
  const rings = values(ring![1]!), cards = values('--card'); assert.equal(cards.length, 3); assert.equal(rings.length, 3)
  rings.forEach((color, at) => { const pair = [light(color), light(cards[at]!)].sort((one, two) => two - one); const ratio = (pair[0]! + .05) / (pair[1]! + .05); assert.ok(ratio >= 3, `${color} on ${cards[at]}: ${ratio.toFixed(2)}`) })
})

// «전달 1 · 삭제 1» stood black on the app's blue in a room with a picture theme: the bar is in the title row, whose fills stay the app's
// (chat-themes.css: the theme's variables stop at both bars), but its words took the ink of the theme's own bright accent.
test('what stands in the title row takes no ink of the room\'s theme', () => {
  const themes = readFileSync('src/renderer/src/styles/chat-themes.css', 'utf8'), css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
  assert.match(themes, /\.history-widget\[data-chat-picture\] > :not\(\.top-bar, \.compose\) \{\s*--accent: var\(--theme-accent\)/)
  assert.doesNotMatch(themes, /\.selection-bar/); assert.match(css, /\.selection-bar-button \{[^}]*background: var\(--accent\); color: #fff/)
})

// In the smallest window a story is 236 wide and its six reactions were 278: the last one and the reply's «보내기» were pushed out of it.
test('a story\'s reactions draw together and leave the reply its button in the smallest window', () => {
  const css = readFileSync('src/renderer/src/styles/stories.css', 'utf8')
  assert.match(css, /\n\.story-reactions button \{ flex: 0 1 38px; min-width: 0; height: 38px;/)
  assert.match(css, /\n\.story-bottom \{[^}]*grid-template-columns: minmax\(0, 1fr\)/)
})

// The boxes no press leads to with the made-up account (test/harness/boxes.ts), opened by their names.
const css = (name: string): string => read(`styles/${name}.css`)
test('a list inside a box gives way in a low window: one bar, not a list that rolls inside a box that rolls', () => {
  assert.match(css('info'), /^\.peer-list \{ max-height: min\(420px, calc\(100vh - 260px\)\);/m)
  assert.match(css('info'), /^\.box-content:has\(> \.box-note\) \.peer-list \{ max-height: min\(420px, calc\(100vh - 310px\)\) \}/m, 'words above it take their two lines')
  assert.match(css('info'), /^\.translate-target-list \{ display: grid; max-height: min\(420px, calc\(100vh - 260px\)\);/m)
  for (const name of ['deferred-list', 'reaction-people', 'sticker-pack-grid']) assert.match(css('history'), new RegExp(`^\\.${name} \\{[^}]*max-height: min\\(360px, calc\\(100vh - 260px\\)\\)`, 'm'), name)
  assert.match(css('history'), /^\.forward-options-preview \{ max-height: max\(72px, min\(46vh, calc\(100vh - 420px\)\)\);/m)
})
test('a group\'s invite link keeps its words in a narrow window: its three buttons go under them together', () => {
  assert.match(read('boxes/group-invite-box.tsx'), /<span className="group-invite-actions">\s*<button[^\n]*\n[\s\S]{0,700}?<\/span>\}/)
  assert.match(css('info'), /^\.group-invite-row \{ display: flex; flex-wrap: wrap;/m)
  assert.match(css('info'), /^\.group-invite-text \{ display: grid; flex: 1 1 130px; min-width: 0 \}/m)
  assert.match(css('info'), /^\.group-invite-actions \{ display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; min-width: 0; margin-left: auto \}/m)
})
test('a photo is cut with its zoom in sight in a low window', () => {
  assert.equal(cropFrameWidth('square', 1, 800), 280); assert.equal(cropFrameWidth('cover', 3, 800), 300)
  assert.equal(cropFrameWidth('square', 1, 480), 254); assert.equal(cropFrameWidth('cover', 3, 480), 300, 'a cover is low as it is')
  assert.equal(cropFrameWidth('square', 1, 300), 160, 'never too small to aim at')
})
test('every button at a box\'s foot has the look of the others, and a quiet link does not turn red under the pointer', () => {
  for (const name of ['settings/problem-report-box.tsx', 'settings/security-boxes.tsx']) assert.doesNotMatch(read(name), /className="button"/, name)
  assert.match(css('auth'), /^\.intro-link:hover \{ color: var\(--accent\) \}/m)
  assert.match(css('info'), /^\.forum-add input \{[^}]*border: 1px solid var\(--composer-border\); background: var\(--composer-fill\); color: var\(--composer-text\) \}/m)
})

// 12-27, the invite box opened with a link already made: the link's own length widened the box's one column.
test('a made invite link gives way inside its box, and its buttons stay in it', () => {
  assert.match(read('styles/info.css'), /\n\.invite-box \.box-content \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/)
  assert.match(read('styles/info.css'), /\.invite-link-card span \{ flex: 1; min-width: 0 \}/)
})
