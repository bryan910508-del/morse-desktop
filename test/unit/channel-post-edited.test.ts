import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { decodeChannelPost } from '../../src/main/accounts/channel-posts'

// backlog #77 (Desktop's part, review 11-27 19:4x): a channel post that was changed says so beside its time, as
// Telegram's post does — «edited» before the time in its bottom info (tdesktop history_view_bottom_info.cpp:486-500,
// lng_edited lang.strings:3176), from the message's edit date. A Morse post carries that date as `editedAt`, written by
// every edit (Desktop channel-post-text-write.ts:24 · channel-post-visibility-write.ts:29, iOS
// MorseChannelOperationTransport.swift:344-368, Android ChannelPostEditPatch.kt:41).

const channelId = 'ch-1'
const post = (fields: Record<string, unknown>): FirestoreDocument => ({ name: `${documents}/channels/${channelId}/posts/p-1`, updateTime: '2026-11-27T10:00:00Z',
  fields: { channelId: { stringValue: channelId }, authorId: { stringValue: 'u-1' }, visibility: { stringValue: 'public' }, text: { stringValue: 'hello' },
    createdAt: { timestampValue: { seconds: '1795770000', nanos: 0 } }, ...fields } } as unknown as FirestoreDocument)

test('a post with an edit date reads as edited, one without as not', () => {
  assert.equal(decodeChannelPost(post({ editedAt: { timestampValue: { seconds: '1795771800', nanos: 0 } } }), channelId, 'public', 'u-2').edited, true)
  assert.equal(decodeChannelPost(post({}), channelId, 'public', 'u-2').edited, false)
  assert.equal(decodeChannelPost(post({ editedAt: { nullValue: null } }), channelId, 'public', 'u-2').edited, false, 'a null date is no edit')
})

test('the channel screen writes «수정됨» before the post\'s time, as Telegram writes «edited»', () => {
  const section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(section, /\{post\.edited && <span className="channel-post-edited">\{tr\('수정됨'\)\}<\/span>\}\s*\{time !== null && <time/)
  const css = readFileSync('src/renderer/src/styles/channels.css', 'utf8')
  assert.match(css, /\.channel-post-edited \{/)
})

// Review 11-27 20:5x: Telegram has no audience to change, so its «edited» means the words or media changed. Desktop's
// «공개 범위» change alone no longer marks the post edited — the visibility write leaves `editedAt` as it is. The
// server's rule for the author's update asks for no edit date (firebase/firestore.rules:1802-1813 @ iOS 8dffa83c).
test('changing only who sees a post leaves its edit date alone', async () => {
  const { writeChannelPostVisibility } = await import('../../src/main/network/channel-post-visibility-write')
  const { channelPostRevision } = await import('../../src/main/media/channel-post-media-document')
  const at = { seconds: '1795770000', nanos: 0 }
  const channel = { name: `${documents}/channels/${channelId}`, updateTime: at, fields: { ownerId: { stringValue: 'u-1' }, isPublic: { booleanValue: true } } } as unknown as FirestoreDocument
  const doc = { ...post({}), name: `${documents}/channels/${channelId}/posts/p-1`, updateTime: at } as FirestoreDocument
  const sent: { writes: { updateTransforms?: unknown[]; updateMask: { fieldPaths: string[] } }[] }[] = []
  const client = { commit(request: never, _metadata: unknown, _options: unknown, callback: (error: unknown, response: unknown) => void) {
    sent.push(request)
    queueMicrotask(() => callback(null, { writeResults: [{ updateTime: at }, { updateTime: at }], commitTime: at }))
    return { cancel() {} }
  } }
  await writeChannelPostVisibility(client as never, {} as never, 'u-1', { id: '00000000-0000-4000-8000-000000000001', requestId: 'r-1', channelId, channelVersion: '1795770000:0',
    postId: 'p-1', revision: channelPostRevision(doc), previous: 'public', next: 'subscribers', publicChannel: true }, { channel, post: doc }, new AbortController().signal)
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0]!.writes[0]!.updateMask.fieldPaths, ['visibility'])
  assert.equal(sent[0]!.writes[0]!.updateTransforms, undefined, 'no editedAt with a visibility change alone')
})
