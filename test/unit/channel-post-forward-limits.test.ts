import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as share from '../../src/main/accounts/forward-media-share'
import { AccountSession } from '../../src/main/accounts/session'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'

// Review 11-24 20:2x (B585 (다), three apps alike, from iOS):
// 1. A channel post's words run to 5000 characters, a chat caption to 1024 (iOS; Telegram's caption 1024). Words past 1024
//    make the whole post its card — never split. A post that cannot go as copies (a photo with no size, words past 1024, no
//    media this can copy) does not ask the server at all. (Desktop's own chat caption bound is 3000 — session.ts sendAttachment
//    `caption.length > 3000`, forward-media-table.ts forwardMediaDigest; the 1024 is the channel copies' rule only.)
// 2. «취소» while the 130 s wait is on, before anything is queued, sends nothing — as Desktop's message forward box cancels a
//    forward still being prepared (session.ts cancelForward). Once queued it goes on, as tdesktop's share box leaves the
//    forward it sent running when the box closes (DefaultForwardCallback's requests in a shared state,
//    boxes/share_box.cpp:1818-2065 @42f8a36d4; «취소» is closeBox, :644). The window gone (the box closed any way, the
//    account changed) cancels the same.
const bucket = 'talky-a38c3.firebasestorage.app'
const gs = (path: string) => `gs://${bucket}/${path}`
const str = (value: string) => ({ stringValue: value }), int = (value: number) => ({ integerValue: String(value) })
const list = (values: unknown[]) => ({ arrayValue: { values } })
const photo = (width: number) => ({ name: 'p', fields: { mediaKeys: list([str(gs('channel_posts/ch1/a.jpg'))]), mediaTypes: list([str('image')]),
  mediaWidthsPx: list([int(width)]), mediaHeightsPx: list([int(width)]) } }) as unknown as FirestoreDocument
const shared = { sourceURLs: [gs('channel_posts/ch1/a.jpg')], resourceURLs: [gs('chat_media/chpost_ch1/g1_a.jpg')], resourceSizes: [5] }

test('words past 1024 make the whole post the card; 1024 still goes as copies', () => {
  assert.equal((share as Record<string, unknown>).maxChannelCopyCaption, 1024)
  assert.equal(share.channelPostCopies(photo(800), 'ch1', shared, 'a'.repeat(1025)), null)
  assert.equal(share.channelPostCopies(photo(800), 'ch1', shared, 'a'.repeat(1024))![0]!.caption.length, 1024)
})

test('whether a post can go as copies, known before the server is asked', () => {
  const copyable = (share as Record<string, unknown>).channelPostCopyable as ((doc: FirestoreDocument, channelId: string, caption: string) => boolean) | undefined
  assert.equal(typeof copyable, 'function', 'channelPostCopyable')
  assert.equal(copyable!(photo(800), 'ch1', 'hi'), true)
  assert.equal(copyable!(photo(0), 'ch1', 'hi'), false, 'a photo with no size')
  assert.equal(copyable!(photo(800), 'ch1', 'a'.repeat(1025)), false, 'words past 1024')
  assert.equal(copyable!({ name: 'p', fields: {} } as FirestoreDocument, 'ch1', 'hi'), false, 'no media')
  assert.equal(copyable!(photo(800), 'other', 'hi'), false, 'another channel\'s object')
})

type Owner = Record<string, unknown> & { channelForwardWait?: unknown }
const card = '📢 [채널] 채널을 공유했어요\nhttps://talky-a38c3.web.app/channel/ch1/post/p1'
const request = { id: 'op1', share: { requestId: 'r', channelId: 'ch1', channelVersion: '1:1', post: { id: 'p1', revision: 'a'.repeat(64) } },
  targets: [{ chatId: 'c1', messageId: 'm1' }], contacts: [{ uid: 'u3', messageId: 'm3' }] }
function owner(post: FirestoreDocument, caption: string, shareCall: (signal: AbortSignal) => Promise<Map<string, unknown>>) {
  const log: string[] = []
  const value: Owner = {
    closed: false, locked: false, isOpenChat: () => false, credentials: { signal: new AbortController().signal }, profile: { uid: 'me' },
    contacts: { contactPeer: (uid: string) => ({ uid, displayName: uid }) },
    channels: { shareText: () => card, forwardPost: () => ({ doc: post, text: caption }) },
    forwardDestination: (chatId: string) => ({ chatId }),
    channelPostShareOn: async () => false, channelShare: () => ({ shared: async (_c: string, _p: string, _t: string[], signal: AbortSignal) => { log.push('asked'); return shareCall(signal) } }),
    delivery: {
      pendingDirect: () => false,
      findDirect: async () => null,
      openDirect: async (peer: { uid: string }) => { log.push(`made ${peer.uid}`); return `new_${peer.uid}` },
      enqueueShareText: async () => { log.push('queued') }
    }
  }
  return { value, log }
}
const forward = (AccountSession.prototype as unknown as { forwardChannelPostLink(this: unknown, request: unknown): Promise<void> }).forwardChannelPostLink
const cancel = (AccountSession.prototype as unknown as { cancelChannelForward?(this: unknown, id: string): boolean }).cancelChannelForward

test('main: a post that cannot go as copies sends the card without asking the server', async () => {
  const { value, log } = owner(photo(800), 'a'.repeat(1025), async () => new Map())
  await forward.call(value, request)
  assert.deepEqual(log, ['made u3', 'queued'])
})

test('main: «취소» during the wait sends nothing and makes no new 1:1; after the queue has it, nothing to cancel', async () => {
  assert.equal(typeof cancel, 'function', 'cancelChannelForward')
  let release!: () => void
  const { value, log } = owner(photo(800), 'hi', signal => new Promise(resolve => {
    release = () => resolve(new Map())
    signal.addEventListener('abort', () => resolve(new Map()))
  }))
  const sending = forward.call(value, request)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(cancel!.call(value, 'other'), false, 'another operation')
  assert.equal(cancel!.call(value, 'op1'), true)
  await assert.rejects(sending)
  assert.deepEqual(log, ['asked'], 'no 1:1 made, nothing queued')
  // Not cancelled: queued, and then there is nothing to cancel.
  const again = owner(photo(800), 'hi', async () => new Map())
  await forward.call(again.value, request)
  assert.deepEqual(again.log, ['asked', 'made u3', 'queued'])
  assert.equal(cancel!.call(again.value, 'op1'), false)
  void release
})

test('the wiring, and the box cancels when it goes while sending', () => {
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('cancel-channel-forward', \(uid, id\) => accounts\.get\(identifier\(uid\)\)\?\.cancelChannelForward\(identifier\(id\)\) \?\? false\)/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /cancelChannelForward: \(uid, id\) => ipcRenderer\.invoke\('morse:cancel-channel-forward', uid, id\)/)
  assert.match(readFileSync('src/shared/model.ts', 'utf8'), /cancelChannelForward\(accountUid: string, operationId: string\): Promise<boolean>/)
  const box = readFileSync('src/renderer/src/boxes/channel-forward-box.tsx', 'utf8')
  assert.match(box, /useEffect\(\(\) => \(\) => \{ if \(sending\.current\) void window\.morse\.cancelChannelForward\(accountUid, operationId\)\.catch\(\(\) => \{\}\) \}, \[accountUid, operationId\]\)/)
})
