import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { ChatMessage } from '../../src/shared/model'
import { nextVoice } from '../../src/renderer/src/history/voice-queue'

// backlog #71 (review 11-27 20:5x): a voice message keeps playing when its bubble leaves the screen or another chat is
// opened, and the next one plays after it, as Telegram's one player does.
// - The player is the window's, not the bubble's (tdesktop mainwidget.cpp:902-944 handleAudioUpdate/createPlayer: the
//   bar is made for whatever plays and stays across chats; its title opens the message's chat, :957-966).
// - At the end of a voice message the playlist moves on by one (media_player_instance.cpp:1432-1440
//   moveInPlaylist(data, 1, true)); the voice playlist is the chat's voice and round messages in order (:183
//   SharedMediaType::RoundVoiceFile), and a one-time message ends it (:619-623 ttlSeconds → false). Nothing next closes
//   the bar (mainwidget.cpp:421-436 tracksFinished → stopAndClose).

const at = (seconds: number) => ({ seconds, nanoseconds: 0, id: `m${seconds}` })
const message = (id: string, seconds: number, kind: ChatMessage['kind'], extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id, position: at(seconds), kind, system: false, version: '1:0',
  attachments: kind === 'text' ? [] : [{ index: 0, kind: kind === 'voice' ? 'voice' : 'video', name: id, available: true, blind: false }], ...extra
} as unknown as ChatMessage)

test('the next voice message after the one that ended, in the chat\'s order', () => {
  const list = [message('a', 1, 'voice'), message('t', 2, 'text'), message('b', 3, 'voice'), message('c', 4, 'voice')]
  assert.equal(nextVoice(list, 'a')?.id, 'b', 'a text between is passed over')
  assert.equal(nextVoice(list, 'b')?.id, 'c')
  assert.equal(nextVoice(list, 'c'), null, 'the newest ends the list')
  assert.equal(nextVoice([...list].reverse(), 'a')?.id, 'b', 'by position, whatever the array order')
  assert.equal(nextVoice(list, 'gone'), null, 'a message no longer in the window has no next')
})

test('a one-time, unavailable or round message ends the list instead of being passed over', () => {
  const blind = message('b', 3, 'voice', { attachments: [{ index: 0, kind: 'voice', name: 'b', available: true, blind: true }] } as Partial<ChatMessage>)
  assert.equal(nextVoice([message('a', 1, 'voice'), blind, message('c', 4, 'voice')], 'a'), null)
  const missing = message('b', 3, 'voice', { attachments: [{ index: 0, kind: 'voice', name: 'b', available: false, blind: false }] } as Partial<ChatMessage>)
  assert.equal(nextVoice([message('a', 1, 'voice'), missing], 'a'), null)
  const round = message('r', 3, 'video', { circular: true })
  assert.equal(nextVoice([message('a', 1, 'voice'), round, message('c', 4, 'voice')], 'a'), null, 'a round video plays only in its bubble here')
  assert.equal(nextVoice([message('a', 1, 'voice'), message('v', 2, 'video'), message('c', 4, 'voice')], 'a')?.id, 'c', 'an ordinary video is not in the list')
})

const bar = readFileSync('src/renderer/src/history/playback-bar.tsx', 'utf8')
const bubble = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
const voice = bubble.slice(bubble.indexOf('function VoicePlayer('), bubble.indexOf('// MorseVoiceTranscriptService'))
const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')

test('the player holds the voice message itself: its bytes are copied out of the open room, so leaving the room or the bubble does not stop it', () => {
  assert.match(bar, /export async function playVoice\(accountUid: string, chatId: string, message: ChatMessage\): Promise<void>/)
  assert.match(bar, /URL\.createObjectURL\(await \(await fetch\(ready\.url\)\)\.blob\(\)\)/)
  assert.match(bar, /void window\.morse\.closeMedia\(accountUid, requestId\)/)
  assert.match(bar, /URL\.revokeObjectURL\(/)
  assert.match(voice, /void playVoice\(accountUid, chatId, message\)/)
  assert.doesNotMatch(voice, /endPlayback\(audio\.current\)/, 'the bubble no longer ends what it started')
  assert.doesNotMatch(voice, /new Audio\(/)
  // The player's copy is a blob: URL made by the page itself — media only; images, fetches and the rest stay as they were.
  const html = readFileSync('src/renderer/index.html', 'utf8')
  assert.match(html, /media-src 'self' morse:\/\/app blob:;/)
  assert.match(html, /img-src 'self' data: morse:\/\/app;/)
  assert.match(html, /connect-src 'self' http:\/\/localhost:\* ws:\/\/localhost:\*;/)
})

test('at the end the next voice message of the open chat plays; with none, or the chat closed, the bar closes', () => {
  assert.match(bar, /export function setVoicePlaylist\(accountUid: string, chatId: string, messages: readonly ChatMessage\[\] \| null\): void/)
  assert.match(bar, /const next = playlist && playlist\.accountUid === ended\.accountUid && playlist\.chatId === ended\.chatId \? nextVoice\(playlist\.messages, ended\.messageId\) : null/)
  assert.match(widget, /useEffect\(\(\) => \{ setVoicePlaylist\(accountUid, chatId, history\.messages\); return \(\) => setVoicePlaylist\(accountUid, chatId, null\) \}, \[accountUid, chatId, history\.messages\]\)/)
})

test('the bar shows in every chat of the account, its title opens the message\'s chat, and a lock or another account stops it', () => {
  assert.match(widget, /<PlaybackBar accountUid=\{accountUid\} chatId=\{chatId\} \/>/)
  assert.match(bar, /if \(!playback \|\| playback\.accountUid !== accountUid\) return null/)
  assert.match(bar, /controller\.openChatAt\(accountUid, playback\.chatId, playback\.messageId\)/)
  assert.match(bar, /snapshot\?\.appLock\.locked \|\| snapshot\?\.activeAccountUid !== current\.accountUid/)
})
