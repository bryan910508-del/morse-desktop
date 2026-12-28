// Carried from the line after March (tests of a78afd424).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// A2 (gaps-81 A2): a menu item that opens a box in the same click (about 27 `onSelect: () => show…Box`) lost the focus — the
// menu's own clean-up put the focus back on what was focused before the menu, out of the new box, so the box's Tab trap did not
// hold and closing it left the focus nowhere. One path for all of them: the item gives the focus back to the menu's opener
// before it runs (so a box opened then returns there when it closes), and the menu's clean-up gives it back only when nothing
// else has taken it.
test('D86b-A2 a box opened from a menu item keeps the focus and gives it back', () => {
  const menu = readFileSync('src/renderer/src/ui/popup-menu.tsx', 'utf8')
  assert.match(menu, /const previous = keyboard\.current \?\?= document\.activeElement/)
  assert.match(menu, /if \(previous\?\.isConnected && \(!document\.activeElement \|\| document\.activeElement === document\.body\)\) previous\.focus\?\.\(\{ preventScroll: true \}\)/)
  assert.match(menu, /onClick=\{\(\) => \{ const back = keyboard\.current; if \(back\?\.isConnected\) back\.focus\?\.\(\{ preventScroll: true \}\); popupMenu\.close\(\); entry\.onSelect\(\) \}\}/)
})
