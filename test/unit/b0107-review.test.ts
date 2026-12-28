import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountSession } from '../../src/main/accounts/session'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'

// 1-07 release review (review 11-30 06:5x ⑫, reports/desktop/2026-11-30-0107-release-review.md).
// ④ again (review 11-30 10:2x ①): with the lock fix (layers closed on lock) the words come back while locked too.

// ① Backlog #80 · 3c51ebd3: a protected room's «이미지 복사» leaves, as tdesktop's OverlayWidget::copyMedia refuses under
// hasCopyMediaRestriction (media_view_overlay_widget.cpp:3735-3738) — but the viewer's own copy button and ⌘/Ctrl+C still put
// the photo, or the video's frame, on the clipboard (an IPC write the page's copy listener never sees).
test('① the media viewer opened from a protected room copies no photo and no frame', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /const copyable = !copyProtected && Boolean\(ready\?\.url\)/)
})

// ② 6abc81b6: «the media viewers opened from a protected room or a private channel carry the same mark» — the channel's
// story viewer is a layer too (outside the channel section's mark), and its caption is chosen and copied.
test('② a channel story viewer of a channel not public carries the copy mark', () => {
  const stories = readFileSync('src/renderer/src/channels/channel-stories.tsx', 'utf8')
  assert.match(stories, /const copyProtected = useDesktop\(state => channelContentProtected\(state\?\.channels\?\.items\.find\(item => item\.id === channel\.id\)\?\.type\)\)/)
  assert.match(stories, /<div ref=\{root\} className="story-viewer" data-copy-protected=\{copyProtected \|\| undefined\}/)
})

// ③ The channel post forward: the box's «취소» (or the box gone: Escape, a lock, another account) cancels what is not queued
// yet (session.ts cancelChannelForward) — but only once main waits; a cancel while the box still waits for the blocked list or
// the saved-messages room finds nothing and the cards go. A lock did not cancel it (the box stays under the lock screen), a
// cancel for an account no longer the active one was refused, and a 1:1 made for a contact stayed empty when the queue then
// refused the cards.
type Owner = Record<string, unknown> & { channelForwardWait?: unknown }
const request = { id: 'op1', share: { requestId: 'r', channelId: 'ch1', channelVersion: '1:1', post: { id: 'p1', revision: 'a'.repeat(64) } },
  targets: [{ chatId: 'c1', messageId: 'm1' }], contacts: [{ uid: 'u3', messageId: 'm3' }] }
// A post that can go as copies (channel-post-forward-limits.test.ts `photo`), so the server is asked and the wait happens.
const gs = (path: string) => `gs://talky-a38c3.firebasestorage.app/${path}`
const str = (value: string) => ({ stringValue: value }), int = (value: number) => ({ integerValue: String(value) }), list = (values: unknown[]) => ({ arrayValue: { values } })
const post = { name: 'p', fields: { mediaKeys: list([str(gs('channel_posts/ch1/a.jpg'))]), mediaTypes: list([str('image')]),
  mediaWidthsPx: list([int(800)]), mediaHeightsPx: list([int(800)]) } } as unknown as FirestoreDocument
function owner(shareCall: (signal: AbortSignal) => Promise<Map<string, unknown>>, enqueue: () => Promise<void> = async () => {}) {
  const log: string[] = []
  const value: Owner = {
    closed: false, locked: false, isOpenChat: () => false, credentials: { signal: new AbortController().signal }, profile: { uid: 'me' },
    contacts: { contactPeer: (uid: string) => ({ uid, displayName: uid }) },
    channels: { shareText: () => 'card', forwardPost: () => ({ doc: post, text: 'hi' }) },
    forwardDestination: (chatId: string) => ({ chatId }),
    channelPostShareOn: async () => false, channelShare: () => ({ shared: async (_c: string, _p: string, _t: string[], signal: AbortSignal) => { log.push('asked'); return shareCall(signal) } }),
    delivery: {
      pendingDirect: () => false, findDirect: async () => null,
      openDirect: async (peer: { uid: string }) => { log.push(`made ${peer.uid}`); return `new_${peer.uid}` },
      discardEmptyDirect: async (chatId: string) => { log.push(`discarded ${chatId}`); return true },
      enqueueShareText: async () => { log.push('queue'); await enqueue(); log.push('queued') }
    }
  }
  return { value, log }
}
const proto = AccountSession.prototype as unknown as { forwardChannelPostLink(this: unknown, r: unknown): Promise<void>; cancelChannelForward(this: unknown, id: string): boolean }

test('③-a a cancel that comes before main waits still cancels: nothing asked, no 1:1, nothing queued', async () => {
  const { value, log } = owner(async () => new Map())
  proto.cancelChannelForward.call(value, 'op1')
  await assert.rejects(proto.forwardChannelPostLink.call(value, request))
  assert.deepEqual(log, [])
})

test('③-b locked during the wait: no 1:1 is made and nothing queued', async () => {
  const { value, log } = owner(async () => { value.locked = true; return new Map() })
  await assert.rejects(proto.forwardChannelPostLink.call(value, request))
  assert.deepEqual(log, ['asked'])
})

test('③-c the queue refuses the cards: the 1:1 made for them goes again, empty', async () => {
  const { value, log } = owner(async () => new Map(), async () => { throw new Error('the post changed') })
  await assert.rejects(proto.forwardChannelPostLink.call(value, request))
  assert.deepEqual(log, ['asked', 'made u3', 'queue', 'discarded new_u3'])
})

test('③-d the lock and the cancel wiring: a lock ends the wait; a cancel reaches the account it was sent for', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(locked\) this\.channelForwardWait\?\.abort\.abort\(\)/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('cancel-channel-forward', \(uid, id\) => accounts\.get\(identifier\(uid\)\)\?\.cancelChannelForward\(identifier\(id\)\) \?\? false\)/)
})

// ④ P2 gaps 11-27 #4 (composer-text.ts): the photo box takes the field's words and empties it; closed by an account change
// (resetAccount runs the layer's onClose after the old window has gone), the words went to window.morse.saveDraft for the
// account no longer active — refused there (registry requireActive), the refusal swallowed: the words gone, the draft empty.
test('④ words a photo box took go back to their own account after an account change', async () => {
  const text = readFileSync('src/renderer/src/history/composer-text.ts', 'utf8')
  assert.match(text, /window\.morse\.giveBackComposerWords\(accountUid, chatId, text\)/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('give-back-composer-words', \(uid, chatId, text\) => accounts\.get\(identifier\(uid\)\)\?\.giveBackComposerWords\(identifier\(chatId\), draftText\(text\)\) \?\? false, true\)/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /giveBackComposerWords: \(uid, chatId, text\) => ipcRenderer\.invoke\('morse:give-back-composer-words', uid, chatId, text\)/)
  assert.match(readFileSync('src/shared/model.ts', 'utf8'), /giveBackComposerWords\(accountUid: string, chatId: string, text: string\): Promise<boolean>/)
  const give = (AccountSession.prototype as unknown as { giveBackComposerWords?(this: unknown, chatId: string, text: string): Promise<boolean> }).giveBackComposerWords
  assert.equal(typeof give, 'function', 'giveBackComposerWords')
  const drafts = new Map<string, string>([['x', '']]), saved: string[] = []
  const account = { closed: false, locked: false, draft: async (chatId: string) => drafts.get(chatId) ?? '', saveDraft: async (chatId: string, words: string) => { saved.push(`${chatId}:${words}`); drafts.set(chatId, words) } }
  assert.equal(await give!.call(account, 'x', '긴 메모'), true)
  assert.deepEqual(saved, ['x:긴 메모'])
  assert.equal(await give!.call(account, 'x', '다른 글'), false, 'a draft written meanwhile stays')
  // The lock closes every layer before the lock screen is drawn (7a680494, as tdesktop's lockByPasscode): main is locked by
  // then, so the photo box's words still go back as the draft — only a closed account (signed out, removed) refuses them.
  assert.equal(await give!.call({ ...account, locked: true }, 'y', '잠김'), true, 'the lock closed the photo box: its words are the draft')
  assert.equal(await give!.call({ ...account, closed: true }, 'z', '닫힘'), false)
  assert.deepEqual(saved, ['x:긴 메모', 'y:잠김'])
})
