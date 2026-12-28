import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import * as React from 'react'
import { inquiryRowState, setInquiryRowState, useInquiryRowStates } from '../../src/renderer/src/dialogs/inquiry-row-state'
import { sameDialogRow } from '../../src/renderer/src/dialogs/dialogs-widget'

// #1035 (12-26, measured): at every roll of the chat list all its rows were made anew (500 chats) and the thirty on screen drawn again — a third of
// what the app computed then. The list is made when something of it changed, a row drawn when something it shows is another.
const internals = (React as unknown as Record<string, { H: unknown }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!
function kept(uid: () => string) {
  let last: { call: unknown; deps: unknown[] } | null = null
  const hooks = { useSyncExternalStore: (_: unknown, get: () => unknown) => get(),
    useCallback: (call: unknown, deps: unknown[]) => { if (!last || deps.some((each, at) => !Object.is(each, last!.deps[at]))) last = { call, deps }; return last.call } }
  return () => { const before = internals.H; internals.H = hooks; try { return useInquiryRowStates(uid()) } finally { internals.H = before } }
}

test('the inquiry rows\' states are one function until one of them changes, or the account does', () => {
  const held = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => { held.set(key, value) }, removeItem: (key: string) => { held.delete(key) } } })
  let uid = 'me'
  const draw = kept(() => uid), first = draw()
  assert.equal(draw(), first); assert.equal(first('sub_inq_1').archived, false)
  setInquiryRowState('me', 'sub_inq_1', { archived: true })
  const second = draw(); assert.notEqual(second, first); assert.equal(second('sub_inq_1').archived, true); assert.equal(draw(), second)
  uid = 'other'; const other = draw(); assert.notEqual(other, second); assert.equal(other('sub_inq_1').archived, false)
  assert.equal(inquiryRowState('me', 'sub_inq_1').archived, true)
})

test('a chat row is drawn again for each thing it shows, and for nothing else', () => {
  const dialog = { id: 'a' } as never, menu = (): void => {}, place = { transform: 'translateY(66px)', height: 66 }
  const row = { dialog, active: false, style: place, index: 1, flags: { pinned: false, unread: 0, marked: false }, time: '오후 3:00', onMenu: menu }
  assert.equal(sameDialogRow(row, { ...row, style: { ...place }, flags: { ...row.flags } }), true)
  for (const other of [{ dialog: { id: 'a' } as never }, { active: true }, { index: 2 }, { time: '어제' }, { onMenu: () => {} }, { onChosen: () => {} }, { style: { ...place, transform: 'translateY(132px)' } },
    { style: { ...place, zIndex: 1 } }, { flags: { pinned: true, unread: 0, marked: false } }, { flags: { pinned: false, unread: 1, marked: false } }, { flags: { pinned: false, unread: 0, marked: true } }])
    assert.equal(sameDialogRow(row, { ...row, ...other }), false, JSON.stringify(other))
})

test('the rows of the list are given the same menu each time, their time in words', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /const menuNow = useRef\(openMenu\); menuNow\.current = openMenu/)
  assert.match(widget, /const openRowMenu = useCallback\(\(dialog: DialogSummary, point: \{ x: number; y: number \}\): void => menuNow\.current\(dialog, point\), \[\]\)/)
  assert.match(widget, /flags=\{dialogFlags\(accountUid, row\.dialog\)\} time=\{rowTime\(row\.dialog\)\} onMenu=\{openRowMenu\}/)
  assert.match(widget, /\n\}, sameDialogRow\)\n/)
})
