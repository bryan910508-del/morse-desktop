import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { OpenedFiles } from '../../src/main/media/opened-files'
import { VideosAhead, type AheadVideo } from '../../src/main/media/videos-ahead'
import { mediaResources, storageBucket, type MediaResource } from '../../src/main/media/media-document'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import type { FileState, MediaRequest } from '../../src/shared/media'

// Review 12-02 17:3x day security pass (reports/desktop/2026-12-02-day-security-pass.md) on #163 ba4672f1:
// P2 — the automatic limit weighed the size the sender wrote (fileSize) but the download itself stopped only at 200 MB, so
// a file claiming 1 KB could bring 199 MB in unasked; P3 — a failed automatic file came again every time its bubble was
// drawn (tdesktop leaves a failed document for the press), a failed video once per opening of the room; P3 — a video
// coming ahead went on through a lock or the room's closing; P3 — a video carried no size, so «up to 8 MB» never fired.
const MB = 1024 * 1024
const settle = async (): Promise<void> => { for (let step = 0; step < 100; step++) await new Promise(resolve => setImmediate(resolve)) }
const credentials = () => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'token', appCheckToken: 'check' }) } as unknown as ReadCredentials)
const request: MediaRequest = { requestId: 'r1', messageId: 'm1', version: '1:0', index: 0 }
const system = { open: async () => '', show: () => {}, confirm: async () => false }

test('G-1 an automatic file stops at the person\'s limit whatever size the sender wrote, and a failed one is left for the press', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'morse-auto-guard-'))
  const original = globalThis.fetch
  let fetches = 0
  globalThis.fetch = (async () => { fetches++; return new Response(new Uint8Array(2 * MB), { status: 200, headers: { 'content-length': String(2 * MB) } }) }) as typeof fetch
  try {
    const resource: MediaResource = { path: 'chat_media/chat1/f1.bin', summary: { index: 0, kind: 'file', name: 'f.bin', available: true, blind: false, size: 1024 } }
    const states: FileState[] = []
    const files = new OpenedFiles(credentials(), () => resource, dir, (_chat, _message, _index, state) => { states.push(state) }, system,
      () => true, () => MB) as unknown as { state(chatId: string, request: MediaRequest): Promise<FileState>; close(purge?: boolean): Promise<void> }
    await files.state('chat1', request)
    await settle()
    assert.ok(fetches > 0, 'it was asked for')
    assert.notEqual(states.at(-1)?.state, 'ready', 'a 2 MB object over a 1 MB limit does not come in, whatever fileSize said')
    const asked = fetches
    assert.equal((await files.state('chat1', request)).state, 'remote', 'drawn again: left for the press')
    await settle()
    assert.equal(fetches, asked, 'not asked again')
    await files.close()
  } finally { globalThis.fetch = original; await rm(dir, { recursive: true, force: true }) }
})

// The 2-18 merge (review 12-23 ②): one engine fetches videos ahead, 2-18's videos-ahead.ts, under this line's setting. The
// size is the server's own (its Content-Range), never the sender's word, and a video that keeps failing is left for the press.
test('G-2 a video ahead: the server\'s size is what the limit weighs, one that keeps failing is left, a lock stops the one coming', async () => {
  const asked: string[] = [], signals: AbortSignal[] = []
  let answer: 'fail' | 'large' | 'wait' = 'fail'
  const at = (path: string): AheadVideo => ({ path, range: async (_start, _end, signal) => {
    asked.push(path); signals.push(signal)
    if (answer === 'fail') throw new Error('refused')
    if (answer === 'wait') await new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted'))))
    return { status: 206, bytes: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(1012)]), total: 199 * MB, version: 'v1' }
  } })
  const ahead = new VideosAhead({}, { has: async () => false, read: async () => null, write: () => {}, delete: () => {} } as never)
  for (let shown = 0; shown < 6; shown++) { ahead.show('m1', () => at('m1.mp4'), () => 8 * MB); await settle(); ahead.hide('m1') }
  assert.equal(asked.length, 3, 'three tries while the account is open, then the press')
  answer = 'large'
  ahead.show('m2', () => at('m2.mp4'), () => 8 * MB); await settle()
  assert.equal(asked.filter(path => path === 'm2.mp4').length, 1, 'its first 1 KiB, which says 199 MB; nothing more')
  answer = 'wait'
  ahead.show('m3', () => at('m3.mp4'), () => 8 * MB); await settle()
  assert.equal(signals.at(-1)?.aborted, false)
  ahead.clear()
  assert.equal(signals.at(-1)?.aborted, true, 'a lock or the room closing stops it')
  ahead.close()
})

test('G-3 a single video carries the size its message wrote, as a file and a photo do', () => {
  const doc = { name: 'projects/p/databases/(default)/documents/chats/chat1/messages/m1', fields: {
    type: { stringValue: 'video' }, mediaUrl: { stringValue: `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent('chat_videos/chat1/m1.mp4')}?alt=media&token=t` }, fileSize: { integerValue: '3000000' } } } as unknown as FirestoreDocument
  assert.equal(mediaResources(doc, 'chat1', 'video', false)[0]!.summary.size, 3000000)
})

test('G-4 the wiring: the limit is the setting\'s, a lock and the room closing let go of the video', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /\? events\.notifications\.preferences\(\)\.autoDownload\.file\.limit : null/)
  assert.match(session, /this\.locked = locked\n/)
  assert.match(session, /if \(locked\) \{[^}]*this\.videosAhead\.clear\(\)/)
  assert.match(session, /if \(locked\) this\.files\.stopAutomatic\(\)/)
  assert.doesNotMatch(session, /VideoPreloads/, 'one engine, not two fetching the same video')
})
