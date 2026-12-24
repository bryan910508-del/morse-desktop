import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { selectUpTo } from '../../src/shared/message-selection'

// P2 gaps-4 #6 (review 11-28 13:0x 3): while messages are chosen, the menu on another one has no «select up to here», where
// tdesktop's does (history_inner_widget.cpp:3236-3287 lng_context_select_msg_bulk): from the chosen message nearest to it
// up to it, every message between, as many as fit under MaxSelectedItems 100 (config.h:13).
test('from the nearest chosen one to this one, both ways, at most 100 in all; nothing new is no change', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  assert.deepEqual(selectUpTo(ids, ['b'], 'e'), ['b', 'c', 'd', 'e'])
  assert.deepEqual(selectUpTo(ids, ['e'], 'b'), ['e', 'b', 'c', 'd'])
  // The nearest chosen one decides the side.
  assert.deepEqual(selectUpTo(ids, ['a', 'f'], 'e'), ['a', 'f', 'e'])
  assert.equal(selectUpTo(ids, [], 'c'), null)
  assert.equal(selectUpTo(ids, ['c'], 'c'), null)
  assert.equal(selectUpTo(ids, ['c'], 'zz'), null)
  const many = Array.from({ length: 150 }, (_, index) => `m${index}`)
  assert.equal(selectUpTo(many, ['m0'], 'm149')!.length, 100)
})

test('the chosen messages’ menu, on one not chosen: «여기까지 선택» at its end', () => {
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /const upTo = selectionRef\.current\.includes\(message\.id\) \? null : selectUpTo\(selectable, selectionRef\.current, message\.id\)/)
  assert.match(history, /\.concat\(upTo \? \[\{ label: tr\('여기까지 선택'\), icon: <CheckCheck size=\{18\} \/>, onSelect: \(\) => setSelection\(upTo\) \}\] : \[\]\)\)/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  assert.ok(en['여기까지 선택'] && ru['여기까지 선택'])
})
