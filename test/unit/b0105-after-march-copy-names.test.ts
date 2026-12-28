// Carried from the line after March (tests of e9ddf4ce, the chosen messages' copy alone).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { messageCopyText, selectedMessagesText } from '../../src/shared/message-copy'

// P2 gaps-88 C2-C4 · gaps-32 ★A1: what several chosen messages copy as. A file said «[ 파일 ]», an album of nine «[ 사진 ]», a poll
// «[ 투표 ]» and a voice message written out on screen left its words behind. tdesktop names one file by its own name (toPreview,
// data_media_types.cpp:1285-1290), says how many an album holds (SelectedCopyAlbumLabel, history_item_text.cpp:220-242), copies a
// poll's question and options (:2451-2466) and a voice message's shown transcript (:1377-1399).
const base = (id: string, seconds: number, extra: Record<string, unknown>) =>
  ({ id, kind: 'text' as const, text: '', encrypted: false, system: false, position: { seconds, nanoseconds: 0, id }, ...extra }) as never
const part = (kind: string, name = '') => ({ kind, name })

test('G88-C2 one file is named by its own name; an album says how many it holds', () => {
  assert.equal(messageCopyText(base('f', 1, { kind: 'file', attachments: [part('file', '계획.pdf')], caption: '봐 주세요' })), '[ 계획.pdf ]\n봐 주세요')
  assert.equal(messageCopyText(base('f', 1, { kind: 'file', attachments: [part('file', ' ')] })), '[ 파일 ]')
  assert.equal(messageCopyText(base('f', 1, { kind: 'file', attachments: [part('file', 'a'), part('file', 'b')] })), '[ 파일 2개 ]')
  assert.equal(messageCopyText(base('p', 1, { kind: 'image', attachments: [part('image'), part('image'), part('image')] })), '[ 사진 3장 ]')
  assert.equal(messageCopyText(base('p', 1, { kind: 'image', attachments: [part('image'), part('video')] })), '[ 사진·동영상 2개 ]')
  assert.equal(messageCopyText(base('p', 1, { kind: 'image', attachments: [part('image')] })), '[ 사진 ]')
})
test('G88-C4 a poll copies its question and options', () => {
  assert.equal(messageCopyText(base('q', 1, { kind: 'poll', poll: { question: ' 점심은? ', options: ['김밥', '라면'] } })), '[ 투표 : 점심은? ]\n- 김밥\n- 라면')
})
test('G88-C3 a voice message carries its transcript as shown, among others and alone', () => {
  const voice = base('v', 1, { kind: 'voice' }), word = base('t', 2, { text: '네' })
  const several = selectedMessagesText([voice, word], () => '나', message => (message as { id: string }).id === 'v' ? '여보세요' : '')
  assert.match(several, /^\[[^\]]+\] 나: \[ 음성 메시지 \]\n여보세요\n\[[^\]]+\] 나: 네$/)
  assert.equal(selectedMessagesText([voice], () => '나', () => '여보세요'), '여보세요')
  assert.equal(selectedMessagesText([voice], () => '나'), '')
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /message => message\.kind === 'voice' \? shownTranscript\(accountUid, chatId, message\.id\) : ''\)/)
})
