import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as share from '../../src/main/accounts/forward-media-share'
import { forwardCopyWire } from '../../src/main/storage/forward-media-table'
import { mediaResources, storageBucket } from '../../src/main/media/media-document'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { PreparedForwardMedia } from '../../src/main/storage/forward-media-protocol'

// #151 (review 12-01 22:2x, contracts/B585-forward-media-copy.md 끝 덧 둘, server 3월 e3584810): the server no longer
// shares a chat's object by its own address — it copies it for each target room, chat_*/fwd_<22>/<22>[.ext], and
// answers each copy beside its original (resourceURLs[j] ↔ sourceURLs[j]). Desktop found shares by the original's address
// in the answer only, so every share of the new server came back as «not shared» and uploaded again; and a message carrying
// such a copy must open here without its folder read as a room (sharedChatPath). Now a target's copy is found beside
// its original and carried in that target's message; an older answer (no pairs) works as before; the copy opens here.
const gs = (path: string) => `gs://${storageBucket}/${path}`
const copy = (n: string) => gs(`chat_media/fwd_${n.repeat(22)}/${'B'.repeat(22)}.jpg`)
const original = gs('chat_media/src1/m1.jpg')
const resources = [{ path: 'chat_media/src1/m1.jpg' }]
const copyUrls = (share as unknown as { sharedCopyUrls?(r: typeof resources, id: string, o: share.SharedObjects, t: string): string[] | null }).sharedCopyUrls

test('C-1 an answer with pairs: each target\'s copy is found beside its original; an older answer names the originals', () => {
  const answer = share.shareAnswer({ ok: true, shared: [{ messageId: 'm1', resourceURLs: [copy('A')], sourceURLs: [original] }] })
  assert.deepEqual(answer.get('m1'), { urls: [copy('A')], sources: [original] })
  assert.equal(typeof copyUrls, 'function', 'sharedCopyUrls')
  const objects: share.SharedObjects = new Map([['t1', answer], ['t2', share.shareAnswer({ ok: true, shared: [{ messageId: 'm1', resourceURLs: [original] }] })]])
  assert.deepEqual(copyUrls!(resources, 'm1', objects, 't1'), [copy('A')])
  assert.deepEqual(copyUrls!(resources, 'm1', objects, 't2'), [original], 'an older server')
  assert.deepEqual(share.sharedTargets(resources, 'm1', objects, ['t1', 't2', 't3']), ['t1', 't2'])
})

test('C-2 a pair broken or out of place is not taken: that target uploads', () => {
  const uneven = share.shareAnswer({ ok: true, shared: [{ messageId: 'm1', resourceURLs: [copy('A'), copy('C')], sourceURLs: [original] }] })
  assert.equal(uneven.get('m1'), undefined, 'counts differ')
  const foreign = share.shareAnswer({ ok: true, shared: [{ messageId: 'm1', resourceURLs: ['https://example.com/x.jpg'], sourceURLs: [original] }] })
  assert.equal(foreign.get('m1'), undefined, 'a copy outside this bucket')
  const other = share.shareAnswer({ ok: true, shared: [{ messageId: 'm1', resourceURLs: [copy('A')], sourceURLs: [gs('chat_media/src1/other.jpg')] }] })
  assert.equal(copyUrls?.(resources, 'm1', new Map([['t1', other]]), 't1') ?? null, null, 'beside another original')
})

test('C-3 each target\'s message carries its own copy', () => {
  const media = { kind: 'image', metadata: {}, caption: '', isSilent: false, blind: false, parts: [],
    shared: { urls: [original], targets: ['t1', 't2'], byTarget: { t1: [copy('A')] }, name: 'm1.jpg' } } as unknown as PreparedForwardMedia
  const request = { source: { chatId: 'src1', messageId: 'm1', version: '1:0' } }
  assert.equal(forwardCopyWire('me', request, media, { chatId: 't1', messageId: 'n1' })?.mediaUrl, copy('A'))
  assert.equal(forwardCopyWire('me', request, media, { chatId: 't2', messageId: 'n2' })?.mediaUrl, original)
})

test('C-4 a message carrying the server\'s copy for this room opens here', () => {
  const doc = { name: `${documents}/chats/t1/messages/n1`, fields: { mediaUrl: { stringValue: copy('A') } } } as unknown as FirestoreDocument
  const [resource] = mediaResources(doc, 't1', 'image', false)
  assert.equal(resource?.path, `chat_media/fwd_${'A'.repeat(22)}/${'B'.repeat(22)}.jpg`)
  assert.ok(/^chat_media\/fwd_[A-Za-z0-9_-]{22}\/[A-Za-z0-9_-]{22}\.jpg$/.test(resource!.path!), 'the server\'s form (emu FWD)')
  for (const bad of ['chat_media/fwd_short/x.jpg', `chat_media/src1/fwd_${'A'.repeat(22)}/y.jpg`]) {
    const doc2 = { name: `${documents}/chats/t1/messages/n2`, fields: { mediaUrl: { stringValue: gs(bad) } } } as unknown as FirestoreDocument
    assert.equal(mediaResources(doc2, 't1', 'image', false)[0]?.path ?? null, null, bad)
  }
  // A room whose id began with fwd_ never takes the copy as its own (the server refuses fwd_ targets).
  assert.ok(mediaResources(doc, `fwd_${'A'.repeat(22)}`, 'image', false)[0]?.shared, 'read as a shared object, not the room\'s own')
})
