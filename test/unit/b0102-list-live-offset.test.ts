import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { observeElementOffset } from '@tanstack/react-virtual'
import { observeLiveOffset } from '../../src/renderer/src/ui/live-offset'

// One frame longer than 150 ms while a room opens: the list hears of a scroll, is put at its end, and «stopped» comes before that second scroll is told.
function told(observe: typeof observeLiveOffset): [number, boolean][] {
  const heard: [number, boolean][] = [], listeners: (() => void)[] = []
  let due: (() => void) | null = null
  const element = { scrollTop: 0, addEventListener: (_name: string, listener: () => void) => { listeners.push(listener) }, removeEventListener: () => {} }
  const targetWindow = { setTimeout: (run: () => void) => { due = run; return 1 }, clearTimeout: () => {} }
  observe({ scrollElement: element, targetWindow, options: { isScrollingResetDelay: 150 } } as never, (offset, scrolling) => { heard.push([offset, scrolling]) })
  element.scrollTop = 3183; for (const listener of listeners) listener()
  element.scrollTop = 4750; (due as (() => void) | null)?.()
  return heard
}
test('«stopped» tells where the list stands, not where it was last heard', () => {
  assert.deepEqual(told(observeLiveOffset), [[3183, true], [4750, false]])
  assert.deepEqual(told(observeElementOffset as typeof observeLiveOffset), [[3183, true], [3183, false]], 'the library alone: when this changes the wrapper can go')
})
test('every list the library lays out asks this', () => {
  for (const file of ['history/history-widget', 'dialogs/dialogs-widget']) assert.match(readFileSync(`src/renderer/src/${file}.tsx`, 'utf8'), /useVirtualizer\(\{\s*count: [^\n]*observeElementOffset: observeLiveOffset,/)
})
