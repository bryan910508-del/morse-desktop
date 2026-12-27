import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { SendSuspension, suspendedUntilOf } from '../../src/main/messaging/send-suspension'
import { retryableRejections, deliveryReason, suspendedNotice } from '../../src/main/messaging/text-identity'
import { InquirySends } from '../../src/main/accounts/inquiry-sends'
import { executeInquirySend, type InquirySendCommand } from '../../src/main/storage/inquiry-send-table'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Review 11-22 22:5x (handoff/deep-queue-1122-night.md «Desktop» 1; reports/server/2026-11-22-message-flood-bulk.md §3):
// the server stops an account that sent more than 30 messages in a minute for five minutes (users/{uid}.suspendedUntil,
// index.js:1553-1594 @8dffa83c) and refuses every send meanwhile — the socket and sendMorseMessage answer
// {ok:false, error:'SUSPENDED'} with no end in it (talky morse-message-authority.js:277, :460-462 @c0c12d5).
// Before, Desktop marked each refused row failed on its own and went on to the next: 100 copies left about 70 rows failed,
// each to be sent again by hand. Android keeps the row queued and the whole queue waits for the suspension's end and a
// second more, reading the end from the account's own user document (MessagingController.kt:5629-5635, :5738-5745;
// AccountSendSuspension.kt:46-60 @52a09b15) — tgnet's FLOOD_WAIT, the request held rather than failed.

const uid = 'sub1', userPath = `${documents}/users/${uid}`
const userDoc = (fields: FirestoreDocument['fields']): FirestoreDocument => ({ name: userPath, fields } as FirestoreDocument)
const at = (ms: number) => ({ timestampValue: { seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1e6 } })

test('the end is read from the account\'s own user document; none or an odd one is no suspension', () => {
  assert.equal(suspendedUntilOf(userDoc({ suspendedUntil: at(1_800_000_123_456) })), 1_800_000_123_456)
  assert.equal(suspendedUntilOf(userDoc({})), 0)
  assert.equal(suspendedUntilOf(null), 0)
  assert.equal(suspendedUntilOf(userDoc({ suspendedUntil: { stringValue: 'soon' } })), 0)
  assert.equal(suspendedUntilOf(userDoc({ suspendedUntil: { timestampValue: { seconds: 'x', nanos: 0 } } })), 0)
})

test('the queue waits the end and a second more, or 2 s when the end is not known; a failed read keeps the last end', async () => {
  let now = 1_000_000, answer: () => Promise<FirestoreDocument | null> = async () => userDoc({ suspendedUntil: at(now + 300_000) })
  let reads = 0
  const suspension = new SendSuspension(async () => { reads++; return answer() }, () => now)
  assert.equal(suspension.held(), false)
  assert.equal(suspension.resumeDelay(), 2000, 'nothing known yet: tgnet\'s 2 s')
  assert.equal(await suspension.refresh(new AbortController().signal), 1_300_000)
  assert.equal(reads, 1, 'read once')
  assert.equal(suspension.held(), true)
  assert.equal(suspension.resumeDelay(), 301_000)
  now += 100_000
  assert.equal(suspension.resumeDelay(), 201_000)
  answer = async () => { throw new Error('offline') }
  assert.equal(await suspension.refresh(new AbortController().signal), 1_300_000, 'a failed read keeps the last known end (iOS cachedSuspendedUntil)')
  answer = async () => userDoc({})
  assert.equal(await suspension.refresh(new AbortController().signal), 0, 'lifted: read as lifted')
  assert.equal(suspension.held(), false)
  assert.equal(suspension.resumeDelay(), 2000)
  now = 2_000_000
  answer = async () => userDoc({ suspendedUntil: at(1_500_000) })
  await suspension.refresh(new AbortController().signal)
  assert.equal(suspension.held(), false, 'an end already past holds nothing')
  assert.equal(suspension.resumeDelay(), 2000)
})

test('the one notice, said in one place (text-identity), for the queue and the inquiry room', () => {
  assert.equal(suspendedNotice(), '현재 계정의 전송이 제한되어 있습니다.')
  assert.equal(deliveryReason('SUSPENDED'), suspendedNotice())
  // A row an older version left failed as SUSPENDED is still sent again by hand.
  assert.ok(retryableRejections.has('SUSPENDED'))
})

const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
const drain = outbox.slice(outbox.indexOf('private async drain('), outbox.indexOf('private startUpload('))

test('the outbox: a SUSPENDED answer keeps the row queued and the whole queue waits, instead of failing that row', () => {
  const branch = drain.indexOf('error.reason === suspendedRejection'), definite = drain.indexOf('sendRefusalFinal(error.reason)')
  assert.ok(branch > 0 && branch < definite, 'it is told apart before the refusals that fail a row')
  const step = drain.slice(branch, definite)
  assert.match(step, /kind: 'release-unemitted', id: intent\.id/, 'the row goes back to queued, nothing was stored')
  assert.match(step, /this\.suspension\?\.refresh\(signal\)/, 'the end is read now (Android refresh(notice = true))')
  assert.match(step, /this\.holdUntil = Infinity\s*\n\s*try \{ await this\.suspension\?\.refresh\(signal\) \} finally \{ this\.holdUntil = Date\.now\(\) \+ \(this\.suspension\?\.resumeDelay\(\) \?\? 2000\) \}/,
    'no other row of any room goes meanwhile, while its end is asked or after (Android break; run in rooms-at-once-427 A4)')
  assert.doesNotMatch(step, /state: 'failed'/)
  // Every room waits: the drain looks at the hold before it picks a row.
  const top = drain.slice(0, drain.indexOf('nextIntent('))
  assert.match(top, /if \(Date\.now\(\) < this\.holdUntil\) \{\s*if \(flying\.size\) \{ await turn\(\); continue \}[^}]*this\.wake = setTimeout\(\(\) => this\.kick\(\), [^}]*return\s*\}/)
  assert.match(outbox, /export const suspendedRejection = 'SUSPENDED'|import \{[^}]*suspendedRejection[^}]*\} from '\.\/text-identity'/)
})

test('the outbox: while it waits, its queued rows say why, not «메시지 전송 대기 중»', () => {
  const frame = outbox.slice(outbox.indexOf('private frame('), outbox.indexOf('private mediaOf('))
  assert.match(frame, /row\.state === 'queued' \? \(Date\.now\(\) < this\.holdUntil \? suspendedNotice\(\) : tr\('메시지 전송 대기 중'\)\)/)
  // The hold outlives a lost connection (pause) — the suspension is the server's, not the link's.
  const pause = outbox.slice(outbox.indexOf('  pause(): void {'), outbox.indexOf('  resume(): void {'))
  assert.doesNotMatch(pause, /holdUntil/)
})

test('the session gives the outbox and the inquiry room one reader of the end', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /new SendSuspension\(signal => \{[^}]*this\.reader[^}]*getDocument\(`\$\{documents\}\/users\/\$\{profile\.uid\}`, signal\)/, 'its own user document')
  assert.match(session, /this\.delivery\.suspension = this\.sendSuspension/)
  assert.match(session, /this\.inquirySends\.suspension = this\.sendSuspension/)
})

// The inquiry room's callable throws the suspension as permission-denied «Sending suspended.» with no reason
// (assertMessagePolicy, morse-release-authority.js:241, from sendMorseInquiryMessage :280 @8dffa83c) — the same status as
// «Membership required.» or «Recipient unavailable.». The account's user document tells them apart.
const room = 'ch1_sub1'
function database(): Database.Database {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE inquiry_sends (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, inquiry_id TEXT NOT NULL, digest TEXT NOT NULL,
    payload TEXT NOT NULL, media BLOB, media_url TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);`)
  return db
}
const opened: InquirySends[] = []
after(async () => { for (const sends of opened) await sends.close() })
const wait = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds))
async function refusedInquiry(suspension: SendSuspension | null, error: MorseCallableFailure): Promise<{ state?: string; reason?: string }> {
  const db = database(), messageId = randomUUID().toUpperCase()
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) }
  const sends = new InquirySends(uid, auth, () => {}, async <T>(command: InquirySendCommand) => executeInquirySend(db, command) as T, () => {}, {
    send: async () => { throw error }, upload: async () => 'https://storage/x'
  })
  opened.push(sends)
  sends.suspension = suspension
  await sends.load()
  await sends.enqueue({ id: messageId, inquiryId: room, message: { senderType: 'subscriber', type: 'text', text: '문의' }, preview: { kind: 'text', text: '문의' } })
  await wait(40)
  const [row] = sends.items()
  return { state: row?.state, reason: row?.reason }
}
const wrong = '보내지 못했어요'

test('the inquiry room: refused while the account is suspended, it says so — not that this person cannot be written to', async () => {
  const now = Date.now()
  const suspended = new SendSuspension(async () => userDoc({ suspendedUntil: at(now + 300_000) }), () => Date.now())
  // Review 11-23 10:3x (O4, inquiry-suspend-hold.test.ts): it no longer fails — it waits for the end, saying why.
  assert.deepEqual(await refusedInquiry(suspended, new MorseCallableFailure('answered', 'PERMISSION_DENIED')), { state: 'sending', reason: suspendedNotice() })
})

test('the inquiry room: another refusal of the same status keeps its notice', async () => {
  const now = Date.now()
  const free = new SendSuspension(async () => userDoc({}), () => Date.now())
  assert.deepEqual(await refusedInquiry(free, new MorseCallableFailure('answered', 'PERMISSION_DENIED')), { state: 'failed', reason: wrong }, 'not suspended: membership or the other side')
  const unread = new SendSuspension(async () => { throw new Error('offline') }, () => Date.now())
  assert.deepEqual(await refusedInquiry(unread, new MorseCallableFailure('answered', 'PERMISSION_DENIED')), { state: 'failed', reason: wrong }, 'the end could not be read')
  assert.deepEqual(await refusedInquiry(null, new MorseCallableFailure('answered', 'PERMISSION_DENIED')), { state: 'failed', reason: wrong })
  assert.deepEqual(await refusedInquiry(null, new MorseCallableFailure('answered', 'PERMISSION_DENIED', 'PEER_UNAVAILABLE')), { state: 'failed', reason: wrong }, '#835: named (server 2-02), the same words')
  assert.deepEqual(await refusedInquiry(null, new MorseCallableFailure('answered', 'FAILED_PRECONDITION', 'FORWARDS_RESTRICTED')), { state: 'failed', reason: '비공개 채널의 게시물은 전달할 수 없어요.' }, 'named under another status')
  for (const reason of ['', 'some-new-reason']) assert.deepEqual(await refusedInquiry(null, new MorseCallableFailure('answered', 'FAILED_PRECONDITION', reason)), { state: 'failed', reason: '보내지 못했어요' })
  const suspended = new SendSuspension(async () => userDoc({ suspendedUntil: at(now + 300_000) }), () => Date.now())
  const named = await refusedInquiry(suspended, new MorseCallableFailure('answered', 'PERMISSION_DENIED', 'ACCOUNT_RESTRICTED'))
  assert.equal(named.state, 'failed')
  assert.notEqual(named.reason, suspendedNotice(), 'a refusal that names its reason is that reason, not the suspension')
})
