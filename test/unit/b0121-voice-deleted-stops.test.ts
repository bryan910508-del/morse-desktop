import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { ChatMessage } from '../../src/shared/model'
import * as queue from '../../src/renderer/src/history/voice-queue'

// Release security pass ② P3 (reports/desktop/2026-12-01-day-lines.md, «재생 중 음성 지움»): since #71 the player keeps its own
// copy of a voice message, so one deleted while it plays — for everyone by its sender, or here — played on to the end.
// Telegram's player stops and clears when the item it plays is removed (tdesktop media_player_instance.cpp:349-357
// itemRemoved → stopAndClear). The open chat's window is all the page sees; a message that leaves it from between two
// neighbours still there (or from an edge while the other edge stays) was removed, one that leaves as the window moves
// (scrolling, another chat) was not, and plays on as before.
const at = (seconds: number) => ({ seconds, nanoseconds: 0, id: `m${seconds}` })
const message = (id: string, seconds: number, kind: ChatMessage['kind'] = 'voice'): ChatMessage => ({
  id, position: at(seconds), kind, system: false, version: '1:0',
  attachments: kind === 'text' ? [] : [{ index: 0, kind: 'voice', name: id, available: true, blind: false }]
} as unknown as ChatMessage)
type Removed = (before: readonly ChatMessage[], after: readonly ChatMessage[], id: string) => boolean
const removed = (queue as unknown as { removedFromWindow?: Removed }).removedFromWindow

test('V-1 a message gone from between neighbours still there was removed', () => {
  assert.equal(typeof removed, 'function', 'voice-queue.ts removedFromWindow')
  const window = [message('a', 1, 'text'), message('v', 2), message('b', 3, 'text'), message('c', 4, 'text')]
  assert.equal(removed!(window, window.filter(m => m.id !== 'v'), 'v'), true)
  assert.equal(removed!(window, [...window].reverse().filter(m => m.id !== 'v'), 'v'), true, 'by position, whatever the order')
  assert.equal(removed!(window, window.filter(m => m.id !== 'v' && m.id !== 'b'), 'v'), false, 'a neighbour gone too: not sure, plays on')
  assert.equal(removed!(window, window, 'v'), false, 'still there')
})

test('V-2 the newest (or oldest) message removed while the other end stays; the window moving is not a removal', () => {
  const window = [message('a', 1, 'text'), message('b', 2, 'text'), message('v', 3)]
  assert.equal(removed!(window, window.slice(0, 2), 'v'), true, 'the newest voice message deleted')
  const top = [message('v', 1), message('a', 2, 'text'), message('b', 3, 'text')]
  assert.equal(removed!(top, top.slice(1), 'v'), true, 'the oldest in the window deleted')
  const older = [message('x', -1, 'text'), message('y', 0, 'text'), message('a', 1, 'text'), message('b', 2, 'text')]
  assert.equal(removed!(window, older, 'v'), false, 'scrolled up: the window moved, the newest went with it')
  assert.equal(removed!(window, [message('n', 9, 'text')], 'v'), false, 'another page')
  assert.equal(removed!(window, [], 'v'), false, 'the window emptied (closing)')
  assert.equal(removed!([message('v', 1)], [], 'v'), false)
  assert.equal(removed!(window, window.slice(0, 2), 'other'), false, 'not in the window before')
})

test('V-3 the open chat\'s window stops the player when the message it plays is removed from it', () => {
  const bar = readFileSync('src/renderer/src/history/playback-bar.tsx', 'utf8')
  const set = bar.slice(bar.indexOf('export function setVoicePlaylist('), bar.indexOf('export async function playVoice('))
  assert.match(set, /removedFromWindow\(before\.messages, messages, current\.messageId\)/)
  assert.match(set, /current\.accountUid === accountUid && current\.chatId === chatId/)
  assert.match(set, /endPlayback\(current\.element\)/)
})
