import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// Chat themes (user 12-07 11:0x «권장대로» — «상단바 색을 바꿔버리면 디자인이 바뀐다», contracts/chat-themes-decisions.md 12-07
// 11:1x 덧; review 12:1x ①, the three apps alike): the chat's title bar is the same in every theme — «클래식»'s bar (the mode's
// card and words, contrast as the mode's), not the theme's tinted glass. The theme's colours stop at the title bar; the compose
// bar keeps the theme's glass (reported as a table to the review).

test('TH-1 the title bar is not painted with the theme', () => {
  const css = readFileSync('src/renderer/src/styles/chat-themes.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  // Review 12:3x (b0107-theme-bars-light): the compose bar is left out the same way.
  assert.doesNotMatch(css.replace(/:not\(\.top-bar, \.compose\)/g, ''), /\.top-bar/, 'no theme rule reaches the title bar')
  // The theme's words and accent are given to the column's parts below the title bar, not to the title bar.
  assert.match(css, /\.history-widget\[data-chat-picture\] > :not\(\.top-bar, \.compose\) \{[^}]*--accent: var\(--theme-accent\);[^}]*--text: var\(--theme-text\);/)
})
