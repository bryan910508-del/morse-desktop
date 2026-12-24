import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dropNext, forwardPreviewBase, forwardPreviewShown } from '../../src/shared/forward-draft'
import { ForwardPreviewKey } from '../../src/main/accounts/forward-drafts'
import type { ChatMessage } from '../../src/shared/model'
import type { MediaResource } from '../../src/main/media/media-document'

// F-forward «검토 정함 4» (Desktop = tdesktop EditDraftOptions; plan reports/desktop/2026-11-19-plan-forward-options-preview.md).

test('the other buttons turn the options round: names → names and captions (with a caption) → shown (forward_panel.cpp:255-271)', () => {
  assert.equal(dropNext(null, true), 'names')
  assert.equal(dropNext('names', true), 'namesAndCaptions')
  assert.equal(dropNext('namesAndCaptions', true), null)
  assert.equal(dropNext(null, false), 'names')
  assert.equal(dropNext('names', false), null, 'no caption: straight back')
})

const source = (extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'm1', chatId: 'src', senderId: 'peer', senderName: '김민수', kind: 'image', text: '', caption: '바다',
  position: { seconds: 100, nanoseconds: 0, id: 'm1' }, serverConfirmed: true, encrypted: false, readEligible: true, state: 'sent', edited: true, version: '1:0', system: false,
  reactions: [{ emoji: '👍', count: 1, mine: false }] as never, replyToId: 'r0', reply: { id: 'r0' } as never, attachments: [{ index: 0, kind: 'image', name: '사진', available: true, blind: false }], ...extra })

// draft_options.cpp:261-315 showForwardSelector: a copy as I would send it now — mine, outgoing, its media and words, the
// header unless the names are dropped (ignoreForwardFrom), the caption unless the captions are (ignoreForwardCaptions).
test('the preview is my copy as it would go now, its header and caption following the option at once', () => {
  const base = forwardPreviewBase(source(), 'me', '김민수', 1_790_000_000_000)
  assert.equal(base.senderId, 'me')
  assert.deepEqual([base.id, base.chatId, base.version], ['m1', 'src', '1:0'], 'its media are the original\'s, asked for by the preview key')
  assert.deepEqual(base.forward, { fromUid: 'peer', fromName: '김민수', date: null, hidden: false })
  assert.equal(base.position.seconds, 1_790_000_000)
  assert.deepEqual([base.reply, base.replyToId, base.reactions, base.edited, base.readEligible], [undefined, undefined, [], false, false], 'no reply, reactions or reading')
  const chained = forwardPreviewBase(source({ forward: { fromUid: 'first', fromName: '처음', date: 5, hidden: false } }), 'me', '김민수', 0)
  assert.equal(chained.forward?.fromName, '처음', 'a forwarded original names its own origin')
  assert.equal(forwardPreviewShown(base, null), base)
  assert.deepEqual([forwardPreviewShown(base, 'names').forward, forwardPreviewShown(base, 'names').caption], [undefined, '바다'])
  assert.deepEqual([forwardPreviewShown(base, 'namesAndCaptions').forward, forwardPreviewShown(base, 'namesAndCaptions').caption], [undefined, ''])
})

// Plan §3: the box's pictures are the draft's originals, read again — only while the box is open, only those.
test('the preview key answers for the draft\'s originals while the box is open, and for nothing else', () => {
  const resource = { path: 'chat_media/src/a.jpg', summary: { index: 0, kind: 'image', name: '사진', available: true, blind: false } } as MediaResource
  const key = new ForwardPreviewKey()
  key.open(key.begin('target'), 'target', 'src', [{ message: source(), resources: [resource] }])
  assert.equal(key.resource('src', { requestId: 'q', messageId: 'm1', version: '1:0', index: 0 }), resource)
  assert.equal(key.resource('src', { requestId: 'q', messageId: 'm1', version: '2:0', index: 0 }), null, 'another version')
  assert.equal(key.resource('src', { requestId: 'q', messageId: 'm2', version: '1:0', index: 0 }), null, 'not in the draft')
  assert.equal(key.resource('other', { requestId: 'q', messageId: 'm1', version: '1:0', index: 0 }), null, 'another room')
  assert.equal(key.resource('src', { requestId: 'q', messageId: 'm1', version: '1:0', index: 1 }), null)
  key.close('elsewhere')
  assert.equal(key.resource('src', { requestId: 'q', messageId: 'm1', version: '1:0', index: 0 }), resource, 'another chat\'s box closing leaves it')
  key.close('target')
  assert.equal(key.resource('src', { requestId: 'q', messageId: 'm1', version: '1:0', index: 0 }), null, 'the box closed: let go')
})
