import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChatTyping } from '../../src/main/accounts/chat-typing'
import { AccountSession } from '../../src/main/accounts/session'
import { tr } from '../../src/shared/i18n'

// P2 gaps 11-27 #10 (review 15:2x — Telegram's form): a group's header says who is typing, as tdesktop's does
// (history/view/history_view_send_action.cpp:243-254, painted in the top bar history_view_top_bar_widget.cpp:744): one
// person «{user} is typing», two «{user} and {second_user} are typing», more «{count} are typing»; a 1:1 «typing». The
// chat list's row uses the same words (it said a count for two), as tdesktop's dialog row takes the same send action.

const at = (ms: number) => ({ timestampValue: { seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1e6 } })
const watcher = (uid: string, typing: boolean, ms: number) => ({ name: `projects/talky-a38c3/databases/(default)/documents/chats/g1/watchers/${uid}`, fields: { typing: { booleanValue: typing }, typingAt: at(ms) } })

test('the words: one, two and more people; a 1:1 says only that they are typing', async () => {
  const line = (await import('../../src/shared/typing-line' as string).catch(() => null) as { typingLine?: (names: readonly string[] | undefined, group: boolean) => string } | null)?.typingLine
  assert.equal(typeof line, 'function', 'typing-line.ts typingLine')
  assert.equal(line!(undefined, false), tr('입력 중...'))
  assert.equal(line!(['민수'], false), tr('입력 중...'), 'a 1:1 names no one')
  assert.equal(line!(['민수'], true), tr('{0}님이 입력 중...', ['민수']))
  assert.equal(line!(['민수', '지영'], true), tr('{0}님과 {1}님이 입력 중...', ['민수', '지영']))
  assert.equal(line!(['민수', '지영', '하늘'], true), tr('{0}명이 입력 중...', [3]))
  assert.equal(line!([], true), tr('입력 중...'), 'a group with no name known')
})

test('main: the open room\'s watcher rows say who is typing, named as the room knows them, for a group only', () => {
  const typing = new ChatTyping('me', new AbortController().signal, () => {}) as unknown as { owner: unknown; snapshot(now?: number): { chatId: string; until: number; uids?: string[] } | null }
  const now = 1_800_000_000_000
  typing.owner = { chatId: 'g1', stop: () => {}, rows: new Map([['a', watcher('u2', true, now - 1000)], ['b', watcher('me', true, now - 500)], ['c', watcher('u3', true, now - 2000)], ['d', watcher('u4', false, now - 100)], ['e', watcher('u5', true, now - 9000)]]) }
  assert.deepEqual(typing.snapshot(now)?.uids, ['u2', 'u3'], 'others typing now, not this account, not stopped, not stale')
  const state = (AccountSession.prototype as unknown as { typingState(this: unknown): unknown }).typingState
  const owner = (kind: string) => ({ closed: false, locked: false, typing: { snapshot: () => ({ chatId: 'g1', until: 5, uids: ['u2', 'u9'] }) },
    selected: { dialog: { summary: { id: 'g1', kind }, participantNames: { u2: '민수' } } } })
  assert.deepEqual(state.call(owner('group')), { chatId: 'g1', until: 5, names: ['민수', tr('참여자')] })
  assert.deepEqual(state.call(owner('direct')), { chatId: 'g1', until: 5 }, 'a 1:1 carries no names')
})

test('the wiring: the header and the list row both say it with typingLine', () => {
  const typing = readFileSync('src/renderer/src/app/typing.ts', 'utf8')
  assert.match(typing, /export function useTyping\(chatId: string, group: boolean\): string \{/)
  assert.match(typing, /return until > Math\.max\(now, Date\.now\(\)\) \? typingLine\(names, group\) : ''/)
  assert.match(typing, /return typingLine\(entry\.names, group\)/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const typing = useTyping\(chatId, dialog\?\.kind === 'group'\)/)
  assert.match(widget, /: typing \? typing : /)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) assert.ok((JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>)['{0}님과 {1}님이 입력 중...'], file)
})
