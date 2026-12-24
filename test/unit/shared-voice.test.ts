import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { MessageSearch } from '../../src/main/accounts/message-search'
import { sharedMediaFilter, type SharedMediaFilter } from '../../src/shared/search'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// Backlog #81 ⓓ (review 11-28 10:4x 1): the info panel's shared media has no voice tab, and a round video message was in no
// tab at all (the media tab leaves it out). tdesktop's Shared Media has Type::RoundVoiceFile — voice messages and round
// video messages in one list (info/media/info_media_buttons.cpp:47-58 · :114 lng_profile_audios); TA the same
// (SharedMediaLayout.java:7029 TAB_VOICE · :5090 TL_inputMessagesFilterRoundVoice).

const chatId = 'chat1'
const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: ['me', 'peer'], top: null },
  cutoff: null, participantNames: { me: '나', peer: '상대' }, accountUid: 'me' } as unknown as ReadDialog
const doc = (id: string, at: number, fields: Record<string, unknown>): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/${id}`, updateTime: { seconds: '5', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(1_750_000_000 + at), nanos: 0 } }, senderId: { stringValue: 'peer' }, status: { stringValue: 'sent' }, ...fields }
} as unknown as FirestoreDocument)
const url = (folder: string, name: string): { stringValue: string } => ({ stringValue: `https://firebasestorage.googleapis.com/v0/b/talky-a38c3.appspot.com/o/${folder}%2F${chatId}%2F${name}?alt=media` })
const rows = [
  doc('v', 6, { type: { stringValue: 'voice' }, mediaUrl: url('chat_files', 'v.m4a') }),
  doc('r', 5, { type: { stringValue: 'video' }, isCircleVideo: { booleanValue: true }, mediaUrl: url('chat_videos', 'r.mp4') }),
  doc('m', 4, { type: { stringValue: 'video' }, mediaUrl: url('chat_videos', 'm.mp4') }),
  doc('p', 3, { type: { stringValue: 'image' }, mediaUrl: url('chat_media', 'p.jpg') }),
  doc('f', 2, { type: { stringValue: 'file' }, fileName: { stringValue: '계약서.pdf' }, mediaUrl: url('chat_files', 'f.pdf') }),
  doc('t', 1, { type: { stringValue: 'text' }, text: { stringValue: '글' } })
]
const reader = {
  query: async () => rows,
  watch: (_target: unknown, _signal: AbortSignal, events: WatchEvents) => { queueMicrotask(() => { events.snapshot(new Map()); events.state('ready') }); return () => {} }
} as unknown as FirestoreReader

test('the voice tab keeps voice and round video messages, newest first; the other tabs keep theirs', async () => {
  assert.equal(sharedMediaFilter('voice'), 'voice')
  let revision = 0
  for (const [filter, ids] of [['voice', ['v', 'r']], ['media', ['m', 'p']], ['files', ['f']], ['links', []]] as [SharedMediaFilter, string[]][]) {
    // The words are '' as session.ts gives a tab with no search (#77 sharedMediaSearchable); the filter is the last.
    const search = new MessageSearch('s1', dialog, '', reader, () => {}, () => ++revision, filter)
    const snapshot = await search.more()
    assert.deepEqual(snapshot.hits.map(hit => hit.id), ids, filter)
    assert.ok(snapshot.hits.every(hit => hit.message?.id === hit.id))
    search.close()
  }
})

test('the panel: a «음성» tab of rows that play in place, with who sent each and when', () => {
  const panel = readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8')
  assert.match(panel, /\{ id: 'voice', label: tr\('음성'\) \}/)
  assert.match(panel, /voice: tr\('주고받은 음성 메시지가 없습니다\.'\)/)
  assert.match(panel, /hit\.message!\.kind === 'voice' \? <VoicePlayer accountUid=\{accountUid\} chatId=\{chatId\} message=\{hit\.message!\} own=\{false\} \/>/)
  assert.match(panel, /: <RoundVideo accountUid=\{accountUid\} chatId=\{chatId\} message=\{hit\.message!\} still \/>/, "#631: none plays by itself in a list")
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  for (const text of ['음성', '주고받은 음성 메시지가 없습니다.']) { assert.ok(en[text], text); assert.ok(ru[text], text) }
})
