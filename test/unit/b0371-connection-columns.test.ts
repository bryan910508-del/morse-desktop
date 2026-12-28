import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import './b384-dom-stub'
import { useShownConnection } from '../../src/renderer/src/app/connection'
import { desktop } from '../../src/renderer/src/app/store'
import { ChannelsWidget } from '../../src/renderer/src/channels/channels-widget'
import * as bar from '../../src/renderer/src/dialogs/connection-bar'
import { NotesWidget } from '../../src/renderer/src/notes/notes-widget'
import { mounted, type Drawn } from './mounted'

// #371 (Android's gaps-29 #3; Telegram's phones say it in every screen's title): what the connection is doing was said over the foot of the chat list alone.
// The channels and the notes take that list's place in the window's left column, and there nothing said that the network was gone.
const named = (all: Drawn[], name: string): Drawn | undefined => all.find(each => typeof each.type === 'function' && each.type.name === name)
let revision = 0
const world = (more: object): void => { desktop.replace({ revision: ++revision, activeAccountUid: 'me', dialogs: [], pendingDirects: [], preferences: {}, contacts: null, link: 'ready', linkRetryAt: null, ...more } as never) }

test('the channels and the notes say what the connection is doing, as the chat list does', () => {
  world({})
  for (const widget of [ChannelsWidget, NotesWidget]) {
    const one = mounted(createElement(widget as never, { accountUid: 'me' })), all = one.all
    assert.ok(named(all, 'ColumnConnection'), widget.name); assert.equal(named(all, 'ColumnConnection')!.props.accountUid, 'me'); one.end()
  }
  assert.match(readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8'), /<ColumnConnection accountUid=\{accountUid\} \/>/)
})
test('no network is said without a ring; a wait counts down and can be cut short; connected says nothing', async () => {
  const { ColumnConnection } = bar as unknown as { ColumnConnection: (props: { accountUid: string }) => unknown }
  world({}); const one = mounted(createElement(ColumnConnection as never, { accountUid: 'me' })), line = (): Record<string, unknown> => named(one.all, 'ConnectionBar')!.props
  assert.equal(line().label, '')
  world({ link: 'waiting-network' })
  // Shown once it has lasted a second, and never in the app's first three (shared/link-shown.ts).
  for (const end = Date.now() + 6000; line().label === '' && Date.now() < end;) await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(line().label, '네트워크 대기 중'); assert.equal(line().still, true); assert.equal(line().line, undefined)
  world({ link: 'connecting', linkRetryAt: Date.now() + 9000 }); assert.equal(line().label, '연결 중…'); assert.equal(line().still, false); assert.equal((line().line as Drawn).props.accountUid, 'me')
  world({ link: 'connecting', linkRetryAt: Date.now() - 1 }); assert.equal(line().line, undefined)
  world({}); assert.equal(line().label, ''); one.end()
})
// A timer may ring a part of a millisecond before its time (Chromium drops the part, Node rounds it): the state was then not yet old enough, and as nothing
// had changed no timer was set again — «네트워크 대기 중» never came, in the list and in a chat's header alike.
test('a timer that rings a moment early is set again, not the end of it', () => {
  const real = { now: performance.now.bind(performance), set: globalThis.setTimeout, clear: globalThis.clearTimeout }, timers: { run(): void; delay: number }[] = []
  let now = real.now() + 60_000
  world({}); performance.now = () => now
  globalThis.setTimeout = ((run: () => void, delay: number) => { timers.push({ run, delay }); return timers.length }) as never; globalThis.clearTimeout = (() => {}) as never
  try {
    let shown = ''; const one = mounted(createElement((() => { shown = useShownConnection(); return createElement('i') }) as never))
    now += 5000; world({ link: 'waiting-network' }); assert.equal(shown, 'ready'); assert.equal(timers.length, 1)
    now += 999.6; timers[0]!.run(); assert.equal(shown, 'ready', 'not a second yet'); assert.equal(timers.length, 2, 'set again'); assert.ok(timers[1]!.delay >= 0.4 && timers[1]!.delay <= 2, String(timers[1]!.delay))
    now += timers[1]!.delay; timers[1]!.run(); assert.equal(shown, 'waiting-network'); assert.equal(timers.length, 2); one.end()
  } finally { performance.now = real.now; globalThis.setTimeout = real.set; globalThis.clearTimeout = real.clear }
})
test('both columns hold the line over their own foot and keep the room for it at their end', () => {
  const css = ['dialogs', 'notes', 'channels'].map(name => readFileSync(`src/renderer/src/styles/${name}.css`, 'utf8')).join('\n')
  assert.match(css, /\.notes-widget \{ position: relative; /); assert.match(css, /\n\.dialogs \{ position: relative; /)
  for (const list of ['.notes-widget .dialogs-scroll', '.channel-home']) assert.equal(Number(css.match(new RegExp(`\\n${list.replaceAll('.', '\\.')} \\{ padding-bottom: (\\d+)px \\}`))?.[1]), bar.connectionBarRoom, list)
})
