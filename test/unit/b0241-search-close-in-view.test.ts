import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// The room's search stands in the third column, 292 to 392 wide (main-window.tsx thirdMin · thirdMax). Its field could not get narrower than the input's own
// width (about 211), so in a column under 375 «검색 닫기» was pushed out of the window: a window under about 1165 wide, or the column dragged narrower.
// Measured in the browser: at 292 the button ended 83 px past the edge, now 8 px inside it as at 392.
const css = (name: string): string => readFileSync(`src/renderer/src/styles/${name}.css`, 'utf8')
test('a search field beside buttons gives way to them', () => {
  for (const [file, rule] of [['info', '.side-search'], ['base', '.contacts-search-row .search-field'], ['dialogs', '.dialogs .search-field']] as const) {
    const body = css(file).split('\n').find(line => line.startsWith(`${rule} {`)) ?? ''
    assert.match(body, /flex: 1;/, rule); assert.match(body, /min-width: 0/, rule)
  }
})
// The channels' search says «Поиск по названию и ключевым словам» in Russian: longer than the field at any width of the list, and cut inside a letter.
test('the hint of a search field, too long for it, ends in three dots', () => { assert.match(css('base'), /\n\.search-field input \{[^}]*text-overflow: ellipsis/) })
