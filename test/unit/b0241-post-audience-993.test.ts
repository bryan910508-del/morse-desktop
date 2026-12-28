import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import './b384-dom-stub'
import { featureSwitches } from '../../src/main/api/feature-switch'
import { decodeChannelPost } from '../../src/main/accounts/channel-posts'
import { observePostCreation } from '../../src/main/accounts/channel-post-observation'
import { channelPostRevision } from '../../src/main/media/channel-post-media-document'
import { writeChannelPostCreation } from '../../src/main/network/channel-post-creation-write'
import { writeChannelPostVisibility } from '../../src/main/network/channel-post-visibility-write'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { executePostCreation } from '../../src/main/storage/channel-post-creation-table'
import { executePostDraft } from '../../src/main/storage/channel-post-drafts'
import type { PostCreationRequest } from '../../src/shared/channel-post-creation'
import type { PostDraftRecord } from '../../src/shared/channel-post-drafts'
import { postAudience, storedAudience } from '../../src/shared/post-audience'
import { audienceEditable, preparePostVisibility } from '../../src/renderer/src/channels/channel-post-visibility-state'

// #993 (the user 12-26 04:46 · 04:49 «좋아 이렇게해라», contracts/993-share-channel-post.md §2): in a private channel only a post whose author
// chose «전체 공개» in an app that asks may be shown to a friend it is shared with. Every post written before — `visibility: public` was the
// value nobody chose — counts as «구독자만». The choice is `openToAll: true`, written only while channel_post_share is on.
const me = 'owner1', channelId = 'ch1', at = { seconds: '1795770000', nanos: 0 }, version = '1795770000:0'
const channel = (isPublic: boolean): FirestoreDocument => ({ name: `${documents}/channels/${channelId}`, updateTime: at, createTime: at,
  fields: { name: { stringValue: '채널' }, ownerId: { stringValue: me }, isPublic: { booleanValue: isPublic } } }) as unknown as FirestoreDocument
const post = (fields: object): FirestoreDocument => ({ name: `${documents}/channels/${channelId}/posts/p1`, updateTime: at, createTime: at, fields: { channelId: { stringValue: channelId }, authorId: { stringValue: me },
  visibility: { stringValue: 'public' }, text: { stringValue: '글' }, createdAt: { timestampValue: at }, ...fields } }) as unknown as FirestoreDocument
interface Sent { writes: { update: { fields: Record<string, { stringValue?: string; booleanValue?: boolean }> }; updateMask?: { fieldPaths: string[] } }[] }
const server = (writes: number) => { const sent: Sent[] = []
  return { sent, client: { commit(request: Sent, _auth: unknown, _options: unknown, back: (error: null, response: unknown) => void) { sent.push(request); queueMicrotask(() => back(null, { writeResults: Array.from({ length: writes }, () => ({ updateTime: at, transformResults: [{ timestampValue: at }] })), commitTime: at })); return { cancel() {} } } } } }
const live = new AbortController().signal

test('#993 who sees a post, as it is shown: in a closed channel only what was chosen there is open', () => {
  assert.equal((featureSwitches as Record<string, string>).channel_post_share, 'channelPostShare')
  const shown = (stored: 'public' | 'subscribers' | 'open') => [postAudience(stored, true), postAudience(stored, false)]
  assert.deepEqual(shown('public'), ['subscribers', 'public'], 'a post from before, and the draft of an older app')
  assert.deepEqual(shown('open'), ['open', 'public']); assert.deepEqual(shown('subscribers'), ['subscribers', 'subscribers'])
  const read = (fields: object) => storedAudience(decodeChannelPost(post(fields), channelId, 'member', me))
  assert.equal(read({}), 'public'); assert.equal(read({ openToAll: { booleanValue: true } }), 'open')
  assert.equal(read({ openToAll: { booleanValue: true }, visibility: { stringValue: 'subscribers' } }), 'subscribers')
  assert.equal(read({ openToAll: { stringValue: 'true' } }), 'public', 'nothing but true')
})

const request = (visibility: 'public' | 'subscribers' | 'open', publicChannel: boolean, asked: boolean): PostCreationRequest => ({ ...(asked ? { asked: true as const } : {}), id: '00000000-0000-4000-8000-000000000001', channelId, text: '글', visibility, draftRevision: '00000000-0000-4000-8000-000000000002',
  photos: [], authorId: me, title: '채널', channelVersion: version, role: 'owner', adminVersion: null, publicChannel, discussionId: null })
test('#993 a new post says that it was chosen, in a private channel only', async () => {
  for (const [visibility, isPublic, written, open, asked] of [['open', false, 'public', true, true], ['subscribers', false, 'subscribers', false, true], ['public', false, 'public', undefined, false], ['subscribers', false, 'subscribers', undefined, false],
    ['subscribers', true, 'subscribers', undefined, true], ['open', true, 'public', undefined, true], ['public', true, 'public', undefined, false]] as const) {
    const { sent, client } = server(1), sending = request(visibility, isPublic, asked)
    await writeChannelPostCreation(client as never, {} as never, me, sending, { channel: channel(isPublic), admin: undefined }, live)
    const fields = sent[0]!.writes[0]!.update.fields
    assert.equal(fields.visibility?.stringValue, written); assert.equal(fields.openToAll?.booleanValue, open, `${visibility} ${isPublic}`)
    const there = { name: `${documents}/channels/${channelId}/posts/${sending.id}`, updateTime: at, createTime: at, fields: { ...fields, createdAt: { timestampValue: at } } } as unknown as FirestoreDocument
    assert.equal(observePostCreation(sending, there).outcome, 'matching', 'found again after an answer that did not come')
  }
})

test('#993 the choice is kept with the draft and with the post on its way', () => {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE channel_post_creations (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE channel_post_photos (photo_id TEXT PRIMARY KEY, post_id TEXT NOT NULL, position INTEGER NOT NULL, source BLOB NOT NULL, session TEXT, uploaded INTEGER NOT NULL DEFAULT 0, UNIQUE(post_id, position));
    CREATE TABLE channel_post_drafts (channel_id TEXT PRIMARY KEY, text TEXT NOT NULL, visibility TEXT NOT NULL, revision TEXT NOT NULL UNIQUE);`)
  const saved = executePostDraft(db, { kind: 'post-draft-write', request: { channelId, text: '글', visibility: 'open', expected: null, revision: randomUUID() } }) as PostDraftRecord
  assert.equal(saved.visibility, 'open')
  assert.equal(executePostCreation(db, { kind: 'post-creation-prepare', request: { ...request('open', false, true), draftRevision: saved.revision! } }, me)?.visibility, 'open')
})

test('#993 a post says what its author chose, and is opened and closed by choosing', async () => {
  const change = async (fields: object, previous: 'public' | 'subscribers' | 'open', next: 'public' | 'subscribers' | 'open', isPublic = false) => {
    const { sent, client } = server(2), doc = post(fields), of = channel(isPublic)
    await writeChannelPostVisibility(client as never, {} as never, me, { id: '00000000-0000-4000-8000-000000000003', requestId: 'r1', channelId, channelVersion: version, postId: 'p1', revision: channelPostRevision(doc), previous, next, publicChannel: isPublic }, { channel: of, post: doc }, live)
    const write = sent[0]!.writes[0]!
    return [write.updateMask!.fieldPaths.join(), write.update.fields.visibility?.stringValue, write.update.fields.openToAll?.booleanValue]
  }
  const kept = { openToAll: { booleanValue: false } }
  assert.deepEqual(await change({ ...kept, visibility: { stringValue: 'subscribers' } }, 'subscribers', 'open'), ['visibility,openToAll', 'public', true])
  assert.deepEqual(await change(kept, 'public', 'open'), ['visibility,openToAll', 'public', true], 'made public while the switch was off')
  // Contract, last part (review 05:16): the file of a post from before may hold where and with what it was taken, and is copied as it is.
  await assert.rejects(change({}, 'public', 'open'), 'a post from before is not opened'); await assert.rejects(change({ visibility: { stringValue: 'subscribers' } }, 'subscribers', 'open'), 'nor one for subscribers')
  assert.deepEqual(await change({ openToAll: { booleanValue: true } }, 'open', 'subscribers'), ['visibility,openToAll', 'subscribers', false])
  assert.deepEqual(await change({}, 'public', 'subscribers'), ['visibility', 'subscribers', undefined], 'as before')
  assert.deepEqual(await change({ visibility: { stringValue: 'subscribers' } }, 'subscribers', 'public'), ['visibility', 'public', undefined], 'as before')
  assert.deepEqual(await change({ visibility: { stringValue: 'subscribers' } }, 'subscribers', 'public', true), ['visibility', 'public', undefined], 'as before')
  await assert.rejects(change({}, 'open', 'subscribers'), 'the post is not what was looked at')
  await assert.rejects(change({}, 'public', 'open', true), 'nothing to choose in a public channel')
})

const shownPost = (openToAll: boolean, visibility = 'public', asked = true) => ({ ...(asked ? { asked: true } : {}), id: 'p1', revision: 'a'.repeat(64), own: true, editableText: '글', edited: false, visibility, openToAll, text: '글', hasMedia: false, pinned: false, pinFlag: 'unpinned', mediaCount: 0, likeCount: 0, commentCount: 0, position: { seconds: 1, nanoseconds: 0, id: 'p1' },
  likes: { status: 'ready', selected: false, count: 0, message: '' }, media: [] })
const posts = (item: object, publicChannel = false) => ({ requestId: 'now', channelId, authoring: { permission: 'allowed', channelVersion: version, publicChannel }, pins: { owned: true, channelVersion: version }, comments: null, scope: 'member', status: 'ready', posts: [item], media: null, message: '' })

test('#993 the menu changes what is shown; a post from before is «구독자만» in a private channel, with nothing to change', () => {
  const next = (item: object, sharing: boolean, isPublic = false) => { const { previous, next } = preparePostVisibility(posts(item, isPublic) as never, 'p1', sharing); return `${previous} → ${next}` }
  assert.equal(next(shownPost(false), true), 'public → open'); assert.equal(next(shownPost(true), true), 'open → subscribers'); assert.equal(next(shownPost(false, 'subscribers'), true), 'subscribers → open')
  assert.equal(next(shownPost(false), false), 'public → subscribers', 'the switch off: as before'); assert.equal(next(shownPost(false, 'subscribers'), false), 'subscribers → public')
  assert.equal(next(shownPost(true), false), 'open → subscribers'); assert.equal(next(shownPost(false), true, true), 'public → subscribers', 'a public channel: as before')
  const row = (item: object, sharing: boolean, isPublic = false): boolean => audienceEditable(posts(item, isPublic) as never, 'p1', sharing) !== null
  assert.deepEqual([row(shownPost(false, 'public', false), true), row(shownPost(false, 'subscribers', false), true)], [false, false], 'a post from before: no row')
  assert.deepEqual([row(shownPost(false, 'public', false), false), row(shownPost(false, 'public', false), true, true), row(shownPost(false, 'subscribers'), true), row(shownPost(true), true)], [true, true, true, true])
  assert.throws(() => preparePostVisibility(posts(shownPost(false, 'public', false)) as never, 'p1', true))
  const read = (fields: object): unknown => decodeChannelPost(post(fields), channelId, 'member', me).asked
  assert.deepEqual([read({}), read({ openToAll: { booleanValue: false } }), read({ openToAll: { booleanValue: true } }), read({ openToAll: { nullValue: null } })], [undefined, true, true, undefined])
})

test('#993 the window asks for the switch once a channel is open, and the box begins from it', () => {
  const read = (path: string): string => readFileSync(path, 'utf8')
  const box = read('src/renderer/src/channels/channel-post-box.tsx'), section = read('src/renderer/src/channels/channel-section.tsx')
  assert.match(section, /const sharesPosts = useSharesPosts\(accountUid, channelId\)/); assert.match(read('src/renderer/src/channels/post-share.tsx'), /window\.morse\.channelPostShareOn\(accountUid\)/); assert.match(read('src/preload/index.ts'), /channelPostShareOn: uid => ipcRenderer\.invoke\('morse:channel-post-share-on', uid\)/)
  assert.match(read('src/main/index.ts'), /handle\('channel-post-share-on', uid => accounts\.requireActive\(identifier\(uid\)\)\.channelPostShareOn\(\)\)/)
  assert.equal(section.match(/showComposeBox\(accountUid, channelId, name, channel\?\.type, chooses\)/g)?.length, 3, 'the two buttons, and one stopped on its way (#1085)')
  assert.match(box, /latest\.current = \{ text: record\.text, visibility: postAudience\(record\.visibility, closed\) \}/)
  assert.match(box, /tr\('«전체 공개»로 올리면, 공유받은 친구도 구독 없이 볼 수 있어요\.'\)/)
  assert.match(box, /draftRevision: saved\.revision, \.\.\.\(closed \? \{ asked: true as const \} : \{\}\) \}/); assert.match(section, /post\.own && audienceEditable\(state, post\.id, sharesPosts\) \?/)
  assert.doesNotMatch(box, /모두 공개/, 'the phones\' word: «전체 공개»')
})
