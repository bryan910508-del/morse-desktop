import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ForwardPreviewKey } from '../../src/main/accounts/forward-drafts'
import type { ChatMessage } from '../../src/shared/model'
import type { MediaResource } from '../../src/main/media/media-document'

// Self-review ≈12-31 (ef5db86..d56b0ec, deep queue Desktop 3; reports/desktop/2026-11-19-self-review-1231.md) — the
// CONFIRMED findings F1 · F2 · F3.
const session = readFileSync('src/main/accounts/session.ts', 'utf8')
const box = readFileSync('src/renderer/src/boxes/forward-options-box.tsx', 'utf8')
const message = { id: 'm1', version: '1:0' } as ChatMessage
const resource = { path: 'chat_media/src/a.jpg', summary: { index: 0, kind: 'image', name: '사진', available: true, blind: false } } as MediaResource
const ask = { requestId: 'q', messageId: 'm1', version: '1:0', index: 0 }

// F2: a preview read still on its way when its box closed opened the key after the box was gone (up to 35 s later), and
// could take the key from a box opened since. Each read now holds a ticket; a close, or a newer read, voids it.
test('F2: a preview read answered after its box closed, or after another box opened, opens nothing', () => {
  const key = new ForwardPreviewKey()
  const late = key.begin('target')
  key.close('target')
  key.open(late, 'target', 'src', [{ message, resources: [resource] }])
  assert.equal(key.resource('src', ask), null, 'the box closed before the read answered')
  const first = key.begin('A'), second = key.begin('B')
  key.open(second, 'B', 'src', [{ message, resources: [resource] }])
  key.open(first, 'A', 'other', [{ message, resources: [resource] }])
  assert.equal(key.resource('src', ask), resource, 'the older read does not take the key from the box open now')
  assert.equal(key.resource('other', ask), null)
  const now = key.begin('C')
  key.open(now, 'C', 'src', [{ message, resources: [resource] }])
  assert.equal(key.resource('src', ask), resource, 'a read answered while its box is open opens it')
  const preview = session.slice(session.indexOf('  async forwardDraftPreview('), session.indexOf('  closeForwardDraftPreview('))
  assert.match(preview, /const ticket = this\.forwardPreview\.begin\(chatId\)[\s\S]*?this\.forwardPreview\.open\(ticket, chatId, held\.sourceChatId, sources\)/)
})

// F3: on an account switch the old account's box closes after main made the new one active, so its close (requireActive)
// was refused and the old session kept its key. Leaving the window lets it go.
test('F3: the window leaving the account lets the preview key go', () => {
  const leave = session.slice(session.indexOf('  leaveWindow(): void {'), session.indexOf('  // B184d: the window says where the room was left'))
  assert.match(leave, /this\.forwardPreview\.close\(\)/)
})

// F1: Enter on the forward bar opened the box, and the same keydown — reaching window after React had rendered the box
// and run its effect — saved and closed it at once. The box takes an Enter only from itself (or from nothing focused),
// never one another handler took; the lock screen's Enter is not its either (F4).
test('F1: the box takes only its own Enter', () => {
  assert.match(box, /if \(event\.defaultPrevented \|\| !ownEnter\(event\.target\)\) return/)
  assert.match(box, /const ownEnter = \(target: EventTarget \| null\): boolean => \{[\s\S]*?target === document\.body[\s\S]*?\.contains\(target\)/)
})
