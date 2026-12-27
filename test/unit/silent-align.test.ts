import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { prepareForwardBatch } from '../../src/main/media/forward-batch'
import type { ChatMessage } from '../../src/shared/model'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { onlineSendRefusal } from '../../src/shared/forward-sheet'

// Review 17:2x ① N1: tdesktop sends a forward's copies silently only by the forwarder's own choice —
// forwardMessages takes ShouldSendSilent(peer, action.options) (apiwrap.cpp:3953), never the original's flag. A copy of a
// message that was sent silently is an ordinary message unless «무음 전송» was chosen for the forward.
const credentials = { signal: new AbortController().signal } as unknown as ReadCredentials
const text = (id: string, silent?: true) => ({ message: { id, kind: 'text', text: id, ...(silent ? { silent } : {}) } as unknown as ChatMessage, resources: [] })

test('N1: a copy is silent by the forwarder\'s choice only, never by the original\'s', async () => {
  const sources = [text('a', true), text('b')]
  const plain = await prepareForwardBatch(credentials, () => sources, 1, new AbortController().signal, () => {})
  assert.deepEqual(plain.map(item => item.kind === 'text' && item.isSilent), [false, false], 'a silent original goes as an ordinary copy')
  const silent = await prepareForwardBatch(credentials, () => sources, 1, new AbortController().signal, () => {}, undefined, undefined, true)
  assert.deepEqual(silent.map(item => item.kind === 'text' && item.isSilent), [true, true], '«무음 전송» makes every copy silent')
  assert.equal(sources[0]!.message.silent, true, 'the messages read are not changed')
})

test('N1: no forward path takes the original\'s silence', () => {
  assert.doesNotMatch(readFileSync('src/main/media/forward-batch.ts', 'utf8'), /message\.silent/)
  const media = readFileSync('src/main/media/forward-media.ts', 'utf8')
  assert.doesNotMatch(media, /message\.silent/)
  assert.match(media, /share\?: ShareStep, silent = false,\n(?:\s*\/\/[^\n]*\n)*\s*copies = targetCount\): Promise<PreparedForwardMedia> \{/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.doesNotMatch(session, /isSilent: Boolean\((source\.)?message\.silent\)/, 'the share box\'s text forwards')
  assert.doesNotMatch(session, /draftSourcesSent/)
  assert.match(session, /this\.forwardShare\(held\.sourceChatId, request\.targets\.map\(target => target\.chatId\)\), silent\), validate,/)
})

// Review 17:2x ① 관찰 1: tdesktop offers «Send when online» only to another user (CanScheduleUntilOnline, !isSelf —
// history_view_schedule_box.cpp:299-301); in Saved Messages the menu is the reminder's (Type::Reminder).
test('관찰 1: no «온라인시 보내기» in Saved Messages', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  // Review 11-23 13:4x: through the one rule (online-send-rule.test.ts), which never takes Saved Messages.
  assert.match(compose, /later && onlineOk \? \{ label: tr\('온라인시 보내기'\)/)
  assert.equal(onlineSendRefusal({ chatId: 'memo_me', kind: 'direct', peerUid: 'me', peer: { s: 'online' } }, 'memo_me'), 'not-person')
})
