import assert from 'node:assert/strict'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { desktop } from '../../src/renderer/src/app/store'
import { PinnedBar } from '../../src/renderer/src/history/pinned-bar'
import { createPinFollow } from '../../src/renderer/src/history/pin-follow'
import { mounted, settle } from './mounted'

// #1035 (12-26, measured): the bar was drawn at once for every message the room was rolled past, and the room's own drawing with it (140 for 100 in
// three seconds). It is drawn when the pin it shows is another; what it shows, and what a press does, stay as they were (#234).
const at = (n: number) => ({ id: `m${n}`, seconds: 1000 + n, nanoseconds: 0 })
const pin = (n: number) => ({ id: `m${n}`, forMe: true, forAll: false, status: 'ready', preview: `글 ${n}`, position: at(n) })

function bar(numbers: number[]) {
  const jumped: string[] = []
  Object.assign(globalThis, { window: Object.assign((globalThis as { window?: object }).window ?? {}, { morse: { jumpPinned: async (_: string, __: string, id: string) => { jumped.push(id) } } }) })
  Object.assign(desktop as unknown as { current: unknown }, { current: { revision: 1, activeAccountUid: 'me', dialogs: [], openDialogs: [], pinnedMessages: { chatId: 'c', limit: 100, items: numbers.map(pin) } } })
  const follow = createPinFollow(); let drawn = 0
  const shown = mounted(createElement(function Counted(props: Parameters<typeof PinnedBar>[0]) { drawn++; return PinnedBar(props) }, { accountUid: 'me', chatId: 'c', follow }))
  return { follow, shown, jumped, get drawn() { return drawn } }
}

test('rolled past messages with the same pin, the bar is not drawn; at the next pin it is', () => {
  const one = bar([10, 20, 30]); one.follow.setBottom(at(35) as never)
  assert.match(one.shown.text, /글 30/); const before = one.drawn
  for (const n of [34, 33, 32, 31, 30]) one.follow.setBottom(at(n) as never)
  assert.equal(one.drawn, before)
  one.follow.setBottom(at(29) as never); assert.equal(one.drawn, before + 1); assert.match(one.shown.text, /글 20/)
  one.follow.setBottom(at(5) as never); assert.match(one.shown.text, /글 10/)
  one.shown.end()
})

test('without a pin, rolling draws nothing', () => {
  const none = bar([]), before = none.drawn
  for (let n = 40; n > 20; n--) none.follow.setBottom(at(n) as never)
  assert.equal(none.drawn, before); none.shown.end()
})

test('a pressed pin shows the one before it until the person scrolls down, or the view goes above it once there', async () => {
  const one = bar([10, 20, 30]); one.follow.setBottom(at(35) as never)
  one.shown.press('글 30'); await settle(); assert.deepEqual(one.jumped, ['m30']); assert.match(one.shown.text, /글 20/)
  one.follow.setBottom(at(32) as never); assert.match(one.shown.text, /글 20/)
  one.follow.setBottom(at(25) as never); assert.match(one.shown.text, /글 20/)
  one.follow.setBottom(at(31) as never); assert.match(one.shown.text, /글 30/, 'let go once the view went above it')
  one.shown.press('글 30'); await settle(); assert.match(one.shown.text, /글 20/)
  one.follow.scrolledDown(); assert.match(one.shown.text, /글 30/)
  one.shown.end()
})
