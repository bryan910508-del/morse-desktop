import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Backlog 403 (the user 12-18, 0.241.59): a line break in the message field grew the field and shrank the chat background.
// The background stood in .history, which gives up the height every bar and the composer take, and filled that («cover»):
// 567 px high with one line, 468 with six, 618 with the pinned bar gone. tdesktop paints it for the whole chat widget —
// its width and the window content's height (window/section_widget.cpp:364-387 PaintBackground, history_widget.cpp:11592)
// — and the composer and the bars lie on it.
const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
const history = readFileSync('src/renderer/src/styles/history.css', 'utf8')
const all = ['tokens', 'window', 'history', 'chat-themes'].map(name => readFileSync(`src/renderer/src/styles/${name}.css`, 'utf8')).join('\n')
const rule = (selector: string): string => {
  const at = all.split('\n').find(line => line.startsWith(`${selector} {`)) ?? ''
  if (at.includes('}')) return at
  const from = all.indexOf(`\n${selector} {`)
  assert.ok(from >= 0, `${selector} has a rule`)
  return all.slice(from, all.indexOf('}', from))
}
const markup = widget.slice(widget.indexOf('<section ref={section} className="history-widget"'))
const list = markup.slice(markup.indexOf('<div className="history" ref={historyBox}'))

test('#403 the background and its motion stand in the whole chat column, not in the part the composer and bars leave', () => {
  const before = markup.slice(0, markup.indexOf('<header'))
  assert.match(before, /<div className="history-backdrop" aria-hidden="true">\s*<BackgroundSurface [^>]*\/>\s*<ThemeMotion [^>]*\/>\s*<\/div>\s*$/, 'first in the column, before the title bar')
  assert.doesNotMatch(list, /<BackgroundSurface|<ThemeMotion/)
  assert.equal(widget.match(/<BackgroundSurface /g)?.length, 1)
})

test('#403 it takes the column\'s own size and lies under everything in it', () => {
  assert.match(rule('.history-backdrop'), /position: absolute; inset: 0; z-index: -1/)
  assert.match(rule('.history-backdrop'), /pointer-events: none/)
  const column = rule('.history-widget')
  assert.match(column, /position: relative/)
  assert.match(column, /isolation: isolate/, 'under the column\'s content, yet over what is behind the column')
  assert.doesNotMatch(column, /background/)
  // The list lets it through, and nothing measures or holds a height for it.
  assert.doesNotMatch(rule('.history'), /background/)
  assert.doesNotMatch(rule('.history-scroll'), /background/)
})

test('#403 the bars and the composer cover it: each has a fill of its own, and the fills are solid', () => {
  for (const bar of ['.top-bar', '.compose', '.pinned-bar', '.peer-bar', '.category-bar', '.playback-bar', '.history-banner'])
    assert.match(rule(bar), /background: var\(--(card|window-bg|sheet)\)/, bar)
  for (const fill of ['card', 'window-bg', 'sheet']) {
    const values = [...all.matchAll(new RegExp(`^  --${fill}: ([^;]+);`, 'gm'))].map(match => match[1]!)
    assert.ok(values.length >= 3 && values.every(value => /^#[0-9A-F]{6}$/i.test(value)), `--${fill} ${values.join(' ')}`)
  }
  // The photo still fills by its own place (positionX/Y), here and in the box that chooses it.
  assert.match(history, /\.history-background-photo \{[^}]*object-fit: cover/)
})
