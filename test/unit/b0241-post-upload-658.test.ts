import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import './b384-dom-stub'
import { ChannelPostCreation } from '../../src/main/accounts/channel-post-creation'
import { storageBucket } from '../../src/main/media/media-document'
import { ChannelPostCreationFailure } from '../../src/main/network/channel-post-creation-write'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { executePostCreation, executePostPhotos, type PostCreationCommand } from '../../src/main/storage/channel-post-creation-table'
import { executePostDraft } from '../../src/main/storage/channel-post-drafts'
import type { PostDraftRecord } from '../../src/shared/channel-post-drafts'
import { publishPost } from '../../src/renderer/src/app/channel-publish'
import { desktop } from '../../src/renderer/src/app/store'
import { ui } from '../../src/renderer/src/app/ui'

// #658 (review 12-24): a video post goes up for minutes. Nothing said how far it was, nothing could stop it, and the next post waited ten
// seconds for it only to be told something else. The real upload here, over a line that answers when the test lets it.
const uid = 'owner1', channelId = 'ch1', stamp = { seconds: '1790121600', nanos: 0 }, chunk = 256 * 1024
const channel = { name: `${documents}/channels/${channelId}`, updateTime: stamp, createTime: stamp, fields: { name: { stringValue: '채널' }, ownerId: { stringValue: uid }, isPublic: { booleanValue: true } } } as unknown as FirestoreDocument
function jpeg(size: number): Uint8Array {
  const bytes = new Uint8Array(size)
  bytes.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0, 10, 0, 10, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00])
  bytes.set([0xff, 0xd9], size - 2); return bytes
}
const settle = async (until: () => boolean): Promise<void> => { for (let turn = 0; turn < 400 && !until(); turn++) await new Promise(resolve => setTimeout(resolve, 2)) }

function posting(pieces: number) {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE channel_post_creations (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE channel_post_photos (photo_id TEXT PRIMARY KEY, post_id TEXT NOT NULL, position INTEGER NOT NULL, source BLOB NOT NULL, session TEXT, uploaded INTEGER NOT NULL DEFAULT 0, UNIQUE(post_id, position));
    CREATE TABLE channel_post_drafts (channel_id TEXT PRIMARY KEY, text TEXT NOT NULL, visibility TEXT NOT NULL, revision TEXT NOT NULL UNIQUE);`)
  const store = async <T>(command: PostCreationCommand, validate: () => void): Promise<T> => { validate(); return (command.kind === 'post-photo-read' || command.kind === 'post-photo-state' ? executePostPhotos(db, command) : executePostCreation(db, command, uid)) as T }
  const written: string[] = [], seen: number[] = [], line = { open: pieces, sent: 0, lost: false, hold: null as Promise<void> | null }, views: { state: string | undefined; progress: unknown }[] = [], grants: number[] = []
  let stored: Record<string, unknown> = {}
  const reader = { getDocument: async () => null, createChannelPost: async (_uid: string, request: { id: string }) => { written.push(request.id); await line.hold; if (line.lost) throw new ChannelPostCreationFailure('unknown') }, close: () => {} }
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) }
  const creation: ChannelPostCreation = new ChannelPostCreation(uid, auth, () => {}, () => ({ channel, admin: undefined }), () => 'scope', store, () => { views.push({ state: creation?.snapshot.pending?.state, progress: (creation?.snapshot as { progress?: unknown } | undefined)?.progress ?? null }); const now = (creation?.snapshot as { progress?: { loaded: number; total: number } | null }).progress; if (now) seen.push(now.loaded) }, () => reader as never)
  const original = globalThis.fetch
  const removed: string[] = []
  globalThis.fetch = (async (input: unknown, init: RequestInit = {}) => {
    if (init.method === 'DELETE') { removed.push(decodeURIComponent(String(input).split('/o/')[1]!)); return new Response(null, { status: 204 }) }
    const url = String(input), command = new Headers(init.headers).get('X-Goog-Upload-Command')
    if (!command) { grants.push(Date.now()); return new Response(JSON.stringify({ result: { success: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } }) }
    if (command === 'start') {
      stored = JSON.parse(String(init.body)) as Record<string, unknown>
      return new Response('', { status: 200, headers: { 'X-Goog-Upload-Status': 'active', 'X-Goog-Upload-URL': `${url}&upload_id=u1` } })
    }
    while (line.sent >= line.open) await new Promise<void>((resolve, reject) => { init.signal!.throwIfAborted(); const timer = setTimeout(resolve, 2); init.signal!.addEventListener('abort', () => { clearTimeout(timer); reject(init.signal!.reason) }, { once: true }) })
    line.sent++
    return command === 'upload' ? new Response('', { status: 200, headers: { 'X-Goog-Upload-Status': 'active' } })
      : new Response(JSON.stringify({ ...stored, bucket: storageBucket, size: 4 * chunk, md5Hash: createHash('md5').update(jpeg(4 * chunk)).digest('base64') }), { status: 200, headers: { 'X-Goog-Upload-Status': 'final' } })
  }) as typeof fetch
  const draft = (text?: string): PostDraftRecord => (text === undefined ? executePostDraft(db, { kind: 'post-draft-read', target: { channelId } })
    : executePostDraft(db, { kind: 'post-draft-write', request: { channelId, text, visibility: 'public', expected: draft().revision, revision: randomUUID() } })) as PostDraftRecord
  const begin = async (text: string): Promise<{ id: string; sent: Promise<void> }> => {
    const id = randomUUID(), saved = draft(text)
    await creation.refresh(); await creation.prepare({ channelId, text, visibility: 'public', id, draftRevision: saved.revision! }, [{ kind: 'image', bytes: jpeg(4 * chunk) }] as never)
    return { id, sent: creation.action({ id, state: 'prepared', action: 'send' }) }
  }
  // The app opened again on the same store, with no line yet.
  const again = (): ChannelPostCreation => new ChannelPostCreation(uid, auth, network => { if (network) throw new Error('offline') }, () => ({ channel, admin: undefined }), () => 'scope', store, () => {}, () => reader as never)
  return { creation, views, begin, again, store, draft, written, seen, line, grants, removed, end: async () => { await creation.close(); globalThis.fetch = original } }
}

test('#658 how far the upload is, by its bytes', async () => {
  const post = posting(2)
  try {
    const { sent } = await post.begin('영상'); await settle(() => post.line.sent === 2 && post.seen.at(-1) === 3 * chunk)
    assert.deepEqual((post.creation.snapshot as { progress?: unknown }).progress, { loaded: 3 * chunk, total: 4 * chunk }); assert.deepEqual(post.seen.filter((value, index, all) => value !== all[index - 1]), [0, chunk, 3 * chunk], 'a quick piece makes the next twice as long (#664)')
    post.creation.pause(); await sent; assert.equal((post.creation.snapshot as { progress?: unknown }).progress, null, 'nothing goes now')
  } finally { await post.end() }
})

test('#658 «전송 취소» stops the upload; nothing is posted, its words are the draft again, and the next one can go', async () => {
  const post = posting(1)
  try {
    const { id, sent } = await post.begin('영상'); await settle(() => post.line.sent === 1)
    await post.creation.action({ id, state: 'prepared', action: 'dismiss' }); await sent
    assert.equal(post.creation.snapshot.pending, null); assert.deepEqual(post.written, []); assert.equal(post.draft().text, '영상')
    post.line.open = 99; await new Promise(resolve => setTimeout(resolve, 20)); assert.equal(post.line.sent, 1, 'it does not go on by itself')
    const next = randomUUID(); await post.creation.prepare({ channelId, text: '영상', visibility: 'public', id: next, draftRevision: post.draft().revision! })
    await post.creation.action({ id: next, state: 'prepared', action: 'send' }); assert.deepEqual(post.written, [next])
  } finally { await post.end() }
})

test('#658 what went up for a post that was stopped is taken back; one that was asked for keeps its files', async () => {
  const post = posting(1)
  try {
    const { id, sent } = await post.begin('영상'); await settle(() => post.line.sent === 1)
    const photo = post.creation.snapshot.pending!.photos[0]!.id
    await post.creation.action({ id, state: 'prepared', action: 'dismiss' }); await sent; await settle(() => post.removed.length > 2)
    assert.deepEqual(post.removed, ['', '@m', '@x'].map(copy => `channel_posts/${channelId}/${photo}${copy}.jpg`), 'the photo, then the smaller copies the server made of it')
    post.line.open = 99; const next = await post.begin('둘째'); await next.sent; await new Promise(resolve => setTimeout(resolve, 20))
    assert.deepEqual([post.written, post.removed.length], [[next.id], 3])
  } finally { await post.end() }
})

// Review 12-24: whether a post was asked for was known only while the app ran. Its answer lost, looked for and not there yet, the app opened
// again: stopping it then took the files of a post whose write could still land.
test('#658 a post read from the device keeps its files when it is stopped: it may have been asked for in an earlier run', async () => {
  const post = posting(99); post.line.lost = true
  try {
    const { id, sent } = await post.begin('영상'); await sent
    assert.deepEqual(post.written, [id]); assert.equal(post.creation.snapshot.pending?.state, 'submitted')
    await post.creation.close()
    // Looked for and not there yet: the post waits as prepared (carry), and the app closes before it goes again.
    await post.store({ kind: 'post-creation-state', id, expected: 'submitted', state: 'prepared' }, () => {})
    const again = post.again(); await again.refresh(); assert.equal(again.snapshot.pending?.state, 'prepared')
    await again.action({ id, state: 'prepared', action: 'dismiss' }); await new Promise(resolve => setTimeout(resolve, 30))
    assert.equal(again.snapshot.pending, null); assert.deepEqual(post.removed, []); await again.close()
  } finally { await post.end() }
})
test('#658 nothing brings «never asked for» back once a post is asked for', () => {
  const source = readFileSync('src/main/accounts/channel-post-creation.ts', 'utf8')
  assert.equal(source.match(/this\.unasked = /g)?.length, 2); assert.equal(source.match(/this\.sweep\(/g)?.length, 1)
  assert.ok(source.indexOf("this.unasked = ''\n    this.value.pending = await this.store<PendingPostCreation>({ kind: 'post-creation-state', id: pending.id, expected: 'prepared', state: 'submitted' }") > 0, 'before the ask')
  assert.match(source, /pending\.state === 'prepared' && this\.unasked === pending\.id\) void this\.sweep\(pending\)/)
})

test('#658 another post pressed meanwhile is told so at once, with the way to stop the first', async () => {
  let revision = 0
  const show = (progress: unknown): void => desktop.replace({ revision: ++revision, activeAccountUid: uid, dialogs: [], contacts: { items: [] }, preferences: {}, channelOperations: [],
    postCreation: { observation: null, canCheck: false, status: 'ready', busy: true, canSend: false, message: '', pending: { id: 'p1', channelId, state: 'prepared' }, progress } } as never)
  show({ loaded: 1, total: 4 }); const began = Date.now()
  await assert.rejects(publishPost(uid, { channelId, text: '둘째', visibility: 'public', draftRevision: 'r' }), { name: 'SilentError' })
  assert.ok(Date.now() - began < 1000); const toast = ui().toasts.at(-1)
  assert.match(toast?.text ?? '', /이전 글을 아직 보내고 있어요/); assert.equal(toast?.action?.label, '전송 취소')
})

test('#658 the box and the channel show it', () => {
  const box = readFileSync('src/renderer/src/channels/channel-post-box.tsx', 'utf8'), section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(box, /onClick=\{\(\) => \{ void cancelPost\(accountUid, false\) \}\}>\{tr\('전송 취소'\)\}/); assert.match(box, /\{going === null \? tr\('게시'\) : `\$\{going\}%`\}/)
  assert.match(section, /<PostOnItsWay accountUid=\{accountUid\} channelId=\{channelId\} onStopped=/); assert.match(section, /value\?\.pending\?\.channelId !== channelId \? null/)
})

// #664 (review 12-24): the server's leave to upload lasts 15 minutes and was asked for once, before the first of ten videos.
test('#664 an upload that takes long asks for its leave again before it ends', async () => {
  const post = posting(1), now = Date.now
  try {
    const { sent } = await post.begin('영상'); await settle(() => post.line.sent === 1 && post.seen.at(-1) === chunk); assert.equal(post.grants.length, 1)
    Date.now = () => now() + 11 * 60_000; post.line.open = 99; await sent
    assert.equal(post.grants.length, 2); assert.equal(post.written.length, 1)
  } finally { Date.now = now; await post.end() }
})

test('#658 once its files are up the window is told at once, and a stop pressed a moment late says what is going on', async () => {
  const post = posting(99), told: string[] = []
  try {
    let release: () => void = () => {}; post.line.hold = new Promise<void>(resolve => { release = resolve })
    const { id, sent } = await post.begin('영상'); await settle(() => post.written.length > 0)
    told.push(`${post.views.at(-1)?.state} ${post.views.at(-1)?.progress}`)
    assert.deepEqual(told, ['submitted null'], 'said without anything else happening')
    assert.throws(() => post.creation.action({ id, state: 'prepared', action: 'dismiss' }), /이전 글의 게시 결과를 확인하고 있어요/)
    release(); await sent; assert.deepEqual([post.written, post.removed], [[id], []])
  } finally { await post.end() }
})
