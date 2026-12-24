import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DeferredMessages } from '../../src/main/accounts/deferred-messages'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { deferredTitle } from '../../src/renderer/src/history/deferred-send'
import type { DeferredItem } from '../../src/shared/deferred-send'

// Review 04:4x: iOS ≈12-31 R4-b (f2dcef91) queues a scheduled voice — type "voice", text "", mediaUrl, voiceDuration (whole
// seconds), voiceWaveform. tdesktop's scheduled section is a history where a voice is a voice like any other: its word
// (data_media_types.cpp:1284 lng_in_dlg_audio) and its length (overview_layout.cpp:1037 FormatDurationText). The list row
// says «음성 메시지 1:12»; cancelling is as a text's. Android did the same (c2b0d5e5 DeferredEntryTitle).
function queue(fields: Record<string, unknown>): DeferredItem {
  let snapshot!: (rows: Map<string, FirestoreDocument>) => void
  const reader = { watch: (target: { query: { structuredQuery: { from: { collectionId: string }[] } } }, _signal: AbortSignal, handlers: { snapshot: typeof snapshot }) => {
    if (target.query.structuredQuery.from[0]!.collectionId === 'scheduledMessages') snapshot = handlers.snapshot
    return () => {}
  } } as unknown as FirestoreReader
  const deferred = new DeferredMessages('me', new AbortController().signal, () => {})
  deferred.bind('chat1', reader)
  const name = `${documents}/scheduledMessages/V1`
  snapshot(new Map([[name, { name, fields: { senderId: { stringValue: 'me' }, chatId: { stringValue: 'chat1' }, status: { stringValue: 'pending' },
    scheduledAt: { timestampValue: new Date(Date.now() + 60_000).toISOString() }, ...fields } } as unknown as FirestoreDocument]]))
  const items = deferred.snapshot('chat1')!.items
  assert.equal(items.length, 1)
  return items[0]!
}
const voice = { type: { stringValue: 'voice' }, text: { stringValue: '' }, mediaUrl: { stringValue: 'https://example.invalid/v.m4a' } }

test('a voice queued on iOS is read as a voice with its length', () => {
  assert.deepEqual(queue({ ...voice, voiceDuration: { integerValue: '72' } }).voice, { seconds: 72 })
  assert.deepEqual(queue({ ...voice }).voice, { seconds: 0 }, 'no length reads as 0, as iOS reads it (NSNumber ?? 0)')
  assert.equal(queue({ type: { stringValue: 'text' }, text: { stringValue: '안녕' } }).voice, undefined)
})

test('the row says «음성 메시지 1:12» for a voice, the first line for a text, «메시지» for anything else empty', () => {
  const item = (extra: Partial<DeferredItem>): DeferredItem => ({ id: 'V1', kind: 'scheduled', text: '', scheduledAt: null, status: 'waiting', retry: false, ...extra })
  assert.equal(deferredTitle(item({ voice: { seconds: 72 } })), '음성 메시지 1:12')
  assert.equal(deferredTitle(item({ voice: { seconds: 5 } })), '음성 메시지 0:05')
  assert.equal(deferredTitle(item({ text: '\n 첫 줄 \n둘째' })), '첫 줄')
  assert.equal(deferredTitle(item({})), '메시지')
})

test('the row uses the title; cancelling stays the same for every kind', () => {
  const list = readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8')
  assert.match(list, /<strong className="ellipsis">\{deferredTitle\(item\)\}<\/strong>/)
  assert.match(list, /drop: async item => \{ await trackWrite\(window\.morse\.cancelDeferred\(accountUid, chatId, item\.kind, item\.id\)\) \}/)
})
