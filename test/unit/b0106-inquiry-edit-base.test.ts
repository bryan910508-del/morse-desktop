import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { DocumentWriteFailure } from '../../src/main/network/firestore-rpc'
import { wordsDigest } from '../../src/main/network/message-edit-api'
import { inquiryEditRequest } from '../../src/shared/channel-inquiries'

// #414 (contracts/414-edit-command.md §0-1): an edit starts from the words the person saw when they began. A chat's edit is refused when the message has other
// words by then (message-actions.ts unchanged); an inquiry room's took the words of the moment it was saved, and went over those of another device without a word.
const me = 'me', moved = '메시지가 변경됐어요. 최신 메시지에서 다시 선택해 주세요.', unsure = '편집 결과를 확인하지 못했어요. 잠시 후 대화를 확인해 주세요.'
type Answer = 'ok' | 'lost'
function room(on: boolean) {
  const sent: Record<string, unknown>[] = [], wrote: string[] = [], answers: Answer[] = [], item = { id: 'i1', own: true, kind: 'text', text: 'first', edited: false }
  const auth = { signal: new AbortController().signal, idToken: async () => 'x', authorize: async () => ({ idToken: 'x' }), sender: { edits: true, edit: async (payload: Record<string, unknown>) => {
    sent.push(payload); return answers.shift() === 'lost' ? { ok: false, reason: 'PERSIST_FAILED' } : { ok: true, roomId: payload.inquiryId, messageId: 'i1', clientRevision: payload.clientRevision } } } }
  const inquiries = new ChannelInquiries(me, auth as never, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {}, undefined, undefined, undefined, undefined, async () => on)
  Object.assign(inquiries as object, { requireThread: () => ({ value: { items: [item] } }), reader: { editInquiryMessage: async (_room: string, _id: string, words: string) => {
    wrote.push(words); if (answers.shift() === 'lost') throw new DocumentWriteFailure(true, 14) } } })
  const edit = (text: string, base?: string): Promise<string> => inquiries.edit({ requestId: 'r', inquiryId: 'ch1_s1', messageId: 'i1', text, ...(base === undefined ? {} : { base }) } as never).then(() => '', (error: Error) => error.message)
  return { sent, wrote, answers, item, edit }
}

test('words another device gave the message while the box was open are not gone over, by the command or as before it', async () => {
  for (const on of [true, false]) {
    const a = room(on); a.item.text = 'from the phone'
    assert.deepEqual([await a.edit('mine', 'first'), a.sent.length, a.wrote], [moved, 0, []])
    // Opened again on the words there now, it goes.
    assert.equal(await a.edit('mine', 'from the phone'), ''); assert.deepEqual([a.sent.length, a.wrote.length], on ? [1, 0] : [0, 1])
    if (on) assert.equal(a.sent[0]!.baseDigest, wordsDigest('from the phone'))
  }
})

test('an edit whose answer was lost, and which is there after all, is not «changed elsewhere» for the same box', async () => {
  const old = globalThis.fetch; globalThis.fetch = (async () => new Response('<html>', { status: 502 })) as never
  try {
    const a = room(false); a.answers.push('lost'); assert.equal(await a.edit('mine', 'first'), unsure)
    // The listen brought it: pressed again as it is, it is done and the box closes.
    a.item.text = 'mine'; assert.deepEqual([await a.edit('mine', 'first'), a.wrote], ['', ['mine']])
    // With more words, it goes on from its own; not over another device's.
    const b = room(false); b.answers.push('lost'); assert.equal(await b.edit('mine', 'first'), unsure); b.item.text = 'from the phone'
    assert.deepEqual([await b.edit('mine, more', 'first'), b.wrote], [moved, ['mine']])
    b.item.text = 'mine'; assert.deepEqual([await b.edit('mine, more', 'first'), b.wrote], ['', ['mine', 'mine, more']])
  } finally { globalThis.fetch = old }
})

test('the window says the words it opened with, and the request takes them only as words', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /editInquiryMessage\(accountUid, \{ requestId, inquiryId, messageId: item\.id, text: next, base: item\.text \}\)/)
  const ids = { requestId: '0b0b0b0b-1111-4111-8111-111111111111', inquiryId: 'ch1_s1', messageId: 'i1', text: 'mine' }
  assert.equal(inquiryEditRequest({ ...ids, base: 'first' }).base, 'first'); assert.equal('base' in inquiryEditRequest(ids), false)
  assert.throws(() => inquiryEditRequest({ ...ids, base: 3 })); assert.throws(() => inquiryEditRequest({ ...ids, base: 'x'.repeat(100_001) }))
})
