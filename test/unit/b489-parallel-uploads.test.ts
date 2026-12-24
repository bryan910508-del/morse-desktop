import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { maxUploadsAtOnce, nextIntent, sendableBesideUpload } from '../../src/main/messaging/outbox'
import type { StoredIntent } from '../../src/main/storage/delivery-protocol'

// #489 (the user 12-21 17:53: a 14-second video and two photos sent together are far too slow; review 12-22 23:2x «Desktop
// 은 짝인 tdesktop 꼴로»): tdesktop's Uploader puts several files up at once (storage/file_upload.cpp: one queue, up to
// kMaxSessionsCount 8 sessions with kMaxUploadPerSession 1 MiB each) and a message still joins its room's order only once
// its file is up. Desktop put one file up at a time for the whole account, so a video held every later file — of its
// room and of every other. Now up to three messages' files go up side by side; each message's own files and each file's
// pieces stay in order (Firebase's resumable upload takes one piece after another); what is sent keeps the order written.
const row = (sequence: number, chatId: string, state: StoredIntent['state'], reason = ''): StoredIntent =>
  ({ id: `m${sequence}`, chatId, sequence, state, reason, wire: { type: 'text' } } as unknown as StoredIntent)
const file = (sequence: number, chatId: string, state: StoredIntent['state'], reason = ''): StoredIntent =>
  ({ ...row(sequence, chatId, state, reason), wire: { type: 'image' }, parts: [{ index: 0 }] } as unknown as StoredIntent)
const pick = (rows: StoredIntent[], uploading: string[]) => nextIntent(rows, 1000, () => 0, item => sendableBesideUpload(item, new Set(uploading))).intent?.id ?? null

test('#489 a later file of the same room starts going up beside the video, up to three at once', () => {
  assert.equal(maxUploadsAtOnce, 3)
  const video = file(1, 'a', 'uploading'), album = file(2, 'a', 'uploading')
  assert.equal(pick([video, album], ['m1']), 'm2', 'the photos start while the video is going up')
  assert.equal(pick([video, album, file(3, 'b', 'uploading')], ['m1', 'm2']), 'm3', 'another room\'s file is the third')
  const four = [video, album, file(3, 'b', 'uploading'), row(4, 'c', 'queued'), file(5, 'c', 'uploading')]
  assert.equal(pick(four, ['m1', 'm2', 'm3']), 'm4', 'with three going up a text still goes')
  assert.equal(pick(four.filter(item => item.id !== 'm4'), ['m1', 'm2', 'm3']), null, 'a fourth file waits for one of the three')
})

test('#489 what is sent keeps the order written: a file up before the one ahead of it waits for it', () => {
  // The photos are up (queued to be sent); the video before them is still going up.
  assert.equal(pick([file(1, 'a', 'uploading'), file(2, 'a', 'queued')], ['m1']), null, 'the photos wait for the video')
  assert.equal(pick([file(1, 'a', 'queued'), file(2, 'a', 'queued')], []), 'm1', 'then the video goes first')
  // A video the connection cut off resumes first; the photos behind it still wait to be sent.
  assert.equal(pick([file(1, 'a', 'upload-failed', 'upload-network'), file(2, 'a', 'queued')], []), 'm1')
  assert.equal(pick([file(1, 'a', 'upload-failed', 'upload-network'), file(2, 'a', 'queued')], ['m1']), null)
  // A video refused for good stops holding them: the rest are sent, and it waits for «다시 전송».
  assert.equal(pick([file(1, 'a', 'upload-failed', 'too-large'), file(2, 'a', 'queued')], []), 'm2')
})

test('#489 the outbox keeps each upload apart: its own stop, its own progress, all of them finished on close', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  assert.match(outbox, /private readonly uploads = new Map<string, \{ abort: AbortController; chatId: string; task: Promise<void> \| null; progress\?: UploadProgress \}>\(\)/)
  assert.match(outbox, /progress: this\.uploads\.get\(row\.id\)\?\.progress/)
  assert.match(outbox, /const plan = cancelPlan\(\{ uploading: this\.uploads\.get\(id\)\?\.chatId === chatId, state: row\.state \}\)/)
  assert.match(outbox, /if \(plan\.abortUpload\) this\.uploads\.get\(id\)\?\.abort\.abort\(\)/)
  assert.match(outbox, /for \(const upload of this\.uploads\.values\(\)\) if \(!this\.eligible\(upload\.chatId\)\) upload\.abort\.abort\(\)/)
  assert.match(outbox, /await Promise\.all\(\[\.\.\.this\.uploads\.values\(\)\]\.map\(upload => upload\.task\?\.catch\(\(\) => \{\}\)\)\)/)
  assert.doesNotMatch(outbox, /private uploadTask|private uploadingId|private uploadAbort/)
})
