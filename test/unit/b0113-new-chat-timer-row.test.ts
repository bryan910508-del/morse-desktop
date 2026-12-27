import assert from 'node:assert/strict'
import { test } from 'node:test'
import './b384-dom-stub'
import React, { type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { autoDeleteDefault } from '../../src/renderer/src/app/account-settings'
import { ui } from '../../src/renderer/src/app/ui'
import { showAutoDeleteDefaultsBox } from '../../src/renderer/src/boxes/auto-delete-box'
import { NewChatTimerEntry } from '../../src/renderer/src/settings/settings-box'

// The user's eyes (12-25), found by opening every row of the settings: «자동 삭제 메시지» stands on the chat settings, but the account's value was asked
// for on the privacy page alone. So the row said «off» for whatever the account had, and pressed before the value was there it opened nothing but a
// darkened window.
const external = React.useSyncExternalStore; Object.assign(React, { useSyncExternalStore: (subscribe: never, get: never) => external(subscribe, get, get), useEffect: (run: () => void) => { run() } })
let answer: Promise<number> = new Promise(() => {}); const asked: string[] = []
Object.assign(window, { morse: { accountAutoDeleteDefault: (uid: string) => { asked.push(uid); return answer } } })
const row = (): string => renderToStaticMarkup(React.createElement(NewChatTimerEntry, { accountUid: 'me' })).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')
const box = (): string => { showAutoDeleteDefaultsBox('me'); return renderToStaticMarkup(ui().layers.at(-1)!.render(() => {}) as ReactElement) }
const settle = async (): Promise<void> => { for (let turn = 0; turn < 8; turn++) await new Promise(resolve => setImmediate(resolve)) }

test('the row asks for the account\'s value where it stands, and says nothing of it until it is there', async () => {
  assert.equal(row(), '|자동 삭제 메시지|새 채팅 기본값|'); assert.deepEqual(asked, ['me'])
})

test('pressed before the value is there (or with no connection) the window has its choices, none of them marked', () => {
  const drawn = box()
  assert.match(drawn, /자동 삭제 메시지/); assert.equal([...drawn.matchAll(/role="radio"/g)].length > 3, true); assert.doesNotMatch(drawn, /aria-checked="true"/)
})

test('the value the account has, on the row and in the window; off is said when it is off', async () => {
  answer = Promise.resolve(86400); await autoDeleteDefault.load('me'); await settle()
  assert.match(row(), /새 채팅 기본값 · 1일/); assert.equal([...box().matchAll(/aria-checked="true"/g)].length, 1)
  answer = Promise.resolve(0); await autoDeleteDefault.load('me'); await settle()
  assert.match(row(), /새 채팅 기본값 · 자동 삭제 꺼짐/)
})
