import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { copyScheduledAt, forwardQueueFields, prepareForwardCopies, writeForwardCopies, type ForwardCopyEntry, type ScheduledForwardInput } from '../../src/main/accounts/scheduled-forward'
import { forwardCopyWire } from '../../src/main/storage/forward-media-table'
import { forwardScheduleRequest } from '../../src/shared/deferred-send'
import { deferredTitle } from '../../src/renderer/src/history/deferred-send'
import type { PreparedForwardItem } from '../../src/main/storage/forward-batch-protocol'
import type { PreparedForwardMedia } from '../../src/main/storage/forward-media-protocol'
import type { ChatMessage } from '../../src/shared/model'
import type { MediaResource } from '../../src/main/media/media-document'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'


type Run = ScheduledForwardInput & { submit(entry: ForwardCopyEntry): Promise<void> }
// Made, then written in order (review 18:0x F4): the session's two steps, with a queue that holds nothing yet.
async function schedule(run: Run): Promise<void> {
  const entries = await prepareForwardCopies(run)
  await writeForwardCopies(entries, new Map(), { retry: async () => {}, submit: entry => run.submit(entry) }, new Map())
}

// Contract F-forward «다름 5» (contracts/F-forward-scheduled-draft.md, approved by review 17:2x): with forward_media_share
// on, «예약 전송» · «온라인시 보내기» queue the field's copies too — tdesktop's sendMessage → finishForwarding →
// forwardMessages with the same options (apiwrap.cpp:3862-3881 · :3953-3964). The copies are the shared copies' wire
// (no upload) plus the queue fields, after the text, each a millisecond later; any medium not shared refuses the whole.
const bucket = 'talky-a38c3.firebasestorage.app'
const photoPath = 'chat_media/src1/p1.jpg'
const resource = (path: string): MediaResource => ({ path, summary: { available: true, name: 'p1.jpg' } } as unknown as MediaResource)
const source = (id: string, kind: string, extra: Record<string, unknown> = {}) =>
  ({ message: { id, kind, text: kind === 'text' ? `글 ${id}` : '', version: '1:0', ...extra } as unknown as ChatMessage, resources: kind === 'text' ? [] : [resource(photoPath)] })
const sharedPhoto = (silent: boolean): PreparedForwardMedia => ({ kind: 'image', metadata: { mediaWidthPx: 10, mediaHeightPx: 20, thumbData: 'AAAA' }, caption: '캡션', isSilent: silent, blind: false,
  parts: [], shared: { urls: [`gs://${bucket}/${photoPath}`], targets: ['chat1'], name: 'p1.jpg' } } as PreparedForwardMedia)

function input(over: Partial<Run> = {}): Run & { submitted: Parameters<Run['submit']>[0][]; shareCalls: string[][] } {
  const submitted: Parameters<Run['submit']>[0][] = [], shareCalls: string[][] = []
  return {
    uid: 'me', chatId: 'chat1', sourceChatId: 'src1', draftKey: 'run1.1', kind: 'scheduled', scheduledAt: 1_900_000_000_000, recipientId: '', silent: false, drop: null,
    sources: [source('t1', 'text'), source('m1', 'image')],
    share: async ids => { shareCalls.push([...ids]); return new Map([['chat1', new Map([['m1', [`gs://${bucket}/${photoPath}`]]])]]) },
    prepare: async (step, silent) => {
      await step.objects(['m1'], new AbortController().signal)
      return [{ kind: 'text', text: '글 t1', isSilent: silent }, { kind: 'media', media: sharedPhoto(silent) }] as PreparedForwardItem[]
    },
    still: () => true, submit: async entry => { submitted.push(entry) },
    ...over, submitted, shareCalls,
  }
}

test('the copies go after the text, each a millisecond later, as the shared wire with the queue fields', async () => {
  const run = input()
  await schedule(run)
  assert.deepEqual(run.shareCalls, [['m1']], 'one share for the batch, into this chat')
  assert.deepEqual(run.submitted.map(entry => entry.scheduledAt), [1_900_000_000_001, 1_900_000_000_002])
  const [text, photo] = run.submitted.map(entry => entry.fields)
  assert.equal(text!.type!.stringValue, 'text')
  assert.equal(text!.text!.stringValue, '글 t1')
  assert.equal(photo!.type!.stringValue, 'image')
  assert.equal(photo!.mediaUrl!.stringValue, `gs://${bucket}/${photoPath}`, 'the original\'s object, never a token address')
  assert.equal(photo!.imageCaption!.stringValue, '캡션')
  assert.equal(photo!.thumbData!.stringValue, 'AAAA')
  assert.equal(photo!.mediaWidthPx!.integerValue, '10')
  assert.equal(photo!.isForwarded!.booleanValue, true)
  assert.deepEqual(photo!.forwardSource!.mapValue, { fields: { kind: { stringValue: 'chat' }, roomId: { stringValue: 'src1' }, messageId: { stringValue: 'm1' } } })
  for (const [index, entry] of run.submitted.entries()) {
    assert.equal(entry.fields.messageId!.stringValue, entry.id)
    assert.equal(entry.fields.status!.stringValue, 'pending')
    assert.equal(entry.fields.isSilent!.booleanValue, false)
    assert.equal(entry.fields.senderId!.stringValue, 'me')
    assert.equal(entry.fields.chatId!.stringValue, 'chat1')
    assert.equal(entry.fields.id, undefined)
    assert.equal(entry.fields.replyToId, undefined, 'a reply goes with the text only')
    assert.match(entry.id, /^[0-9A-F]{8}-[0-9A-F]{4}-3[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/, 'a fixed id (review 18:0x F6)')
    assert.equal(entry.fields.scheduledAt!.timestampValue!.seconds, String(Math.floor(copyScheduledAt(1_900_000_000_000, index) / 1000)))
  }
  assert.deepEqual(run.submitted.map(entry => entry.media), [undefined, { kind: 'image' }])
  assert.ok(run.submitted.every(entry => entry.forwarded === true))
})

test('«무음 전송» makes every copy silent; online copies carry the recipient and no time', async () => {
  const silent = input({ silent: true })
  await schedule(silent)
  assert.ok(silent.submitted.every(entry => entry.fields.isSilent!.booleanValue === true))
  const online = input({ kind: 'online', scheduledAt: null, recipientId: 'peer1' })
  await schedule(online)
  assert.ok(online.submitted.every(entry => entry.fields.recipientId!.stringValue === 'peer1' && entry.fields.scheduledAt === undefined && entry.scheduledAt === null))
})

test('names hidden: no isForwarded · forwardSource; captions hidden: no caption either', async () => {
  const names = input({ drop: 'names' })
  await schedule(names)
  assert.ok(names.submitted.every(entry => entry.fields.isForwarded === undefined && entry.fields.forwardSource === undefined))
  assert.equal(names.submitted[1]!.fields.imageCaption!.stringValue, '캡션')
  const captions = input({ drop: 'namesAndCaptions' })
  await schedule(captions)
  assert.equal(captions.submitted[1]!.fields.imageCaption, undefined)
})

test('a medium not shared refuses the whole forward before anything is written or prepared', async () => {
  let prepared = 0
  const run = input({ share: async () => new Map([['chat1', new Map()]]), prepare: async () => { prepared++; return [] } })
  await assert.rejects(schedule(run), /지금 보내기로만/)
  assert.equal(prepared, 0, 'no download')
  assert.equal(run.submitted.length, 0)
  const other = input({ sources: [source('l1', 'location')] })
  await assert.rejects(schedule(other), /지금 보내기로만/)
  assert.equal(other.submitted.length, 0)
})

test('a sticker goes only as its reference; bytes would need an upload, so the whole is refused', async () => {
  const sticker = { kind: 'sticker', metadata: {}, caption: '', isSilent: false, blind: false, parts: [{ bytes: new Uint8Array([1]) }], sticker: { id: 'a'.repeat(64), kind: 'png' } } as unknown as PreparedForwardMedia
  const asReference = input({ sources: [source('s1', 'sticker')], prepare: async () => [{ kind: 'media', media: sticker }] })
  await schedule(asReference)
  assert.equal(asReference.submitted[0]!.fields.stickerId!.stringValue, 'a'.repeat(64))
  assert.equal(asReference.submitted[0]!.fields.mediaUrl!.stringValue, '')
  const bytes = { ...sticker, sticker: undefined }
  const run = input({ sources: [source('s1', 'sticker')], prepare: async () => [{ kind: 'media', media: bytes }] })
  await assert.rejects(schedule(run), /지금 보내기로만/)
  assert.equal(run.submitted.length, 0)
  assert.equal(bytes.parts[0]!.bytes[0], 0, 'the bytes read to check it are cleared')
})

// Review 17:4x «검토 정함 17:4x»: each queue document is its own write, the next only after the one before has ended — the
// server's online queue goes in createdAt order (REQUEST_TIME), and one batch would give them one time and a random order.
test('one write at a time, in order, each its own document', async () => {
  const run = input(), events: string[] = []
  run.submit = async entry => { events.push(`start ${entry.id}`); await new Promise(resolve => setTimeout(resolve, 5)); events.push(`end ${entry.id}`); run.submitted.push(entry) }
  await schedule(run)
  const [a, b] = run.submitted.map(entry => entry.id)
  assert.deepEqual(events, [`start ${a}`, `end ${a}`, `start ${b}`, `end ${b}`])
  const rpc = readFileSync('src/main/network/firestore-rpc.ts', 'utf8')
  assert.match(rpc, /createDeferredMessage\([^)]*\): Promise<void> \{\n\s*await this\.commitWrites\(\[\{ update: \{ name: `\$\{documents\}\/\$\{collection\}\/\$\{messageId\}`, fields \}, currentDocument: \{ exists: false \},\n\s*updateTransforms: \[\{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' \}\] \}\], signal\)/)
})

test('a write that fails stops there: the ones before stay queued, the rest are not written', async () => {
  const run = input()
  let calls = 0
  run.submit = async entry => { calls++; if (calls === 2) throw new Error('write'); run.submitted.push(entry) }
  await assert.rejects(schedule(run))
  assert.equal(run.submitted.length, 1)
})

test('the copy wire is the one the forward queue writes for a shared copy, or none when it would upload', () => {
  const request = { id: 'op', source: { chatId: 'src1', messageId: 'm1', version: '1:0' }, targets: [{ chatId: 'chat1', messageId: 'c1' }] }
  const wire = forwardCopyWire('me', request, sharedPhoto(true), request.targets[0]!)
  assert.equal(wire?.mediaUrl, `gs://${bucket}/${photoPath}`)
  assert.equal(wire?.isSilent, true)
  assert.equal(forwardCopyWire('me', request, { ...sharedPhoto(false), shared: undefined, parts: [] } as unknown as PreparedForwardMedia, request.targets[0]!), null)
  const table = readFileSync('src/main/storage/forward-media-table.ts', 'utf8')
  // #53 step 4-b: one chat's copy (forwardMediaCopy) uses it — a sticker reference and a shared copy, for the queue and a job alike.
  assert.equal((table.match(/forwardCopyWire\(uid, /g) ?? []).length, 1, 'the queue\'s sticker reference and shared copy use it')
  assert.match(readFileSync('src/main/storage/forward-job-table.ts', 'utf8'), /forwardMediaCopy\(uid, /)
})

test('queue values: strings, booleans, integers, doubles, arrays and maps; undefined left out', () => {
  const fields = forwardQueueFields({ id: 'X', a: 's', b: true, c: 3, d: 0.5, e: [1, 0.25], f: { g: 'h' }, u: undefined }, 'scheduled', 1500, '')
  assert.deepEqual(fields.a, { stringValue: 's' })
  assert.deepEqual(fields.b, { booleanValue: true })
  assert.deepEqual(fields.c, { integerValue: '3' })
  assert.deepEqual(fields.d, { doubleValue: 0.5 })
  assert.deepEqual(fields.e, { arrayValue: { values: [{ integerValue: '1' }, { doubleValue: 0.25 }] } })
  assert.deepEqual(fields.f, { mapValue: { fields: { g: { stringValue: 'h' } } } })
  assert.equal('u' in fields, false)
  assert.deepEqual(fields.scheduledAt, { timestampValue: { seconds: '1', nanos: 500000000 } })
})

test('the request: kind, time, silence; the session reads the draft again, shares, then clears it once all are queued', () => {
  assert.deepEqual(forwardScheduleRequest({ chatId: 'chat1', kind: 'scheduled', scheduledAt: 5, silent: true }), { chatId: 'chat1', kind: 'scheduled', scheduledAt: 5, silent: true })
  assert.deepEqual(forwardScheduleRequest({ chatId: 'chat1', kind: 'online', scheduledAt: null, silent: false }), { chatId: 'chat1', kind: 'online', scheduledAt: null, silent: false })
  assert.throws(() => forwardScheduleRequest({ chatId: 'chat1', kind: 'scheduled', silent: false }))
  assert.throws(() => forwardScheduleRequest({ chatId: 'chat1', kind: 'online', scheduledAt: null, silent: 'no' }))
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /async scheduleForwardDraft\(request: ForwardScheduleRequest\): Promise<ForwardScheduleResult> \{/)
  assert.match(session, /if \(!await this\.shareSwitch\(\)\) throw new Error\(tr\('이 전달은 지금 보내기로만 할 수 있습니다\.'\)\)/)
  assert.match(session, /const sources = await this\.readForwardDraft\(held, signal\)/)
  assert.match(session, /await writeForwardCopies\(entries, states, this\.copyWriter\(reader, dialog\.id, kind\), this\.forwardCopiesTried\)[\s\S]*?this\.forwardDrafts\.clear\(dialog\.id, held\.revision\)/)
  assert.match(session, /const target = this\.deferredTarget\(request\)/, 'the text\'s and the copies\' checks are one')
})

test('the composer: the rows show for a forward alone once the switch is on, and the copies follow the text', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /const later = Boolean\(dialog\) && \(text \|\| \(Boolean\(forwardRef\.current\) && forwardLater\)\)/)
  assert.match(compose, /const result = await trackWrite\(window\.morse\.scheduleForwardDraft\(accountUid, \{ chatId, kind, scheduledAt, silent, /)
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /handle\('schedule-forward-draft', \(uid, raw\) => \{/)
  assert.match(index, /handle\('forward-schedule-available', uid => accounts\.requireActive\(identifier\(uid\)\)\.forwardScheduleAvailable\(\)\)/)
})

test('the list names a queued copy by its kind and says it is forwarded', () => {
  const item = { id: 'x', kind: 'scheduled' as const, text: `gs://${bucket}/${photoPath}`, scheduledAt: 1, status: 'waiting' as const, retry: false }
  assert.equal(deferredTitle({ ...item, media: { kind: 'image' } }), '사진')
  assert.equal(deferredTitle({ ...item, media: { kind: 'video' } }), '동영상')
  assert.equal(deferredTitle({ ...item, media: { kind: 'file', name: '보고서.pdf' } }), '보고서.pdf')
  assert.equal(deferredTitle({ ...item, media: { kind: 'sticker' } }), '스티커')
  const list = readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8')
  assert.match(list, /item\.forwarded && <span className="deferred-forwarded">\{tr\('전달된 메시지'\)\}<\/span>/)
  const main = readFileSync('src/main/accounts/deferred-messages.ts', 'utf8')
  assert.match(main, /const media = deferredMedia\(f\)/)
  assert.equal((en as Record<string, string>)['이 전달은 지금 보내기로만 할 수 있습니다.'], 'This forward can only be sent now.')
  assert.ok((ru as Record<string, string>)['이 전달은 지금 보내기로만 할 수 있습니다.'])
})
