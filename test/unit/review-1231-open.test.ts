import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inquiryReadAgain, inquiryReadCut } from '../../src/main/accounts/entry-wait'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { ReadFailure, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { forwardDraftView } from '../../src/shared/forward-draft'

// Review 18:5x (reports/desktop/2026-11-18-1231-open.md ① · ②).
const session = readFileSync('src/main/accounts/session.ts', 'utf8')
const inquiries = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
const body = (source: string, start: string, end: string): string => {
  const from = source.indexOf(start)
  assert.ok(from >= 0, start)
  return source.slice(from, source.indexOf(end, from + start.length))
}

// ① tdesktop ForwardPanel::updateTexts names every message by its original sender — one's own too, by one's own name
// (history_view_forward_panel.cpp:147-151: originalSender()->shortName(), name() when it is the only one).
test('① the forward bar names one\'s own message by one\'s own name, not «나»', () => {
  const item = body(session, '  private forwardDraftItem(', '\n  }\n')
  assert.doesNotMatch(item, /own \? tr\('나'\)/, 'no «나» for one\'s own message (only when the account has no name yet)')
  assert.match(item, /message\.senderId === own \? this\.account\.displayName/)
  const one = forwardDraftView('c', 'src', 1, [{ sender: '김민수', kind: 'text', text: '안녕', caption: '' }], null)
  assert.equal(one.from, '김민수')
  const mixed = forwardDraftView('c', 'src', 1, [{ sender: '김민수', kind: 'text', text: 'a', caption: '' }, { sender: '전영찬', kind: 'text', text: 'b', caption: '' }], null)
  assert.equal(mixed.from, '김민수, 전영찬', 'several names joined as before')
})

// ② SR19 F2, as the review decided (18:5x, corrected 18:4x): only a read this device cut ends quietly — its account's signal
// aborted (the account changed; a room left is no longer current). A CANCELLED the server or the transport gave while the
// read was alive — and a read that ran out of its time — is UNKNOWN's: «연결을 확인해 주세요», and the room tries again on R10's
// clock (retryDelay), so it is never left loading with nothing said. Anything else stays as it is.
test('② which cut is this device\'s, and which read goes again', () => {
  const account = new AbortController()
  assert.equal(inquiryReadCut(AbortSignal.any([account.signal, AbortSignal.timeout(35000)])), false)
  account.abort()
  assert.equal(inquiryReadCut(AbortSignal.any([account.signal, AbortSignal.timeout(35000)])), true, 'the account changed')
  const timedOut = new AbortController(); timedOut.abort(new DOMException('timeout', 'TimeoutError'))
  assert.equal(inquiryReadCut(timedOut.signal), false, 'its own time ran out: not the person\'s')
  assert.equal(inquiryReadAgain(new ReadFailure('network', 'CANCELLED/rst-stream')), true)
  assert.equal(inquiryReadAgain(new ReadFailure('cancelled')), true)
  assert.equal(inquiryReadAgain(new ReadFailure('network', 'UNKNOWN/stream')), false, 'UNKNOWN: its wording, as before')
  assert.equal(inquiryReadAgain(new ReadFailure('permission', 'PERMISSION_DENIED/x')), false)
})

const inquiryId = 'ch-a_me'
function open(read: () => Promise<FirestoreDocument | null>, account: AbortController) {
  const credentials = { signal: account.signal, authorize: async () => { throw new Error('offline') } } as unknown as ReadCredentials
  const inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {})
  ;(inquiries as unknown as { reader: unknown }).reader = { getDocument: read, watch: () => () => {}, query: async () => [] }
  inquiries.openThread({ requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId })
  const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
  const thread = () => (inquiries as unknown as { thread: { value: { status: string; message: string }; reopen?: () => void } | null }).thread
  return { inquiries, settle, thread }
}
test('② a CANCELLED after the account changed: no notice', async () => {
  const account = new AbortController()
  const rig = open(async () => { account.abort(); throw new ReadFailure('network', 'CANCELLED/rst-stream') }, account)
  await rig.settle()
  assert.equal(rig.thread()?.value.message, '')
  assert.equal(rig.thread()?.reopen, undefined, 'nothing tries again')
})
test('② a CANCELLED while the read was alive: the network wording, and it tries again', async () => {
  const account = new AbortController()
  let reads = 0
  const rig = open(async () => { reads++; throw new ReadFailure('network', 'CANCELLED/rst-stream') }, account)
  await rig.settle()
  assert.deepEqual([rig.thread()?.value.status, rig.thread()?.value.message], ['error', '문의를 열지 못했습니다. 연결을 확인해 주세요.'])
  assert.equal(typeof rig.thread()?.reopen, 'function', 'a try again is waiting (R10 clock)')
  assert.equal(reads, 1)
  rig.thread()!.reopen!(); account.abort()
  const start = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.match(start, /if \(inquiryReadAgain\(error\)\) this\.reopenWhenLive\(state, retryDelay\)/)
})
