import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Review 11:4x S3 (reports/desktop/2026-11-19-silent-media.md §4): photos, videos and files can go «무음 전송» from the
// send files box. tdesktop's SendFilesBox puts the send menu on its Send button (boxes/send_files_box.cpp:1059-1067,
// SendMenu::SetupMenuAndShortcuts), whose «Send without sound» (menu/menu_send.cpp:747-752) sends with silent set; every
// message of the selection goes with it. A 1:1 inquiry's box, with no silent send, has no such line.
const box = readFileSync('src/renderer/src/boxes/send-files-box.tsx', 'utf8')
const staging = readFileSync('src/main/media/attachment-staging.ts', 'utf8')
const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
const session = readFileSync('src/main/accounts/session.ts', 'utf8')
const index = readFileSync('src/main/index.ts', 'utf8')

test('the box: the send button\'s menu offers «무음 전송» for a sender that can, and every message of the selection goes with it', () => {
  // Contract attach-schedule (11-21): the same line now also carries the queue's kind and time (attach-schedule.test.ts).
  // A chat's box: the field's rows (attachmentSendRows, «무음 전송» first); an inquiry's box keeps «무음 전송» alone.
  assert.match(box, /if \(sender\.chat\) popupMenu\.open\(pointFor\(event, event\.currentTarget\), attachmentSendRows\(/)
  assert.match(box, /else if \(sender\.silent\) popupMenu\.open\(pointFor\(event, event\.currentTarget\), \[\{ label: tr\('무음 전송'\), icon: <BellOff size=\{18\} \/>, onSelect: \(\) => send\(true\) \}\]\)/)
  // Contract attach-schedule (11-21): the same line now also carries the queue's kind and time (attach-schedule.test.ts).
  assert.match(box, /how = \{ \.\.\.\(silent \? \{ silent: true as const \} : \{\}\),[\s\S]*await sender\.send\(words, group, video, \{ hd: pick, first: at === 0, more: at < groups\.length - 1, \.\.\.how \}\)/)
  // Review 13:2x P2: not in Saved Messages (silent-saved-messages.test.ts).
  assert.match(box, /\.\.\.\(canSendSilently\(accountUid, chatId\) \? \{ silent: true as const \} : \{\}\),\n\s*highQuality: true, chat: \{ accountUid, chatId \},\n\s*send: async \(caption, itemIds, video, options\) => \{/, 'a chat\'s sender can')
  assert.match(box, /window\.morse\.sendAttachment\(accountUid, chatId, draft\.id, caption, itemIds, reply\(\), video, options\?\.silent === true, options\?\.later, options\?\.more === true\)/)
})

test('main: IPC, the session, the outbox and the wire carry it', () => {
  // Contract attach-schedule (11-21): the same line now also carries the queue's kind and time (attach-schedule.test.ts).
  assert.match(index, /handle\('send-attachment', \(uid, chatId, id, caption, itemIds, reply, video, silent, later, more\) => \{/)
  assert.match(index, /replyBinding\(reply\), videoFacts\(video\), silent === true, attachmentLater\(later\), more === true\)/)
  assert.match(session, /this\.delivery\.enqueueAttachment\(chatId, id, trimChatInput\(caption\), itemIds, reply, \(\) => this\.pressedSend\(chatId, reply\), video, false, silent, later \? this\.queuedSend\(chatId, later\) : undefined, more\)/)
  assert.match(outbox, /this\.staging\.prepare\(this\.uid, chatId, id, caption, itemIds, video, circular, messageId, silent\)/)
  assert.match(staging, /mediaUrl: '', isSilent: silent, isEncrypted: false, protocolVersion: 3,/)
})
