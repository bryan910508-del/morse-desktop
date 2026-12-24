import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Self-review of the silent-send chain (reports/desktop/2026-11-19-self-review-silent.md), CONFIRMED findings.
const chatVoice = readFileSync('src/renderer/src/history/voice-record.tsx', 'utf8')
const inquiryVoice = readFileSync('src/renderer/src/channels/inquiry-voice.tsx', 'utf8')
const box = readFileSync('src/renderer/src/boxes/send-files-box.tsx', 'utf8')

// F1: a voice whose send failed goes again as the same message, with the choice of its first press; the «무음 전송»
// menu is not offered then, since it could not change it (it was shown and did nothing).
test('F1: no «무음 전송» menu on a voice waiting to be sent again', () => {
  // Contract attach-schedule (11-21): the same line now also carries the queue's kind and time (attach-schedule.test.ts).
  assert.equal((chatVoice.match(/onContextMenu=\{event => \{ event\.preventDefault\(\); if \(!sendAttempt\.current\) sendMenu\(event, accountUid, chatId, /g) ?? []).length, 2, 'the recorded and the kept voice')
  assert.match(inquiryVoice, /onContextMenu=\{event => \{ event\.preventDefault\(\); if \(!attempt\.current\) popupMenu\.open\(/)
})

// F2: the files box opened again after a refusal goes on as the send was chosen — «무음 전송» stays silent for the
// messages not sent yet (the box opens again «as it was»).
test('F2: the box opened again after a refusal keeps «무음 전송»', () => {
  // Attach-schedule self-review #2 (11-21): `later` is kept the same way (attach-schedule.test.ts).
  assert.match(box, /export interface SendFilesRetry \{ caption: string; itemIds: string\[\]; error: string; hd\?: boolean; edits\?: SendFilesEdits; silent\?: true;/)
  assert.match(box, /function send\(silent = retry\?\.silent === true, later = retry\?\.later\): void \{/)
  assert.match(box, /hd: pick, edits, \.\.\.\(silent \? \{ silent: true as const \} : \{\}\),/)
})
