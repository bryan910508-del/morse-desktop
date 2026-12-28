import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-11 #7 (reports/desktop/2026-12-05-p2-gaps-11.md, «정함(권장)») @42f8a36d4: the right button on text chosen inside
// one message opens that message's menu with «선택한 부분 복사» in place of the whole text's copy (HistoryInner::
// showContextMenu, history_inner_widget.cpp:2828-2855 isUponSelected = 1 only over the chosen text · :3547-3583 reply,
// copy selected — not under copy restriction — then the item's actions). Elsewhere, or across messages, as before.
test('G11E-1 the message row hands the chosen text over when the pointer is on it, inside this one message', () => {
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /export interface MessageMenuTarget \{ link\?: MessageLink; part\?: number; selectedText\?: string \}/)
  assert.match(message, /export function chosenTextAt\(element: HTMLElement, x: number, y: number\): string \| undefined \{/)
  assert.match(message, /if \(!element\.contains\(selection\.anchorNode\) \|\| !element\.contains\(selection\.focusNode\)\) return undefined/)
  assert.match(message, /Array\.from\(selection\.getRangeAt\(0\)\.getClientRects\(\)\)\.some\(rect => x >= rect\.left && x <= rect\.right && y >= rect\.top && y <= rect\.bottom\)/)
  assert.match(message, /selectedText: chosenTextAt\(event\.currentTarget, event\.clientX, event\.clientY\)/)
  assert.doesNotMatch(message, /if \(selection && !selection\.isCollapsed && event\.currentTarget\.contains\(selection\.anchorNode\)\) return/, 'no longer left to the system menu')
})

test('G11E-2 the menu copies the chosen part, never under protection or a secret message; the whole text\'s copy and the link\'s go', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const chosen = target\?\.selectedText && !message\.encrypted \? target\.selectedText : undefined/)
  assert.match(widget, /const copyChosen: MenuEntry \| null = chosen && !copyProtected \? \{ label: tr\('선택한 부분 복사'\)/)
  assert.match(widget, /const copyLink: MenuEntry \| null = link && !chosen \?/)
  assert.match(widget, /const copyMessage: MenuEntry \| null = text && !chosen && !message\.encrypted && !copyProtected \?/)
  assert.match(widget, /copyChosen,\n\s*copy: copyMessage,/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    assert.ok(table['선택한 부분 복사'], `${file}: «선택한 부분 복사»`)
  }
})
