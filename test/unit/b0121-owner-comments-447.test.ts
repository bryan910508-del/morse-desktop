import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import './b384-dom-stub'
import React, { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Database from 'better-sqlite3-multiple-ciphers'
import { ChannelComments } from '../../src/main/accounts/channel-comments'
import { PublicChannelComments } from '../../src/main/accounts/channel-public-comments'
import { ChannelCommentCreation } from '../../src/main/accounts/channel-comment-creation'
import { ChannelCommentCreationFailure } from '../../src/main/network/channel-comment-creation-write'
import { AccountSession } from '../../src/main/accounts/session'
import { publicProfilePath } from '../../src/main/accounts/peer-profiles'
import { executeCommentCreation } from '../../src/main/storage/channel-comment-creation-table'
import { executeCommentDraft } from '../../src/main/storage/channel-comment-drafts'
import { channelPostRevision } from '../../src/main/media/channel-post-media-document'
import { CommentsThread } from '../../src/renderer/src/channels/channel-comments-panel'
import { showPostLikers } from '../../src/renderer/src/channels/post-likers-box'
import { desktop } from '../../src/renderer/src/app/store'
import { controller, ui } from '../../src/renderer/src/app/ui'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { FirestoreReader, ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import type { CommentCreationRequest } from '../../src/shared/channel-comment-creation'

// #447 (user 12-20; contracts/447-owner-comments.md): a channel's owner who comments on the channel's posts, or likes one, is the channel there —
// its name and picture, a press opens the channel — before a saved contact's name and before the owner's public profile, which is not read for it.
// What the owner writes from now on keeps nothing personal in the document.
const external = React.useSyncExternalStore; Object.assign(React, { useSyncExternalStore: (subscribe: never, get: never) => external(subscribe, get, get) })
const auth: ReadCredentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }
const at = { seconds: '1790121600', nanos: 0 }, root = `${documents}/channels/ch`, person = '개인 이름', image = { status: 'ready', url: 'morse-photo://channel.jpg', message: '' }
const channel = (name = '시험 채널'): FirestoreDocument => ({ name: root, updateTime: at, createTime: at, fields: { name: { stringValue: name }, ownerId: { stringValue: 'op' } } }) as unknown as FirestoreDocument
const post = { name: `${root}/posts/p1`, updateTime: at, createTime: at, fields: { channelId: { stringValue: 'ch' }, authorId: { stringValue: 'op' }, text: { stringValue: 'p1' }, visibility: { stringValue: 'public' },
  createdAt: { timestampValue: at }, likedBy: { arrayValue: { values: [] } }, likeCount: { integerValue: '0' }, commentCount: { integerValue: '3' } } } as unknown as FirestoreDocument
const comment = (id: string, author: string, name: string, parent?: [string, string]): FirestoreDocument => ({ name: `${root}/posts/p1/comments/${id}`, updateTime: at, createTime: at, fields: { channelId: { stringValue: 'ch' }, postId: { stringValue: 'p1' },
  authorId: { stringValue: author }, authorName: { stringValue: name }, text: { stringValue: '댓글' }, createdAt: { timestampValue: at }, ...(parent ? { parentCommentId: { stringValue: parent[0] }, parentAuthorName: { stringValue: parent[1] } } : {}) } }) as unknown as FirestoreDocument
const rows = (...docs: FirestoreDocument[]): Map<string, FirestoreDocument> => new Map(docs.map(doc => [doc.name, doc]))

function pane(uid: string, Kind: typeof ChannelComments | typeof PublicChannelComments) {
  const watched: string[][] = []; let list: WatchEvents | null = null, now = channel()
  const reader = { watch(target: { query?: unknown; documents?: { documents: string[] } }, _s: AbortSignal, events: WatchEvents) { if (target.query) list = events; else watched.push(target.documents!.documents); return () => {} } } as unknown as FirestoreReader
  const comments = new Kind(uid, auth, (() => ({ reader, post, channel: now })) as never, () => {})
  comments.people = (author, raw) => raw || author ? { status: 'ready', url: `person:${author}` } as never : null
  Object.assign(comments, { picture: (id: string) => id === 'ch' ? image : null })
  comments.open({ selectionId: 's1', requestId: 'r1', channelId: 'ch', postId: 'p1', revision: channelPostRevision(post) })
  list!.snapshot(rows(comment('c1', 'op', person), comment('c2', 'm', '멤버', ['c1', person]), comment('c3', 'm', '멤버')))
  return { comments, watched, rename: (name: string) => { now = channel(name) } }
}

for (const Kind of [ChannelComments, PublicChannelComments]) test(`${Kind.name}: the owner's comment is the channel's, to a reader and to the owner, and their profile is not read`, () => {
  for (const uid of ['me', 'op']) {
    const { comments, watched, rename } = pane(uid, Kind), [first, reply, other] = comments.snapshot!.items as ({ channel?: boolean } & NonNullable<typeof comments.snapshot>['items'][number])[]
    assert.deepEqual([first!.authorName, first!.photo, first!.channel, first!.own], ['시험 채널', image, true, uid === 'op'], uid)
    assert.equal(reply!.parentAuthorName, '시험 채널', 'a reply to it names the channel')
    assert.deepEqual([other!.authorName, other!.channel ?? false], ['멤버', false], 'anyone else, an administrator too, is as before')
    assert.deepEqual(watched, [[publicProfilePath('m')]], 'the owner\'s profile is not read')
    rename('새 채널 이름'); assert.equal(comments.snapshot!.items[0]!.authorName, '새 채널 이름', 'a renamed channel, on what was written before too')
    const revision = first!.revision
    assert.equal(comments.replySource({ channelId: 'ch', postId: 'p1' }, { id: 'c1', revision }), '새 채널 이름', 'what a reply to it writes down')
    comments.clear()
  }
})

async function written(uid: string, options: { open: boolean; parent?: boolean }): Promise<CommentCreationRequest> {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE channel_comment_creations (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE channel_comment_drafts (channel_id TEXT NOT NULL, post_id TEXT NOT NULL, text TEXT NOT NULL, revision TEXT NOT NULL UNIQUE, parent_id TEXT, parent_revision TEXT, PRIMARY KEY(channel_id,post_id));`)
  const writes: CommentCreationRequest[] = [], parent = { id: 'c1', revision: channelPostRevision(comment('c1', 'op', person)) }
  let shown = true
  const reader = { getDocument: async (path: string) => path === root ? channel() : path === post.name ? post : path.endsWith('/comments/c1') ? comment('c1', 'op', person) : null,
    createChannelComment: async (_uid: string, request: CommentCreationRequest) => { writes.push(request); if (!options.open && writes.length === 1) { shown = false; throw new ChannelCommentCreationFailure('not-sent') } }, close: () => {} }
  const here = <T,>(value: T): T => { if (!shown) throw new Error('not on screen'); return value }
  const creation = new (ChannelCommentCreation as unknown as new (...values: unknown[]) => ChannelCommentCreation)(uid, auth, () => {}, () => here(post), () => ({ authorId: uid, authorName: person, authorPhotoURL: 'gs://person.jpg', profileVersion: '1:0' }),
    () => here('시험 채널'), () => 'scope', async (command: never, validate: () => void) => { validate(); return executeCommentCreation(db, command, uid) }, () => {}, () => reader, () => shown ? channel() : null)
  const revision = randomUUID(), id = randomUUID()
  executeCommentDraft(db, { kind: 'comment-draft-write', request: { channelId: 'ch', postId: 'p1', text: '주인의 댓글', expected: null, revision } })
  if (options.parent) executeCommentDraft(db, { kind: 'comment-draft-parent', request: { channelId: 'ch', postId: 'p1', expected: revision, revision: id, parent } } as never)
  await creation.refresh()
  await creation.prepare({ channelId: 'ch', postId: 'p1', id, draftRevision: options.parent ? id : revision, text: '주인의 댓글', ...(options.parent ? { parent } : {}) } as never)
  await creation.action({ id, state: 'prepared', action: 'send' })
  if (!options.open) await new Promise(resolve => setTimeout(resolve, 1300))
  await creation.close(); db.close()
  return writes.at(-1)!
}
test('what the owner writes holds the channel\'s name and no picture, also when it goes again with the post off the screen', async () => {
  for (const open of [true, false]) {
    const own = await written('op', { open }); assert.deepEqual([own.authorId, own.authorName, own.authorPhotoURL], ['op', '시험 채널', null], `post on screen ${open}`)
    const member = await written('m', { open, parent: true })
    assert.deepEqual([member.authorName, member.authorPhotoURL, member.parentAuthorName], [person, 'gs://person.jpg', '시험 채널'], `a member's reply to the owner, post on screen ${open}`)
  }
})

const session = AccountSession.prototype as unknown as Record<string, (this: unknown, ...values: unknown[]) => never>
test('who liked a post: the owner is the channel, not asked for as a person; the others keep their order and names', async () => {
  const contacts = { snapshot: { items: [{ uid: 'op', displayName: person }, { uid: 'm', displayName: '저장한 멤버' }] } }
  let name = '시험 채널'
  const self: Record<string, unknown> = { profile: { uid: 'me' }, contacts, events: { changed() {} }, credentials: { signal: AbortSignal.abort(), authorize: async () => { throw new Error('no network') } }, likers: null,
    channels: { posts: { likerUids: () => ['m', 'op', 'me'] }, currentDocument: () => channel(name), avatars: { snapshot: () => image } }, channelPeople: { image: (uid: string) => ({ status: 'ready', url: `person:${uid}` }) } }
  await session.openPostLikers!.call(self, { requestId: 'r', channelId: 'ch', postId: 'p1' })
  const list = (): { uid: string; name: string; channel?: boolean; photo: unknown; handle: string }[] => (session.postLikers!.call(self) as { items: never[] }).items
  assert.deepEqual(list().map(item => [item.uid, item.name, item.channel ?? false]), [['m', '저장한 멤버', false], ['op', '시험 채널', true], ['me', '나', false]])
  assert.deepEqual([list()[1]!.photo, list()[1]!.handle], [image, '']); name = '새 채널 이름'; assert.equal(list()[1]!.name, '새 채널 이름')
})

function walk(node: ReactNode, found: ReactElement<Record<string, unknown>>[] = []): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) for (const child of node) walk(child, found)
  else if (isValidElement<Record<string, unknown>>(node)) { found.push(node); walk(node.props.children as ReactNode, found) }
  return found
}
// A component's own tree, with every hook answering as in a first drawing (nothing is mounted).
function tree(component: (props: never) => ReactNode, props: object): ReactElement<Record<string, unknown>>[] {
  let found: ReactElement<Record<string, unknown>>[] = []
  renderToStaticMarkup(createElement(() => { found = walk(component(props as never)); return null }))
  return found
}
let revision = 0
const store = (extra: Record<string, unknown>): void => desktop.replace({ revision: ++revision, activeAccountUid: 'me', dialogs: [], contacts: { items: [{ uid: 'op', displayName: person, avatar: { status: 'ready', url: 'morse-photo://person.jpg' } }] }, preferences: {}, channelOperations: [], ...extra } as never)
const row = (extra: object) => ({ revision: 'r', id: 'c1', authorId: 'op', authorName: '시험 채널', own: false, text: '댓글', position: null, parent: 'none', parentId: null, parentAuthorName: '', photo: image, channel: true, ...extra })
const drawn = <T,>(draw: () => T): T => { const state = React.useState; Object.assign(React, { useState: (first: unknown) => first === null && !drawn.used ? (drawn.used = true, ['s1', () => {}]) : state(first) }); drawn.used = false; try { return draw() } finally { Object.assign(React, { useState: state }) } }
drawn.used = false

test('the comment on screen: the channel\'s picture, and a press on either opens the channel and no person', () => {
  for (const surface of ['channel', 'public-preview'] as const) {
    const comments = { selectionId: 's1', status: 'ready', items: [row({}), row({ id: 'c2', authorId: 'm', authorName: '멤버', photo: null, channel: undefined })], message: '' }
    store({ channels: { items: [], posts: { channelId: 'ch', comments } }, channelPublicPreview: { comments } })
    let back = 0
    const props = { accountUid: 'me', channelId: 'ch', requestId: 'r1', post: { id: 'p1', revision: 'r', commentCount: 2 }, surface, copyProtected: false, onChannel: () => { back++ } }
    const html = drawn(() => renderToStaticMarkup(createElement(CommentsThread, props)))
    assert.match(html, /channel\.jpg/, surface); assert.doesNotMatch(html, /person\.jpg/, surface)
    const buttons = drawn(() => tree(CommentsThread as never, props)).filter(element => element.type === 'button' && String(element.props.className).startsWith('channel-comment-author'))
    assert.equal(buttons.length, 4)
    for (const button of buttons.slice(0, 2)) {
      controller.openChannel('other', null); controller.closePerson(false); (button.props.onClick as () => void)()
      assert.equal(ui().person, null); if (surface === 'channel') assert.deepEqual([ui().channelId, ui().right], ['ch', 'info']); else assert.equal(ui().channelId, 'other')
    }
    assert.equal(back, surface === 'channel' ? 0 : 2, 'a preview goes back to the channel it shows')
    ;(buttons[2]!.props.onClick as () => void)(); assert.equal((ui().person as { uid: string } | null)?.uid, 'm')
  }
})

test('who liked it, on screen: the channel\'s picture, and a press opens the channel', () => {
  const items = [{ uid: 'op', name: '시험 채널', handle: '', private: false, channel: true, photo: image }], real = crypto.randomUUID
  Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => 'r' })
  try {
    store({ postLikers: { requestId: 'r', channelId: 'ch', postId: 'p1', status: 'ready', partial: false, message: '', items } })
    showPostLikers('me', 'ch', 'p1')
    const box = ui().layers.at(-1)!.render(() => {}) as ReactElement<object>
    const button = tree(box.type as never, box.props).find(element => element.props.className === 'peer-row')!
    controller.closePerson(false); (button.props.onClick as () => void)()
    assert.deepEqual([ui().channelId, ui().right, ui().person], ['ch', 'info', null]); assert.match(renderToStaticMarkup(box), /channel\.jpg/)
  } finally { Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: real }) }
})
