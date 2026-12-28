// Carried from the line after March (tests of bb26bde99).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as selection from '../../src/shared/message-selection'

// S2: a click chose past 100 — then neither «전달» nor «삭제» could take the choice, the bar went and the window stayed choosing.
// Drag and «여기까지 선택» stop at 100; tdesktop's every way stops there (history_inner_widget.cpp:6021-6039, MaxSelectedItems
// 100, config.h:13).
test('G35-S2 a click chooses no more than 100 messages; taking one off still works', () => {
  const toggle = (selection as unknown as { toggleSelection?: (list: readonly string[] | null, id: string) => string[] }).toggleSelection
  assert.equal(typeof toggle, 'function', 'message-selection.ts toggleSelection')
  const hundred = Array.from({ length: 100 }, (_, index) => `m${index}`)
  assert.deepEqual(toggle!(hundred, 'm100'), hundred, 'the 101st is not added')
  assert.deepEqual(toggle!(hundred, 'm5'), hundred.filter(id => id !== 'm5'), 'one chosen is taken off')
  assert.deepEqual(toggle!(null, 'a'), ['a'])
  assert.deepEqual(toggle!(['a'], 'b'), ['a', 'b'])
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /setSelection\(list => toggleSelection\(list, message\.id\)\)/)
})
