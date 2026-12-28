import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import './b384-dom-stub'
import { ChannelPostCreation } from '../../src/main/accounts/channel-post-creation'
import { ChannelPostCreationFailure } from '../../src/main/network/channel-post-creation-write'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { executePostCreation, executePostPhotos, type PostCreationCommand } from '../../src/main/storage/channel-post-creation-table'
import { executePostDraft } from '../../src/main/storage/channel-post-drafts'
import { cancelPost, publishPost, takeReturnedMedia } from '../../src/renderer/src/app/channel-publish'
import { desktop } from '../../src/renderer/src/app/store'
import type { PostDraftRecord } from '../../src/shared/channel-post-drafts'
import type { PostCreationAction } from '../../src/shared/channel-post-creation'

// #1085 (review 12-27 12:01): a channel post pressed without a line was refused; it is kept, says that it is on its way, can be stopped with its
// words and pictures as they were, and goes once when the line is back.
const uid = 'owner1', channelId = 'ch1', stamp = { seconds: '1790121600', nanos: 0 }
const channelOf = (owner: string): FirestoreDocument => ({ name: `${documents}/channels/${channelId}`, updateTime: stamp, createTime: stamp, fields: { name: { stringValue: '채널' }, ownerId: { stringValue: owner }, isPublic: { booleanValue: true } } }) as unknown as FirestoreDocument
const photo = (): Uint8Array => { const bytes = new Uint8Array(2000); bytes.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0, 10, 0, 10, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]); bytes.set([0xff, 0xd9], 1998); return bytes }
const until = async (check: () => boolean): Promise<void> => { const end = Date.now() + 5000; while (!check() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 2)); assert.ok(check()) }

function device() {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE channel_post_creations (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE channel_post_photos (photo_id TEXT PRIMARY KEY, post_id TEXT NOT NULL, position INTEGER NOT NULL, source BLOB NOT NULL, session TEXT, uploaded INTEGER NOT NULL DEFAULT 0, UNIQUE(post_id, position));
    CREATE TABLE channel_post_drafts (channel_id TEXT PRIMARY KEY, text TEXT NOT NULL, visibility TEXT NOT NULL, revision TEXT NOT NULL UNIQUE);`)
  const line = { up: false, owner: uid, lost: false }, server = new Map<string, FirestoreDocument>(), asked: string[] = []
  const store = async <T>(command: PostCreationCommand, validate: () => void): Promise<T> => { validate(); return (command.kind === 'post-photo-read' || command.kind === 'post-photo-state' ? executePostPhotos(db, command) : executePostCreation(db, command, uid)) as T }
  const reader = { close: () => {}, getDocument: async (name: string) => server.get(name) ?? null,
    createChannelPost: async (_uid: string, request: { id: string }) => {
      asked.push(request.id); const name = `${documents}/channels/${channelId}/posts/${request.id}`; assert.ok(!server.has(name), 'never twice')
      server.set(name, { name, fields: { authorId: { stringValue: uid }, channelId: { stringValue: channelId } } } as unknown as FirestoreDocument)
      if (line.lost) { line.lost = false; throw new ChannelPostCreationFailure('unknown') }
    } }
  const auth = { signal: new AbortController().signal, authorize: async () => { throw new Error('no line') } }
  const open = (changed = (): void => {}): ChannelPostCreation => new ChannelPostCreation(uid, auth as never, network => { if (network && !line.up) throw new Error('offline') }, () => ({ channel: channelOf(line.owner), admin: undefined }), () => 'scope', store, changed, () => reader as never)
  const draft = (text?: string): PostDraftRecord => (text === undefined ? executePostDraft(db, { kind: 'post-draft-read', target: { channelId } })
    : executePostDraft(db, { kind: 'post-draft-write', request: { channelId, text, visibility: 'public', expected: draft().revision, revision: randomUUID() } })) as PostDraftRecord
  const press = async (creation: ChannelPostCreation, text: string, pictures: Uint8Array[] = []): Promise<string> => {
    const id = randomUUID(), saved = draft(text)
    await creation.prepare({ channelId, text, visibility: 'public', id, draftRevision: saved.revision! }, pictures.map(bytes => ({ kind: 'image' as const, bytes })))
    await creation.action({ id, state: 'prepared', action: 'send' }); return id
  }
  return { line, server, asked, open, draft, press }
}

test('a post pressed without a line waits, through a restart too, and goes once under its id', async () => {
  const mine = device(), first = mine.open(); await first.refresh(); assert.equal(first.snapshot.waiting, false)
  const id = await mine.press(first, '망이 없을 때 쓴 글')
  assert.deepEqual([first.snapshot.status, first.snapshot.pending?.state, first.snapshot.waiting, mine.asked.length], ['ready', 'prepared', true, 0]); assert.equal(mine.draft().text, '')
  await first.close()
  const again = mine.open(); await again.refresh(); assert.equal(again.snapshot.waiting, true, 'said again after a restart')
  mine.line.lost = true; mine.line.up = true; again.resume(); await until(() => again.snapshot.pending?.state === 'confirmed')
  assert.deepEqual(mine.asked, [id], 'its answer lost, it was looked for and not sent again'); assert.equal(again.snapshot.waiting, false); await again.close()
})

test('stopped while it waits: its words are in the draft again and its pictures are given back', async () => {
  const mine = device(), creation = mine.open(), picture = photo(); await creation.refresh()
  const id = await mine.press(creation, '사진과 글', [picture])
  assert.deepEqual((await creation.media(id)).map(item => Buffer.from(item as Uint8Array).equals(Buffer.from(picture))), [true])
  await creation.action({ id, state: 'prepared', action: 'dismiss' })
  assert.deepEqual([creation.snapshot.pending, creation.snapshot.waiting, mine.draft().text], [null, false, '사진과 글'])
  mine.line.up = true; creation.resume(); await new Promise(resolve => setTimeout(resolve, 20)); assert.deepEqual(mine.asked, []); await creation.close()
})

test('only the line is waited for: with no right to post it is refused, at the press or when it would go', async () => {
  const mine = device(), creation = mine.open(); await creation.refresh(); mine.line.owner = 'someone'
  await assert.rejects(mine.press(creation, '권한 없음')); assert.equal(creation.snapshot.pending, null); assert.equal(mine.draft().text, '권한 없음')
  mine.line.owner = uid; await mine.press(creation, '권한이 없어짐'); mine.line.owner = 'someone'; mine.line.up = true
  creation.resume(); await until(() => creation.snapshot.pending?.state === 'rejected'); assert.deepEqual(mine.asked, []); assert.equal(mine.draft().text, '권한이 없어짐'); await creation.close()
})

test('the window: a post without a line is «on its way», and stopped from its channel its pictures wait for the next box', async () => {
  const mine = device(); let revision = 0
  const show = (): void => desktop.replace({ revision: ++revision, activeAccountUid: uid, dialogs: [], contacts: { items: [] }, preferences: {}, channelOperations: [], postCreation: creation.snapshot } as never)
  const creation: ChannelPostCreation = mine.open(() => show()), picture = photo(); await creation.refresh(); show()
  const before = (globalThis as { window?: { morse?: unknown } }).window?.morse
  ;(globalThis as unknown as { window: { morse: unknown } }).window.morse = { refreshPostCreation: () => creation.refresh(), postCreationAction: (_uid: string, action: PostCreationAction) => creation.action(action), postCreationMedia: (_uid: string, id: string) => creation.media(id),
    preparePostCreation: (_uid: string, request: never, media: Uint8Array[]) => creation.prepare(request, media.map(bytes => ({ kind: 'image' as const, bytes }))) }
  try {
    const saved = mine.draft('기다리는 글')
    assert.equal(await publishPost(uid, { channelId, text: saved.text, visibility: 'public', draftRevision: saved.revision! }, [picture]), 'queued')
    assert.equal(await cancelPost(uid, false), true); assert.deepEqual(takeReturnedMedia(uid, channelId), [], 'its own box still has them'); assert.equal(mine.draft().text, '기다리는 글')
    // The right went while it waited: told of once, with everything back.
    const next = mine.draft('권한이 없어진 글'); await publishPost(uid, { channelId, text: next.text, visibility: 'public', draftRevision: next.revision! }, [picture])
    mine.line.owner = 'someone'; mine.line.up = true; creation.resume(); await until(() => creation.snapshot.pending === null)
    let back: unknown[] = []; await until(() => { back = back.length ? back : takeReturnedMedia(uid, channelId); return back.length === 1 })
    assert.ok(Buffer.from(back[0] as Uint8Array).equals(Buffer.from(picture))); assert.equal(mine.draft().text, '권한이 없어진 글'); assert.deepEqual(takeReturnedMedia(uid, channelId), [], 'once')
  } finally { (globalThis as unknown as { window: { morse: unknown } }).window.morse = before; await creation.close() }
  const publish = readFileSync('src/renderer/src/app/channel-publish.ts', 'utf8'), section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8'), box = readFileSync('src/renderer/src/channels/channel-post-box.tsx', 'utf8')
  assert.match(publish, /ask \? closeReturning\(accountUid, now\)/); assert.match(section, /value\.waiting \? -1 : null/); assert.match(section, /percent < 0 \? tr\('보내는 중'\)/); assert.match(box, /takeReturnedMedia\(accountUid, channelId\)\.map\(returnedItem\)/)
})
