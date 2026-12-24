import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { chatListPreviewText, messageListPreview } from '../../src/shared/chat-list-preview'
import { inquiryPreviewText } from '../../src/shared/channel-inquiries'
import { forwardDraftView, type ForwardDraftItem } from '../../src/shared/forward-draft'
import { messageCopyText } from '../../src/shared/message-copy'
import { mediaTileLabel } from '../../src/shared/message-kinds'
import { messageLine } from '../../src/main/accounts/inquiry-rows'
import { decodeInquiryMessage } from '../../src/main/accounts/channel-inquiries'
import * as pinned from '../../src/main/accounts/pinned-messages'
import { messageWords } from '../../src/main/messaging/notifications'
import { pendingText } from '../../src/main/messaging/outbox'
import type { ChatMessage } from '../../src/shared/model'

const pinnedPreview = (message: ChatMessage): string => (pinned as unknown as { pinnedPreview?(message: ChatMessage): string }).pinnedPreview?.(message) ?? ''
// #482 (user 12-21: a round video message shared into a room is listed as «동영상»; reports/desktop/2026-12-21-round-video-list-line.md).
// tdesktop asks the document first, everywhere it names one: isVideoMessage() → lng_in_dlg_video_message, before a plain
// video (data_media_types.cpp:1271-1274 · :1332-1336 · :1371-1372). One word, «영상 메시지», as iOS and Android say it.
const message = (circular: boolean, caption = '') => ({ id: 'm1', chatId: 'c1', senderId: 'u1', senderName: '', kind: 'video', text: '', caption, ...(circular ? { circular: true } : {}), position: { seconds: 1, nanoseconds: 0, id: 'm1' } }) as unknown as ChatMessage

test('a message this device holds says 영상 메시지 when it is round, in every line that names it', () => {
  assert.equal(messageListPreview(message(true)), '영상 메시지')
  assert.equal(messageWords(message(true)), '영상 메시지')
  assert.equal(pinnedPreview(message(true)), '영상 메시지')
  assert.equal(messageCopyText(message(true)), '[ 영상 메시지 ]')
  assert.equal(mediaTileLabel({ kind: 'video' }, undefined, true, String), '영상 메시지')
  const item = { sender: '나', kind: 'video', text: '', caption: '' } as ForwardDraftItem
  assert.equal(forwardDraftView('a', 'b', 1, [{ ...item, circular: true } as ForwardDraftItem], null).text, '영상 메시지')
  assert.equal(forwardDraftView('a', 'b', 1, [item], null).text, '동영상')
  const copy = (round: boolean) => ({ text: '', wire: { type: 'video', mediaUrl: 'gs://b/x', ...(round ? { isCircleVideo: true } : {}) } }) as unknown as Parameters<typeof pendingText>[0]
  assert.equal(pendingText(copy(true)), '영상 메시지')
  assert.equal(pendingText(copy(false)), '동영상')
})

test('a plain video keeps its own word', () => {
  assert.equal(messageListPreview(message(false)), '동영상')
  assert.equal(messageWords(message(false, '바다')), '동영상 · 바다')
  assert.equal(pinnedPreview(message(false)), '동영상')
  assert.equal(messageCopyText(message(false)), '[ 동영상 ]')
})

// talky-server and the functions write '📹 Video message' with lastMessageType 'video' from January 5 (review 12-21).
test('the room document’s line is read as a round video only where its type is a video', () => {
  assert.equal(chatListPreviewText('📹 Video message', 'video'), '영상 메시지')
  assert.equal(chatListPreviewText('🎬 Video', 'video'), '동영상')
  assert.equal(chatListPreviewText('📹 촬영 시작했어', 'text'), '📹 촬영 시작했어')
  assert.equal(chatListPreviewText('📹 원형 영상'), '영상 메시지', 'a line from before the type, as an older iOS wrote it')
})

test('an inquiry room says it in its line and in its bubbles', () => {
  assert.equal(inquiryPreviewText('📹 Video message'), '영상 메시지')
  assert.equal(messageLine({ type: { stringValue: 'video' }, isCircleVideo: { booleanValue: true } }), '📹 Video message')
  assert.equal(messageLine({ type: { stringValue: 'video' } }), '🎬 Video')
  const doc = (round: boolean) => ({ name: 'projects/talky-a38c3/databases/(default)/documents/channelInquiries/q1/messages/m1', updateTime: { seconds: '1', nanos: 0 },
    fields: { type: { stringValue: 'video' }, senderId: { stringValue: 'u1' }, senderType: { stringValue: 'owner' }, createdAt: { timestampValue: { seconds: '1', nanos: 0 } }, isCircleVideo: { booleanValue: round } } }) as unknown as Parameters<typeof decodeInquiryMessage>[0]
  assert.equal(decodeInquiryMessage(doc(true), { id: 'q1', cutoff: null }, 'me')?.label, '영상 메시지')
  assert.equal(decodeInquiryMessage(doc(false), { id: 'q1', cutoff: null }, 'me')?.label, '동영상')
})

test('a reply names it, and «원형 영상» is said nowhere', () => {
  assert.match(readFileSync('src/main/accounts/reply-context.ts', 'utf8'), /messageKindLabel\(message\.kind, message\.circular\)/)
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /return \{ sender, kind: message\.kind, \.\.\.\(message\.circular \? \{ circular: true as const \} : \{\}\),/)
  const files = (dir: string): string[] => readdirSync(dir).flatMap(name => { const path = join(dir, name); return statSync(path).isDirectory() ? files(path) : /\.(tsx?|json)$/.test(name) ? [path] : [] })
  assert.deepEqual(files('src').filter(path => readFileSync(path, 'utf8').includes('원형 영상')), [])
  const words = (language: string) => JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, string>
  assert.deepEqual([words('en')['영상 메시지 재생'], words('ru')['영상 메시지 재생'], words('ja')['영상 메시지 재생']], ['Play video message', 'Воспроизвести видеосообщение', '動画メッセージを再生'])
})
