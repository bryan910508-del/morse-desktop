import assert from 'node:assert/strict'
import { test } from 'node:test'
import { messageWords } from '../../src/main/messaging/notifications'
import { messageListPreview } from '../../src/shared/chat-list-preview'
import type { ChatMessage } from '../../src/shared/model'

// P2 gaps-12 ★1 (reports/desktop/2026-12-05-p2-gaps-12.md, overnight §Desktop 3) @42f8a36d4: a notification's words for a message are
// the chat list's line for it — tdesktop builds both from the media's own preview (data_media_types.cpp:2439-2445 a poll's
// question · :1341-1342 a file's name), then the caption. Here the list's line is messageListPreview (chat-list-preview.ts).
const make = (over: Record<string, unknown>): ChatMessage => ({ id: 'm', kind: 'text', text: '', caption: '', system: false, encrypted: false, ...over }) as unknown as ChatMessage

test('G12A-1 a poll, a file, a contact and an event read as their list line; a caption follows', () => {
  const poll = make({ kind: 'poll', text: '투표', poll: { question: '점심 뭐 먹을까?' } })
  assert.equal(messageWords(poll), '점심 뭐 먹을까?')
  const file = make({ kind: 'file', attachments: [{ index: 0, kind: 'file', name: '보고서.pdf', available: true, blind: false }] })
  assert.equal(messageWords(file), '보고서.pdf')
  assert.equal(messageWords(make({ kind: 'file', attachments: [], caption: '봐 주세요' })), '파일 · 봐 주세요')
  assert.equal(messageWords(make({ kind: 'contact' })), '연락처')
  assert.equal(messageWords(make({ kind: 'event', text: '' })), '일정')
  for (const kind of ['poll', 'file', 'contact', 'event', 'image', 'video', 'voice', 'sticker', 'location'] as const) {
    const one = make({ kind, poll: { question: 'q' }, attachments: [{ index: 0, kind: 'file', name: 'n.txt', available: true, blind: false }] })
    assert.equal(messageWords(one), messageListPreview(one), `${kind}: the list's line`)
  }
  assert.equal(messageWords(make({ kind: 'image', caption: '바다' })), '사진 · 바다')
  assert.equal(messageWords(make({ kind: 'text', text: '안녕' })), '안녕')
  assert.equal(messageWords(make({ kind: 'unsupported', text: '' })), '메시지', 'nothing to say: «메시지»')
})
