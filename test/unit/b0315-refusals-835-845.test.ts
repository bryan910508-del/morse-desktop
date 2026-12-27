import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountToolsApi } from '../../src/main/api/account-tools'
import { ChannelMembershipApi } from '../../src/main/api/channel-membership'
import { inviteFailureText } from '../../src/main/api/invite-failure'
import { deliveryReason, retryableRejections, sendRefusalFinal } from '../../src/main/messaging/text-identity'
import { ServerTranslator } from '../../src/main/messaging/server-translation'
import { lookupContact, SearchedTooOften, type LookupWays } from '../../src/main/network/contact-lookup'
import { DocumentWriteFailure, FirestoreReader, newReportId } from '../../src/main/network/firestore-rpc'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { maxTranslationText, translationMessage } from '../../src/shared/translation'
import type { ReportRequest } from '../../src/shared/reports'

// #835 · #838 · #839 · #845 (marketing 2026-12-24-error-texts.md): what a failure says is why it failed, and «again» is offered only where again can work.
const auth = { signal: new AbortController().signal, storageScope: 's:1', authorize: async () => ({ idToken: 'i', appCheckToken: 'a', expiresAt: Date.now() + 3600000 }) }
const proto = FirestoreReader.prototype as unknown as Record<string, unknown>
async function withReader<T>(methods: Record<string, unknown>, work: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(methods).map(key => [key, proto[key]]))
  Object.assign(proto, methods)
  try { return await work() } finally { Object.assign(proto, before) }
}
const reason = async (work: Promise<unknown>): Promise<string> => work.then(() => 'done', (error: Error) => error.message)

test('#835 a deleted account and a chat that is gone are not sent to again; what may change can be', () => {
  for (const code of ['PEER_GONE', 'CHAT_MISSING']) { assert.equal(retryableRejections.has(code), false, code); assert.equal(sendRefusalFinal(code), true, code) }
  for (const code of ['BLOCKED', 'NOT_PARTICIPANT', 'POSTING_RESTRICTED']) assert.equal(retryableRejections.has(code), true, code)
  assert.equal(deliveryReason('PEER_GONE'), '삭제된 계정이라 보내지 못했어요')
  assert.equal(deliveryReason('BLOCKED'), '보내지 못했어요', '#906: the one who was blocked is not told')
  assert.equal(deliveryReason('BLOCKED'), deliveryReason('SOME_CODE_FROM_A_LATER_SERVER'), 'the words of any failure without a reason')
  for (const code of ['CHAT_MISSING', 'NOT_PARTICIPANT']) assert.equal(deliveryReason(code), '더 이상 참여하지 않는 대화라 보내지 못했어요.')
  assert.equal(deliveryReason('POSTING_RESTRICTED'), '이 대화에 글을 쓸 권한이 없어요.')
})

test('#838 auto-delete refused by the server is not the connection', async () => {
  const tools = new AccountToolsApi('u1', auth as never, () => {})
  const saying = (failure: Error) => withReader({ setChatAutoDelete: async () => { throw failure } }, () => reason(tools.setChatAutoDelete('chat1', 60)))
  assert.equal(await saying(new DocumentWriteFailure(false, 7)), '이 대화의 자동 삭제를 바꿀 수 없어요. 권한이 바뀌었을 수 있어요.')
  assert.equal(await saying(new DocumentWriteFailure(false)), '자동 삭제 설정을 저장할 수 없어요. 연결을 확인해 주세요.', 'it never left')
  assert.equal(await withReader({ setChatAutoDelete: async () => { throw new DocumentWriteFailure(true, 14) } }, () => tools.setChatAutoDelete('chat1', 60)), 'unconfirmed')
})

test('#839 an invite link: cut off, over, used, one\'s own, not found — each as it is', () => {
  const answered = (status: string) => inviteFailureText(new MorseCallableFailure(status === 'DEADLINE_EXCEEDED' ? 'unknown' : 'answered', status))
  assert.match(answered('DEADLINE_EXCEEDED'), /기한이 지났어요/); assert.match(answered('ALREADY_EXISTS'), /이미 쓴 초대 링크/)
  assert.match(answered('INVALID_ARGUMENT'), /내가 만든/); assert.match(answered('NOT_FOUND'), /찾을 수 없어요/); assert.match(answered('INTERNAL'), /링크를 다시 확인해 주세요/)
  for (const cut of [new MorseCallableFailure('not-sent', 'UNAVAILABLE', '', 'ENOTFOUND'), new MorseCallableFailure('unknown', 'UNKNOWN', '', 'TimeoutError')]) assert.match(inviteFailureText(cut), /연결이 끊겨/)
})

test('#839 a channel: a join that never left does not call the channel gone, and a leave of one that is gone says so', async () => {
  const real = globalThis.fetch, answer = (status: number, body: object) => { globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as typeof fetch }
  try {
    const offline = new ChannelMembershipApi('u1', { ...auth, authorize: async () => { throw new Error('offline') } } as never, () => {})
    assert.equal(await reason(offline.join('ch1')), '채널에 가입하지 못했어요. 연결을 확인하고 다시 시도해 주세요.')
    assert.equal(await reason(offline.leave('ch1')), '채널에서 나가지 못했습니다. 연결을 확인해 주세요.')
    const api = new ChannelMembershipApi('u1', auth as never, () => {})
    answer(404, { error: { status: 'NOT_FOUND', message: 'x' } }); assert.equal(await api.leave('ch1'), 'gone')
    assert.match(await reason(api.join('ch1')), /채널이 없어졌거나 참여가 제한되었습니다/)
    answer(403, { error: { status: 'PERMISSION_DENIED', message: 'x' } }); assert.match(await reason(api.leave('ch1')), /잠시 후 다시 시도해 주세요/, 'another refusal is not «gone»')
  } finally { globalThis.fetch = real }
})

const request: ReportRequest = { target: { type: 'user', targetId: 'u2' }, category: 'spam', extra: '' }
test('#845 a report without an answer goes again as the same one, and counts once', async () => {
  const tools = new AccountToolsApi('u1', auth as never, () => {}), ids: string[] = [], answers: (Error | null)[] = []
  await withReader({ createReport: async (id: string) => { ids.push(id); const failure = answers.shift(); if (failure) throw failure } }, async () => {
    answers.push(new DocumentWriteFailure(true, 14)); assert.match(await reason(tools.report(request)), /접수됐는지 확인하지 못했어요\. 다시 신고해도 한 번만 접수돼요/)
    answers.push(new DocumentWriteFailure(false)); assert.match(await reason(tools.report(request)), /연결을 확인한 뒤/, 'offline: still kept')
    answers.push(new DocumentWriteFailure(false, 7)); assert.equal(await reason(tools.report({ ...request, category: 'scam' })), 'done', 'it is there: nobody may write over a report')
    assert.equal(new Set(ids).size, 1)
    answers.push(new DocumentWriteFailure(false, 7)); assert.match(await reason(tools.report(request)), /서버가 신고 저장을 허용하지 않았어요/, 'a new one, refused')
    answers.push(new DocumentWriteFailure(true, 14), new DocumentWriteFailure(true, 6)); await reason(tools.report(request)); assert.equal(await reason(tools.report(request)), 'done')
    assert.equal(new Set(ids).size, 3)
  })
  assert.match(newReportId(), /^[A-Za-z0-9]{20}$/)
})

test('#845 too many searches, a text too long, a video cut off half-way, a photo refused', async () => {
  const ways = (failure: Error): LookupWays => ({ call: (async () => { throw failure }) as never, pause: async () => {}, record: () => {}, now: () => 0 })
  await assert.rejects(lookupContact(auth as never, 'abcd2345', auth.signal, false, ways(new MorseCallableFailure('answered', 'RESOURCE_EXHAUSTED'))), error => error instanceof SearchedTooOften && /검색을 너무 많이 했어요/.test(error.message))
  await assert.rejects(lookupContact(auth as never, 'abcd2345', auth.signal, false, ways(new MorseCallableFailure('answered', 'INTERNAL'))), error => !(error instanceof SearchedTooOften))
  const asked: unknown[] = [], translator = new ServerTranslator('u1', async (_name, data) => { asked.push(data); return { results: [] } })
  const result = (await translator.translate('chat1', [{ id: 'long', text: 'a'.repeat(maxTranslationText + 1) }])).get('long')!
  assert.equal(result.status, 'too-long'); assert.equal(asked.length, 0); assert.equal(translationMessage(result), '메시지가 너무 길어 번역할 수 없어요.')
  const read = (path: string): string => readFileSync(path, 'utf8')
  assert.match(read('src/main/media/media-session.ts'), /owner\.ranged!\.finish\(\)\.catch\(error => \{\n\s*this\.requireCurrent\(owner\)\n\s*throw error instanceof MediaFailure \? error : new MediaFailure\(tr\('영상을 끝까지 받지 못해/)
  for (const file of ['group', 'channel']) assert.match(read(`src/main/network/${file}-photo-upload-api.ts`), /\[401, 403\][^\n]*사진을 올릴 권한이 없어요\./)
  assert.match(read('src/main/accounts/contact-discovery.ts'), /error instanceof SearchedTooOften \? error\.message/)
})
