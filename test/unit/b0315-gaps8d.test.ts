import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as reach from '../../src/renderer/src/dialogs/list-reach'

// P2 gaps-8 #4 (reports/desktop/2026-12-05-p2-gaps-8.md, «정함(권장)») @42f8a36d4: a message sent from this device in a chat
// that is not pinned brings the list back up to just below the pinned rows, where that chat now stands (Dialogs::Widget
// HistoryUpdate::Flag::MessageSent → jumpToTop(true), dialogs_widget.cpp:481-496 · :2689-2716) — not while a search is typed,
// and not when the list is already above that point.
const mod = reach as unknown as Record<string, unknown>

test('G8D-1 just below the pinned rows, only when the list is further down', () => {
  const to = mod.belowPinnedTop as ((scrollTop: number, viewHeight: number, rowHeight: number, pinnedRows: number) => number | null) | undefined
  assert.equal(typeof to, 'function', 'list-reach.ts belowPinnedTop')
  // min = (62 * (2*2 + 1) - 400) / 2 = -45 → 0
  assert.equal(to!(1000, 400, 62, 2), 0)
  // min = (62 * (10*2 + 1) - 400) / 2 = 451
  assert.equal(to!(1000, 400, 62, 10), 451)
  assert.equal(to!(451, 400, 62, 10), null, 'already there or above: no jump')
  assert.equal(to!(0, 400, 62, 0), null)
})

test('G8D-2 a new item in this device\'s outgoing queue is a message sent; the first look at a chat is not', () => {
  const sent = mod.sentNow as ((before: ReadonlySet<string> | undefined, ids: readonly string[]) => boolean) | undefined
  assert.equal(typeof sent, 'function', 'list-reach.ts sentNow')
  assert.equal(sent!(undefined, ['a']), false, 'the queue as it was when first seen')
  assert.equal(sent!(new Set(['a']), ['a']), false)
  assert.equal(sent!(new Set(['a']), ['a', 'b']), true)
  assert.equal(sent!(new Set(['a', 'b']), ['b']), false, 'one gone is not one sent')
})

test('G8D-3 the list watches the outgoing queues and jumps for a chat that is not pinned, archived or searched', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /event\.type !== 'outgoing-changed' \|\| event\.accountUid !== accountUid/)
  assert.match(widget, /if \(!sentNow\(before, ids\)\) return/)
  assert.match(widget, /if \(query \|\| !dialog \|\| dialog\.archived \|\| dialogFlags\(accountUid, dialog\)\.pinned\) return/)
  assert.match(widget, /belowPinnedTop\(element\.scrollTop, element\.clientHeight, rowHeight, pinnedRange\?\.end \?\? 0\)/)
})
