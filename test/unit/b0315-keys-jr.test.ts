import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { shortcutFor, shortcutLabel, windowShortcutFor, type ShortcutInput } from '../../src/shared/shortcuts'
import { videoKeyAction } from '../../src/renderer/src/media/viewer-keys'
import * as availability from '../../src/renderer/src/history/record-availability'

// Review 12-05 14:34 ⓐ ⓑ (tdesktop @42f8a36d4 core/shortcuts.cpp:537-538 · :542): Ctrl/⌘+J shows the contacts (ShowContacts),
// and Ctrl/⌘+R records a voice message in a chat whose record button shows — started locked (RecordVoice at priority 1,
// history_widget.cpp:2758-2770, startRecordingAndLock) — and otherwise reads the chat row the pointer is on (ReadChat,
// dialogs_inner_widget.cpp:6369-6378: `_selected`, marked read only when it is unread). The review's condition: neither
// key is taken already — not by another command, a window key, a viewer key, or a reload in the app's menu (tdesktop's
// menu has none either).
const key = (over: Partial<ShortcutInput>): ShortcutInput => ({ key: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over })
const primary = (platform: 'macOS' | 'Windows') => platform === 'macOS' ? { metaKey: true } : { ctrlKey: true }

test('JR-1 Ctrl/⌘+J is the contacts beside Ctrl/⌘+2; Ctrl/⌘+R records or reads — by the key\'s place too', () => {
  for (const platform of ['macOS', 'Windows'] as const) {
    assert.equal(shortcutFor(key({ key: 'j', code: 'KeyJ', ...primary(platform) }), platform), 'show-contacts', platform)
    assert.equal(shortcutFor(key({ key: 'ㅓ', code: 'KeyJ', ...primary(platform) }), platform), 'show-contacts', `${platform}: Hangul`)
    assert.equal(shortcutFor(key({ key: '2', code: 'Digit2', ...primary(platform) }), platform), 'show-contacts', `${platform}: ⌘2 stays`)
    assert.equal(shortcutFor(key({ key: 'r', code: 'KeyR', ...primary(platform) }), platform), 'record-voice', platform)
    assert.equal(shortcutFor(key({ key: 'ㄱ', code: 'KeyR', ...primary(platform) }), platform), 'record-voice', `${platform}: Hangul`)
    assert.equal(shortcutFor(key({ key: 'r', code: 'KeyR', shiftKey: true, ...primary(platform) }), platform), null, `${platform}: not with Shift`)
  }
  assert.match(shortcutLabel('show-contacts', 'macOS'), /⌘ \+ J/)
})

test('JR-2 neither key is another\'s: no window key, no viewer key, no reload or developer tools in the app\'s menu', () => {
  for (const letter of [['r', 'KeyR'], ['j', 'KeyJ']] as const) {
    assert.equal(windowShortcutFor(key({ key: letter[0], code: letter[1], ctrlKey: true }), 'Windows'), null, `Ctrl+${letter[0]} is no window key`)
    assert.equal(windowShortcutFor(key({ key: letter[0], code: letter[1], ctrlKey: true }), 'Windows', true), null, `nor in a viewer`)
  }
  assert.equal(videoKeyAction(key({ key: 'j', code: 'KeyJ', ctrlKey: true }), false), null, 'the viewer\'s J is without Ctrl')
  assert.equal(videoKeyAction(key({ key: 'j', code: 'KeyJ', metaKey: true }), true), null)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.doesNotMatch(main, /role: '(reload|forceReload|toggleDevTools)'/, 'no reload in the menu')
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    assert.ok(table['음성 녹음 / 읽음으로 표시'], `${file}: the command's name`)
  }
})

test('JR-3 Ctrl/⌘+R records only where the record button shows and nothing is under way', () => {
  const records = (availability as unknown as Record<string, unknown>).keyRecordsVoice as ((state: Record<string, unknown>) => boolean) | undefined
  assert.equal(typeof records, 'function', 'record-availability.ts keyRecordsVoice')
  const ready = { hasText: false, editing: false, forward: false, availability: 'audio', canAttach: true, loaded: true, recording: false, voiceDraft: false }
  assert.equal(records!(ready), true)
  assert.equal(records!({ ...ready, availability: 'videoAndAudio' }), true, 'voice even where the button records video (RecordVoice)')
  for (const [field, value] of [['hasText', true], ['editing', true], ['forward', true], ['availability', 'none'], ['canAttach', false], ['loaded', false], ['recording', true], ['voiceDraft', true]] as const)
    assert.equal(records!({ ...ready, [field]: value }), false, field)
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /if \(command !== 'record-voice' \|\| !keyRecordsVoice\(/)
  assert.match(compose, /held\.current = undefined; setRecording\('voice'\)/, 'started locked: no held button')
})

test('JR-4 elsewhere Ctrl/⌘+R reads the chat row the pointer is on, when it is unread', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /data-chat-id=\{dialog\.id\}/)
  assert.match(widget, /command !== 'record-voice'/)
  assert.match(widget, /querySelector<HTMLElement>\('\.dialog-row\[data-chat-id\]:hover'\)/)
  assert.match(widget, /if \(unread && !secret\) void setUnread\(accountUid, dialog, false\)/)
})
