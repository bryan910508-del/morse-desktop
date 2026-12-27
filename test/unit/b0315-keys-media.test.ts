import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { ChatMessage } from '../../src/shared/model'
import * as shortcutModule from '../../src/shared/shortcuts'
import { shortcutAccelerator, shortcutCommands, shortcutFor, shortcutLabel, shortcuts, type ShortcutCommand, type ShortcutInput } from '../../src/shared/shortcuts'
import * as queue from '../../src/renderer/src/history/voice-queue'

// P2 gaps-6 (review 12-05 14:03, «남은 S 셋 정함(권장)» — the table's S rows were used up, so three more of tdesktop's
// keys, server 0, @42f8a36d4 core/shortcuts.cpp):
// K1 Alt+↑/↓ go to the previous and next chat beside Ctrl+PageUp/PageDown (:512-515 alt+up / alt+down → ChatPrevious/Next).
// K2 Ctrl+Alt+Home/End go to the first and last chat (:516-517 ChatFirst / ChatLast; ⌘ in place of Ctrl on macOS, as Qt
//    reads «ctrl» there).
// K3 the keyboard's media keys play, pause, stop and step the voice message playing (:494-499 media play/pause/stop/
//    previous/next → Media::Player::Instance::setupShortcuts, media_player_instance.cpp:1449-1476, on the active type:
//    the voice while one plays, :231-240 getActiveType; previous/next = moveInPlaylist ∓1, :1211-1223).
const key = (over: Partial<ShortcutInput>): ShortcutInput => ({ key: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over })

test('KM-1 Alt+↑/↓ are the previous and next chat on both platforms; Ctrl/⌘+PageUp/PageDown stay', () => {
  for (const platform of ['macOS', 'Windows'] as const) {
    assert.equal(shortcutFor(key({ key: 'ArrowUp', altKey: true }), platform), 'previous-dialog', platform)
    assert.equal(shortcutFor(key({ key: 'ArrowDown', altKey: true }), platform), 'next-dialog', platform)
    assert.equal(shortcutFor(key({ key: 'ArrowUp', altKey: true, shiftKey: true }), platform), null, `${platform}: not with Shift`)
    assert.equal(shortcutFor(key(platform === 'macOS' ? { key: 'k', code: 'KeyK', altKey: true, metaKey: true } : { key: 'k', code: 'KeyK', altKey: true, ctrlKey: true }), platform), null, `${platform}: Alt still keeps other keys`)
  }
  assert.equal(shortcutFor(key({ key: 'PageUp', metaKey: true }), 'macOS'), 'previous-dialog')
  assert.equal(shortcutFor(key({ key: 'PageDown', ctrlKey: true }), 'Windows'), 'next-dialog')
  assert.match(shortcutLabel('previous-dialog', 'macOS'), /⌥ \+ ↑/)
  assert.match(shortcutLabel('next-dialog', 'Windows'), /Alt \+ ↓/)
})

test('KM-2 Ctrl/⌘+Alt+Home/End are the first and last chat, listed, in the menu and taken by the chat list', () => {
  assert.equal(shortcutFor(key({ key: 'Home', ctrlKey: true, altKey: true }), 'Windows'), 'first-dialog')
  assert.equal(shortcutFor(key({ key: 'End', ctrlKey: true, altKey: true }), 'Windows'), 'last-dialog')
  assert.equal(shortcutFor(key({ key: 'Home', metaKey: true, altKey: true }), 'macOS'), 'first-dialog')
  assert.equal(shortcutFor(key({ key: 'End', metaKey: true, altKey: true }), 'macOS'), 'last-dialog')
  assert.equal(shortcutFor(key({ key: 'Home', ctrlKey: true }), 'Windows'), null, 'not without Alt')
  assert.equal(shortcutAccelerator('first-dialog' as ShortcutCommand, 'Windows'), 'Control+Alt+Home')
  assert.equal(shortcutAccelerator('last-dialog' as ShortcutCommand, 'macOS'), 'Command+Alt+End')
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    for (const label of ['첫 대화', '마지막 대화']) assert.ok(table[label], `${file}: ${label}`)
  }
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /case 'first-dialog': case 'last-dialog':/)
})

const at = (seconds: number) => ({ seconds, nanoseconds: 0, id: `m${seconds}` })
const message = (id: string, seconds: number, kind: ChatMessage['kind'], extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id, position: at(seconds), kind, system: false, version: '1:0',
  attachments: kind === 'text' ? [] : [{ index: 0, kind: kind === 'voice' ? 'voice' : 'video', name: id, available: true, blind: false }], ...extra
} as unknown as ChatMessage)

test('KM-3 the previous voice message: in the chat\'s order, others passed over, one that cannot play ends it', () => {
  const previousVoice = (queue as unknown as Record<string, unknown>).previousVoice as ((messages: readonly ChatMessage[], id: string) => ChatMessage | null) | undefined
  assert.equal(typeof previousVoice, 'function', 'voice-queue.ts previousVoice')
  const list = [message('a', 1, 'voice'), message('t', 2, 'text'), message('b', 3, 'voice'), message('c', 4, 'voice')]
  assert.equal(previousVoice!(list, 'c')?.id, 'b')
  assert.equal(previousVoice!(list, 'b')?.id, 'a', 'a text between is passed over')
  assert.equal(previousVoice!(list, 'a'), null, 'the oldest begins the list')
  assert.equal(previousVoice!([...list].reverse(), 'c')?.id, 'b', 'by position')
  const blind = [message('a', 1, 'voice', { attachments: [{ index: 0, kind: 'voice', name: 'a', available: true, blind: true }] } as Partial<ChatMessage>), message('b', 2, 'voice')]
  assert.equal(previousVoice!(blind, 'b'), null, 'a one-time message ends it')
  const round = [message('r', 1, 'video', { circular: true } as Partial<ChatMessage>), message('b', 2, 'voice')]
  assert.equal(previousVoice!(round, 'b'), null, 'a round video ends it')
})

test('KM-4 the media keys reach the player: play, pause, stop, previous and next, bound while it holds something', () => {
  const bar = readFileSync('src/renderer/src/history/playback-bar.tsx', 'utf8')
  assert.match(bar, /export function mediaKey\(key: MediaKey\): boolean/)
  for (const action of ['play', 'pause', 'stop', 'nexttrack', 'previoustrack']) assert.match(bar, new RegExp(`\\['${action}', '`), action)
  assert.match(bar, /previousVoice\(playlist\.messages, playing\.messageId\)/)
  assert.match(bar, /bindMediaKeys\(\)\n\s*notify\(\)\n\}\nexport function endPlayback/, 'bound as a playback starts')
})

// Review 12-05 14:1x condition ①: the new keys take no key Morse already has — every key of every command is its own on each
// platform — and Alt+↑/↓ in a field that holds words stays the field's (moving the caret by paragraph on macOS); in an empty
// field, or off the fields, it changes the chat as tdesktop's does.
test('KM-5 no two commands share a key; Alt+↑/↓ in a field with words stays the field\'s', () => {
  type B = { key: string; primary?: boolean; shift?: boolean; alt?: boolean }
  for (const platform of ['macOS', 'Windows'] as const) {
    const seen = new Map<string, string>()
    for (const command of shortcutCommands) {
      const definition = shortcuts[command] as unknown as { binding: B; also?: B }
      for (const binding of definition.also ? [definition.binding, definition.also] : [definition.binding]) {
        const id = `${binding.primary ? 'P' : ''}${binding.shift ? 'S' : ''}${binding.alt ? 'A' : ''}+${binding.key.toLowerCase()}`
        assert.equal(seen.get(id), undefined, `${platform}: ${command} and ${seen.get(id)} share ${id}`)
        seen.set(id, command)
      }
    }
    for (const digit of ['0', '1', '2', '3', '9']) {
      const primary = platform === 'macOS' ? { metaKey: true } : { ctrlKey: true }
      assert.notEqual(shortcutFor(key({ key: digit, code: `Digit${digit}`, altKey: true, ...primary }), platform), 'first-dialog', `${platform}: ⌥ with ${digit}`)
    }
  }
  const keeps = (shortcutModule as unknown as Record<string, unknown>).fieldKeepsKey as ((input: ShortcutInput, target: unknown) => boolean) | undefined
  assert.equal(typeof keeps, 'function', 'shortcuts.ts fieldKeepsKey')
  const up = key({ key: 'ArrowUp', altKey: true })
  assert.equal(keeps!(up, { tagName: 'TEXTAREA', value: 'line one\nline two' }), true, 'a field with words keeps Alt+↑')
  assert.equal(keeps!(key({ key: 'ArrowDown', altKey: true }), { tagName: 'INPUT', value: 'x' }), true)
  assert.equal(keeps!(up, { tagName: 'DIV', isContentEditable: true, textContent: 'words' }), true)
  assert.equal(keeps!(up, { tagName: 'TEXTAREA', value: '' }), false, 'an empty field lets the chat change')
  assert.equal(keeps!(up, { tagName: 'DIV' }), false, 'off the fields the chat changes')
  assert.equal(keeps!(key({ key: 'PageUp', metaKey: true }), { tagName: 'TEXTAREA', value: 'x' }), false, '⌘/Ctrl+PageUp works from a field as before')
  assert.match(readFileSync('src/renderer/src/app/shortcuts.ts', 'utf8'), /if \(fieldKeepsKey\(event, event\.target\)\) return/)
})

// Condition ②: the media keys are held only while the voice message really plays, and let go the moment it pauses, ends or
// leaves — so a paused Morse does not take the keys from another app (music). tdesktop holds its system media controls
// only while playing as well.
test('KM-6 the media keys are held only while the player plays', () => {
  const held = (queue as unknown as Record<string, unknown>).mediaKeysHeld as ((playing: { element: { paused: boolean; ended: boolean } } | null) => boolean) | undefined
  assert.equal(typeof held, 'function', 'voice-queue.ts mediaKeysHeld')
  assert.equal(held!(null), false)
  assert.equal(held!({ element: { paused: false, ended: false } }), true)
  assert.equal(held!({ element: { paused: true, ended: false } }), false, 'paused: let go')
  assert.equal(held!({ element: { paused: false, ended: true } }), false, 'ended: let go')
  const bar = readFileSync('src/renderer/src/history/playback-bar.tsx', 'utf8')
  assert.match(bar, /setActionHandler\(action, hold \? /)
  assert.match(bar, /session\.playbackState = hold \? 'playing' : 'none'/)
  assert.match(bar, /const holdEvents = \['play', 'pause', 'ended'\] as const/, 'play · pause · ended hold or let go')
})

