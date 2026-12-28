import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

// #981 (the user, 12-26 01:36, on 0.241.63): in a narrow window the traffic lights stood in the same line as the room's bar and took 80 px of it, so the
// name was cut to «…», and «뒤로» of the panel over the room lay under them. #1153 (the user, 12-28 02:35): beside the list they still stood in one line
// with what the bar holds. At every width the bars grow 28 px above their line now, all alike, and the lights stand in that.
const css = readFileSync('src/renderer/src/styles/window.css', 'utf8')
const mac = ':root[data-platform="macOS"]:not([data-full-screen="true"]) '

test('at every width every bar of the window grows 28 px above its line, so the lines under them meet; none on Windows or in full screen', () => {
  assert.ok(css.includes(`${mac}:is(.window, .third-layer) .top-bar { height: calc(var(--top-bar) + 28px); padding-top: 28px }`))
  assert.equal(css.match(/28px\); padding-top: 28px/g)?.length, 1)
  assert.equal(css.match(/^[^\n{]*\.top-bar\b[^\n{]*\{[^}]*padding-top/gm)?.length, 1, 'one rule for them all')
})
test('no bar gives up its left side; the viewer, which has none, keeps the lights their room', () => {
  assert.ok(css.includes(`${mac}.media-viewer-top { padding-left: 80px }`)); assert.equal(css.match(/padding-left: 80px/g)?.length, 1)
})
test('every bar is the first thing of its column: one lower down would grow for nothing', () => {
  const root = 'src/renderer/src', bars: string[] = []
  for (const file of (readdirSync(root, { recursive: true }) as string[]).filter(path => path.endsWith('.tsx'))) {
    const lines = readFileSync(`${root}/${file}`, 'utf8').split('\n')
    lines.forEach((line, index) => {
      if (!/className=(?:"|\{`)top-bar(?:"|\$| )/.test(line)) return
      bars.push(file)
      // Above it: what opens the column, the swipe-back mark and a room's background, which take no height — nothing else.
      const above = lines.slice(Math.max(0, index - 14), index).filter(text => /^\s*<(?!\/)/.test(text)).map(text => text.trim().split(/[\s>]/)[0])
      assert.ok(above.every(tag => ['<SwipeBack', '<div', '<BackgroundSurface', '<ThemeMotion'].includes(tag!)), `${file}:${index + 1} ${above.join(' ')}`)
    })
  }
  assert.ok(bars.length >= 12, String(bars.length))
})
test('while messages are chosen the buttons for them stand in the same bar, so nothing under it moves', () => {
  for (const file of ['history/history-widget.tsx', 'channels/channel-inquiry-panel.tsx']) {
    const source = readFileSync(`src/renderer/src/${file}`, 'utf8')
    assert.equal(source.match(/<SelectionBar\b/g)?.length, 1); assert.match(source.slice(source.lastIndexOf('<header', source.indexOf('<SelectionBar'))), /^<header className=(?:"|\{`)top-bar(?:(?!<\/header>)[\s\S])*?<SelectionBar\b/)
  }
  assert.match(readFileSync('src/renderer/src/styles/history.css', 'utf8'), /\.selection-bar \{ display: flex; flex: 1; min-width: 0; align-items: center; gap: 8px \}/, 'no height of its own')
})
