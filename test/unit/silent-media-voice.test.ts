import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { voiceSendRequest } from '../../src/shared/voice-send'

// Review 11:4x S2 (reports/desktop/2026-11-19-silent-media.md §4): a recorded voice can go «무음 전송». In tdesktop the
// voice being listened to is sent from the send button's menu (history_view_compose_controls.cpp:4128-4168 setupSendMenu
// → :3024 requestToSendWithOptions), whose options go with it (history_view_voice_record_bar.cpp:3101-3117).
const base = { id: '3f2b8c1e-6a4d-4e7f-9b2a-1c5d8e0f7a64', chatId: 'chat1', duration: 3, sha256: 'a'.repeat(64), reply: null }

test('the voice request carries silent only when it is set, and refuses anything but a boolean', () => {
  assert.equal(voiceSendRequest({ ...base, silent: true }).silent, true)
  assert.equal('silent' in voiceSendRequest(base), false)
  assert.equal('silent' in voiceSendRequest({ ...base, silent: false }), false)
  assert.throws(() => voiceSendRequest({ ...base, silent: 'yes' }))
})

test('the voice wire takes it, and both send buttons (the one listened to, the kept one) offer «무음 전송»', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(outbox, /type:'voice',text:'',mediaUrl:'',isSilent:input\.silent===true,/)
  const voice = readFileSync('src/renderer/src/history/voice-record.tsx', 'utf8')
  // Contract attach-schedule (11-21): the same line now also carries the queue's kind and time (attach-schedule.test.ts).
  assert.equal((voice.match(/onContextMenu=\{event => \{ event\.preventDefault\(\); if \(!sendAttempt\.current\) sendMenu\(event, accountUid, chatId, \(quiet, later\) => \{ void send\(/g) ?? []).length, 2)
  // The «무음 전송» row now comes from the shared send rows (history/deferred-send.tsx attachmentSendRows).
  assert.match(voice, /attachmentSendRows\(accountUid, chatId, true, run\)/)
  assert.match(readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8'), /\{ label: tr\('무음 전송'\), icon: <BellOff size=\{18\} \/>, onSelect: \(\) => run\(true\) \}/)
})
