import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeUpload } from '../../src/main/storage/upload-table'
import { attachmentLater } from '../../src/shared/deferred-send'
import type { MediaSendWire } from '../../src/shared/model'
import { storageBucket } from '../../src/main/media/media-document'
import { forwardQueueFields } from '../../src/main/accounts/scheduled-forward'

// Contract attach-schedule «검토 정함 00:5x» (1 단계): one picture, a video, a voice or files go into the server's queue
// once they are up — tdesktop's SendFilesBox takes the chat's send menu (sendMenuDetails, history_widget.cpp:6086-6104 →
// send_files_box.cpp:772-783 · :1060-1064) and a scheduled send goes the same way with options.scheduled (:806-827).
// The delivery worker uploads as for a send now, then writes the queue document under the message's id instead of the
// message. An album is 2 단계; a sticker, a secret chat and an inquiry room never.
const me = 'me', chat = 'chat1'
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const md5 = (bytes: Uint8Array) => createHash('md5').update(bytes).digest('base64')
function queue(): Database.Database {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE reply_drafts (chat_id TEXT PRIMARY KEY, selection_id TEXT NOT NULL, message_id TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT, queued TEXT);
    CREATE TABLE upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL, descriptor TEXT NOT NULL, source BLOB NOT NULL, url TEXT, PRIMARY KEY(intent_id,part_index));`)
  return db
}
function fileCommand(id: string, queued?: unknown, count = 1) {
  const bytes = new Uint8Array(Buffer.from(`file ${id}`))
  const wire = { id, chatId: chat, senderId: me, type: 'file', text: 'a.pdf', mediaUrl: '', isSilent: false, isEncrypted: false, protocolVersion: 3, fileName: 'a.pdf', fileSize: bytes.byteLength } as unknown as MediaSendWire
  const parts = Array.from({ length: count }, (_, index) => ({ upload: { id, chatId: chat, name: 'a.pdf', kind: 'file' as const, size: bytes.byteLength, contentType: 'application/octet-stream',
    path: `chat_files/${chat}/${id}${count > 1 ? `_${index}` : ''}.bin`, sha256: sha(bytes), md5: md5(bytes), session: null }, bytes }))
  // Self-review #3: the press's request names where it goes, as the command does.
  return { kind: 'enqueue-attachment' as const, request: { id, chatId: chat, senderId: me, caption: '', itemIds: parts.map((_, index) => `${id}-${index}`), reply: null, ...(queued !== undefined ? { queued } : {}) }, wire, parts,
    ...(queued !== undefined ? { queued } : {}) } as Parameters<typeof executeUpload>[2]
}
const queuedOf = (db: Database.Database, id: string) => (db.prepare('SELECT queued FROM intents WHERE id=?').get(id) as { queued: string | null }).queued

test('the device queue keeps where an attachment goes: the server\'s queue, its kind and time', () => {
  const db = queue()
  executeUpload(db, me, fileCommand('F1', { kind: 'scheduled', scheduledAt: 1_900_000_000_000, recipientId: '' }))
  assert.deepEqual(JSON.parse(queuedOf(db, 'F1')!), { kind: 'scheduled', scheduledAt: 1_900_000_000_000, recipientId: '' })
  executeUpload(db, me, fileCommand('F2', { kind: 'online', scheduledAt: null, recipientId: 'peer1' }))
  assert.equal(JSON.parse(queuedOf(db, 'F2')!).recipientId, 'peer1')
  executeUpload(db, me, fileCommand('F3'))
  assert.equal(queuedOf(db, 'F3'), null, 'a send now stays as it was')
})

test('1 단계 only: no album, a «when online» needs its person, a scheduled one its time', () => {
  const db = queue()
  assert.throws(() => executeUpload(db, me, fileCommand('A1', { kind: 'scheduled', scheduledAt: 1, recipientId: '' }, 2)), /Invalid/)
  assert.throws(() => executeUpload(db, me, fileCommand('O1', { kind: 'online', scheduledAt: null, recipientId: '' })), /queued/)
  assert.throws(() => executeUpload(db, me, fileCommand('S1', { kind: 'scheduled', scheduledAt: null, recipientId: '' })), /queued/)
  assert.throws(() => executeUpload(db, me, fileCommand('X1', { kind: 'scheduled', scheduledAt: 1, recipientId: '', extra: 1 })), /queued/)
})

test('the request: absent is now; present is a kind and a time, nothing else', () => {
  assert.equal(attachmentLater(undefined), undefined)
  assert.deepEqual(attachmentLater({ kind: 'scheduled', scheduledAt: 1_900_000_000_000 }), { kind: 'scheduled', scheduledAt: 1_900_000_000_000 })
  assert.deepEqual(attachmentLater({ kind: 'online', scheduledAt: null }), { kind: 'online', scheduledAt: null })
  assert.throws(() => attachmentLater({ kind: 'scheduled', scheduledAt: 1, silent: true }))
  assert.throws(() => attachmentLater({ kind: 'later' }))
})

test('the outbox: a queued attachment is not a chat message, and once up it is written into the queue, not sent', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(outbox, /this\.queuedRows = rows\.filter\(row => row\.queued\)\n\s*rows = rows\.filter\(row => !row\.queued\)/)
  const drain = outbox.slice(outbox.indexOf('private async drain('), outbox.indexOf('private startUpload('))
  assert.ok(drain.indexOf('if (intent.queued) {') > 0 && drain.indexOf('if (intent.queued) {') < drain.indexOf('this.auth.sender.send(sentWire(intent.wire), signal)'))
  assert.match(drain, /if \(failure\?\.code === 9 \|\| failure\?\.code === 6\) return 'queued' as const/, 'a second create refused: the first landed')
  assert.match(drain, /outcome === 'queued'\) \{ this\.retryAt\.delete\(intent\.id\); await this\.store\(\{ kind: 'finish', id: intent\.id, discarded: true \}\) \}/)
})

test('the account: the open chat, its time (D2), the one peer, never a blocked 1:1 (Y1); written under the message id', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const check = session.slice(session.indexOf('private queuedSend('), session.indexOf('private async writeQueuedAttachment('))
  assert.match(check, /this\.deferredTarget\(\{ chatId, kind: later\.kind, scheduledAt: later\.scheduledAt \}\)/)
  assert.match(check, /blockedPeerOf\(target\.dialog, this\.profile\.uid, this\.contacts\.snapshot\.blocked \?\? null\)/)
  const write = session.slice(session.indexOf('private async writeQueuedAttachment('), session.indexOf('private readonly queuedCancelled'))
  // Review 11:3x Q6: a time passed during the upload is written as it was (attach-schedule-pending-late.test.ts).
  assert.doesNotMatch(write, /queueRefusal: 'SCHEDULE_PASSED'/)
  // Review 10:1x: written through the same check a queued text's retry uses (deferredCheck → createDeferredMessage).
  // Review 11:3x Q3: less a pending direct's first-message fields (its room is made by then).
  assert.match(write, /const fields = forwardQueueFields\(wire, queued\.kind, queued\.scheduledAt, queued\.recipientId\)/)
  assert.match(write, /await check\.create\(\)/)
  assert.match(session, /this\.delivery\.queuedAttachments\(chatId\)\.some\(row => row\.id === messageId && row\.queued\?\.kind === kind\)\) \{\n\s*this\.queuedCancelled\.add\(messageId\)\n\s*await this\.delivery\.discard\(chatId, messageId\)/)
})

test('the screen: the files box and the voice take the field\'s menu; one message each in 1 단계', () => {
  const box = readFileSync('src/renderer/src/boxes/send-files-box.tsx', 'utf8')
  // 2 단계 (review 10:2x): any selection is schedulable now (the album test below).
  assert.match(box, /attachmentSendRows\(sender\.chat\.accountUid, sender\.chat\.chatId, true,/)
  // Review 11:0x: plus the reopened box's offset (the test at the end).
  assert.match(box, /later: \{ kind: later\.kind, scheduledAt: later\.scheduledAt === null \? null : later\.scheduledAt \+ offset \+ at \}/)
  const rows = readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8')
  // Review 11:3x Q3: or a new 1:1 not made yet.
  assert.match(rows, /const later = serverDoes\.queuedAttachments && schedulable && \(dialog \? dialog\.kind !== 'secret' : Boolean\(desktop\.value\?\.pendingDirects\.some\(item => item\.chatId === chatId\)\)\)/)
  assert.match(rows, /later && !saved && onlineAllowed\(accountUid, chatId\) && \{ label: tr\('온라인시 보내기'\)/)
  assert.match(rows, /const label = saved \? tr\('리마인더 설정'\) : tr\('예약 전송'\)/)
  const voice = readFileSync('src/renderer/src/history/voice-record.tsx', 'utf8')
  assert.equal((voice.match(/window\.morse\.sendVoiceCapture\(accountUid, request, laterAttempt\.current\)/g) ?? []).length, 2)
})

// Self-review (11-21 01:1x, independent, read-only) CONFIRMED #1–#5 · #7 · #8.
test('#1: a queued attachment is never a chat bubble — the history frame leaves it out, not only the publish', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  const frame = outbox.slice(outbox.indexOf('  private frame(chatId: string, rows: StoredIntent[]'), outbox.indexOf('  private frame(chatId: string, rows: StoredIntent[]') + 400)
  assert.match(frame, /rows = rows\.filter\(row => !row\.queued\)/)
})

test('#2: a box opened again after a refusal goes on as it was chosen — scheduled stays scheduled', () => {
  const box = readFileSync('src/renderer/src/boxes/send-files-box.tsx', 'utf8')
  assert.match(box, /export interface SendFilesRetry \{[^}]*later\?: DeferredWhen/)
  assert.match(box, /function send\(silent = retry\?\.silent === true, later = retry\?\.later\): void \{/)
  assert.match(box, /\.\.\.\(later \? \{ later, offset: offset \+ at \} : \{\}\),\n?\s*error: errorText/)
})

test('#3: the press\'s receipt names where it goes — the same id pressed now and scheduled is a conflict, not one request', () => {
  const db = queue()
  executeUpload(db, me, fileCommand('R1', { kind: 'scheduled', scheduledAt: 1_900_000_000_000, recipientId: '' }))
  const known = (queued?: unknown) => executeUpload(db, me, { kind: 'attachment-known', request: (fileCommand('R1', queued) as { request: object }).request } as Parameters<typeof executeUpload>[2])
  assert.equal(known({ kind: 'scheduled', scheduledAt: 1_900_000_000_000, recipientId: '' }), true)
  assert.throws(() => known(), /conflict/)
  assert.throws(() => known({ kind: 'scheduled', scheduledAt: 1_900_000_000_001, recipientId: '' }), /conflict/)
})

test('#4 · #5: a failed queued row tries again into the queue; an unanswered or tokenless write is «later», not refused', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(session, /row\.state === 'failed' \? this\.delivery\.retryQueued\(chatId, messageId\) : this\.delivery\.retry\(chatId, messageId\)/)
  assert.match(outbox, /async retryQueued\(chatId: string, id: string\): Promise<void> \{/)
  // Review 10:1x (#9): still never «refused»; it now waits for the person's «다시 시도» instead of going round by itself.
  assert.match(outbox, /if \(failure\?\.uncertain === true \|\| typeof failure\?\.code !== 'number' \|\| failure\.code === 0\) return 'QUEUE_UNKNOWN'/)
})

test('#7 · #8: cancel takes away what lands after it and what the server holds; the screen hears only a changed queue', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(session, /this\.queuedCancelled\.add\(messageId\)/)
  // Night queue 11-26: the taken-away write returns before the late note (attach-schedule-late-clear.test.ts).
  assert.match(session, /if \(this\.queuedCancelled\.delete\(intent\.id\)\) \{ await reader\.deleteDeferredMessage\(/)
  assert.match(session, /if \(!this\.deferred\.queued\(chatId, kind, messageId\)\) return 'done'/)
  assert.match(outbox, /if \(signature !== this\.queuedSignature\) \{ this\.queuedSignature = signature; this\.queuedChanged\?\.\(\) \}/)
})

// Review 11-21 10:1x (#6 · #9): as a queued text's «다시 시도» (DeferredMessages.retry with deferredCheck): the queue and
// the server's outcome are read before anything is written again, a create refused because it exists (9, 6) is «in», and
// a lost answer or an unexpected error is not tried again by itself — it waits for the person (the text's 'unknown'),
// whose «다시 시도» reads first. No connection is the only wait.
test('#6 · #9: read before writing again, «exists» is in, an unknown result goes to the person, not round and round', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  const write = session.slice(session.indexOf('private async writeQueuedAttachment('), session.indexOf('private readonly queuedCancelled'))
  assert.match(write, /const check = this\.deferredCheck\(reader, queued\.kind, intent\.id, fields\)/)
  assert.ok(write.indexOf('if (await check.queued()) return') < write.indexOf('await check.create()'))
  assert.match(write, /if \(outcome === 'sent'\) return/)
  assert.match(write, /if \(outcome === 'rejected'\) throw Object\.assign\(new Error\('queue refused'\), \{ queueRefusal: 'QUEUE_REFUSED' \}\)/)
  const drain = outbox.slice(outbox.indexOf('private async drain('), outbox.indexOf('private startUpload('))
  assert.match(drain, /if \(error instanceof NotEmitted\) return 'wait' as const/)
  assert.match(drain, /if \(failure\?\.code === 9 \|\| failure\?\.code === 6\) return 'queued' as const/)
  assert.match(drain, /if \(failure\?\.uncertain === true \|\| typeof failure\?\.code !== 'number' \|\| failure\.code === 0\) return 'QUEUE_UNKNOWN'/)
  assert.doesNotMatch(drain, /this\.backoff\(intent\.id\); await this\.store\(\{ kind: 'release-unemitted', id: intent\.id \}\)/, 'no round of retries by itself')
})

// Review 11-21 10:2x (2 단계): an album (2–10 photos, one message with mediaKeys) and a mixed selection (photos and
// videos: sendGroups, one queue document per group, the same time + its order in ms) — tdesktop's SendFilesBox divides
// into groups (DivideByGroups, attach_prepare.cpp:563-590) and sends each with the album's options, the schedule date with
// it (apiwrap.cpp:4358 → SendMultiMedia :5639-5663). The list names an album «사진 N장».
test('2 단계: an album goes into the queue as one message; a video, a voice or a file stays one', () => {
  const db = queue()
  const album = (id: string, count: number) => {
    const command = fileCommand(id, { kind: 'scheduled', scheduledAt: 1_900_000_000_000, recipientId: '' }, count) as { wire: MediaSendWire; parts: { upload: { kind: string; contentType: string; path: string; name: string } }[] }
    command.wire = { ...command.wire, type: 'image', text: '' } as MediaSendWire
    for (const [index, part] of command.parts.entries()) Object.assign(part.upload, { kind: 'image', contentType: 'image/png', name: `p${index}.png`, path: `chat_media/${chat}/${id}_${index}.png` })
    return command as Parameters<typeof executeUpload>[2]
  }
  assert.doesNotThrow(() => executeUpload(db, me, album('AL', 3)), 'three photos, one queued message')
  assert.ok(queuedOf(db, 'AL'))
  assert.throws(() => executeUpload(db, me, fileCommand('F2', { kind: 'scheduled', scheduledAt: 1, recipientId: '' }, 2)), /Invalid/, 'files are one each')
})

test('2 단계: the box schedules any selection; the list counts an album', () => {
  const box = readFileSync('src/renderer/src/boxes/send-files-box.tsx', 'utf8')
  assert.match(box, /attachmentSendRows\(sender\.chat\.accountUid, sender\.chat\.chatId, true,/)
  assert.doesNotMatch(box, /const schedulable =/)
  const rows = readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8')
  assert.match(rows, /item\.media\.count && item\.media\.count > 1 \? tr\('사진 \{0\}장', \[item\.media\.count\]\)/)
  const list = readFileSync('src/main/accounts/deferred-messages.ts', 'utf8')
  assert.match(list, /const count = type === 'image' \? \(f\.mediaKeys\?\.arrayValue as \{ values\?: unknown\[\] \} \| undefined\)\?\.values\?\.length \?\? 0 : 0/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /\.\.\.\(wire\.type === 'image' && \(row\.parts\?\.length \?\? 0\) > 1 \? \{ count: row\.parts!\.length \} : \{\}\)/)
})

// Step-2 self-review #3 (CONFIRMED): a scheduled forward's album copy is «사진 N장» while it is on its way too, as the list
// names it once the server's queue holds it (deferredMedia).
test('#3 (2 단계 self-review): a forwarded album copy on its way is counted like the queued one', () => {
  const forward = readFileSync('src/main/accounts/scheduled-forward.ts', 'utf8')
  assert.match(forward, /const albumCount = wire\.type === 'image' && 'mediaKeys' in wire && Array\.isArray\(wire\.mediaKeys\) \? wire\.mediaKeys\.length : 0/)
  assert.match(forward, /\{ kind: wire\.type, \.\.\.\(albumCount > 1 \? \{ count: Math\.min\(albumCount, 10\) \} : \{\}\) \}/)
})

// Review 11-21 11:0x ① (step-2 self-review #1): a box opened again after a refusal goes on where the groups were — its
// first group keeps its place (+ms) after those already queued, so no two share a time; files of step 1 the same way.
test('a reopened box keeps the groups\' order in ms after the ones already queued', () => {
  const box = readFileSync('src/renderer/src/boxes/send-files-box.tsx', 'utf8')
  assert.match(box, /export interface SendFilesRetry \{[^}]*offset\?: number/)
  assert.match(box, /const offset = retry\?\.offset \?\? 0/)
  assert.match(box, /later: \{ kind: later\.kind, scheduledAt: later\.scheduledAt === null \? null : later\.scheduledAt \+ offset \+ at \}/)
  assert.match(box, /\.\.\.\(later \? \{ later, offset: offset \+ at \} : \{\}\),/)
})

// A group whose answer was lost but which went in, pressed again from the reopened box with its own time: the same press,
// not a conflict — and once up, the queue's write reads «in» before it writes (deferredCheck, #6).
test('a group pressed again with its own time is the same press, and its write reads the queue first', () => {
  const db = queue(), at = { kind: 'scheduled', scheduledAt: 1_900_000_000_001, recipientId: '' }
  executeUpload(db, me, fileCommand('G1', at))
  assert.equal(executeUpload(db, me, { kind: 'attachment-known', request: (fileCommand('G1', at) as { request: object }).request } as Parameters<typeof executeUpload>[2]), true)
  assert.doesNotThrow(() => executeUpload(db, me, fileCommand('G1', at)), 'handing the same press over again is the same message')
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const write = session.slice(session.indexOf('private async writeQueuedAttachment('), session.indexOf('private readonly queuedCancelled'))
  assert.ok(write.indexOf('if (await check.queued()) return') < write.indexOf('await check.create()'))
})

// Review 11-21 11:0x ② (test gap): an album up (upload-ready) becomes the queue document's arrays.
test('an album up writes mediaKeys, the photos\' sizes and thumbDatas as arrays into the queue document', () => {
  const db = queue(), id = 'AQ', png = (seed: number) => new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(32, seed)]))
  const bytes = [png(1), png(2), png(3)]
  const wire = { id, chatId: chat, senderId: me, type: 'image', text: '', mediaUrl: '', isSilent: false, isEncrypted: false, protocolVersion: 3,
    imageWidthsPx: [10, 20, 30], imageHeightsPx: [11, 21, 31], thumbData: 't0', thumbDatas: ['t0', 't1', 't2'] } as unknown as MediaSendWire
  const parts = bytes.map((b, index) => ({ upload: { id, chatId: chat, name: `p${index}.png`, kind: 'image' as const, size: b.byteLength, contentType: 'image/png',
    path: `chat_media/${chat}/${id}_${index}.png`, sha256: sha(b), md5: md5(b), session: null }, bytes: b }))
  const queued = { kind: 'scheduled' as const, scheduledAt: 1_900_000_000_000, recipientId: '' }
  executeUpload(db, me, { kind: 'enqueue-attachment', request: { id, chatId: chat, senderId: me, caption: '', itemIds: ['a', 'b', 'c'], reply: null, queued }, wire, parts, queued } as Parameters<typeof executeUpload>[2])
  for (const [index, part] of parts.entries()) executeUpload(db, me, { kind: 'upload-complete', id, index,
    url: `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(part.upload.path)}?alt=media&token=k${index}` })
  executeUpload(db, me, { kind: 'upload-ready', id })
  const up = JSON.parse((db.prepare('SELECT wire FROM intents WHERE id=?').get(id) as { wire: string }).wire) as Record<string, unknown>
  const fields = forwardQueueFields(up, queued.kind, queued.scheduledAt, queued.recipientId) as Record<string, { arrayValue?: { values: Record<string, unknown>[] }; stringValue?: string }>
  assert.equal(fields.messageId!.stringValue, id)
  assert.deepEqual(fields.mediaKeys!.arrayValue!.values.map(value => value.stringValue), parts.map((part, index) => `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(part.upload.path)}?alt=media&token=k${index}`))
  assert.deepEqual(fields.imageWidthsPx!.arrayValue!.values.map(value => Number(value.integerValue)), [10, 20, 30])
  assert.deepEqual(fields.imageHeightsPx!.arrayValue!.values.map(value => Number(value.integerValue)), [11, 21, 31])
  assert.deepEqual(fields.thumbDatas!.arrayValue!.values.map(value => value.stringValue), ['t0', 't1', 't2'])
})
