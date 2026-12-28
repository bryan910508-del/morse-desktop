import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { ChannelCommentCreation } from '../../src/main/accounts/channel-comment-creation'
import { withWaiting } from '../../src/main/accounts/channel-comments'
import { executeCommentCreation } from '../../src/main/storage/channel-comment-creation-table'
import { executeCommentDraft } from '../../src/main/storage/channel-comment-drafts'
import { ChannelCommentCreationFailure } from '../../src/main/network/channel-comment-creation-write'
import { documents, ReadFailure, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { CommentCreationRequest, PendingCommentCreation } from '../../src/shared/channel-comment-creation'
import type { CommentDraftRecord } from '../../src/shared/channel-comment-drafts'
import type { ChannelCommentItem } from '../../src/shared/channel-comments'
import { arrangeComments } from '../../src/renderer/src/channels/channel-comment-display'

// #363 (gaps-74 C1–C3): a comment was one at a time — the field stayed shut while it went, the next was refused, and it was not in its list until the
// server had it. As on the phones, the device takes as many as are written: each stands in its post's list at once, and goes by itself.
const uid = 'me', channelId = 'ch1'
const post = (postId: string): FirestoreDocument => ({ name: `${documents}/channels/${channelId}/posts/${postId}`, updateTime: { seconds: '1790121600', nanos: 0 },
  createTime: { seconds: '1790121600', nanos: 0 }, fields: { commentCount: { integerValue: '3' }, authorId: { stringValue: 'owner' } } }) as unknown as FirestoreDocument
const until = async (done: () => boolean, what = ''): Promise<void> => {
  const end = Date.now() + 5000
  while (!done()) { if (Date.now() > end) assert.fail(`waited in vain: ${what}`); await new Promise(resolve => setTimeout(resolve, 10)) }
}
type Write = (request: CommentCreationRequest) => Promise<void>
function device(write: Write, options: { online?: boolean; there?: Set<string>; db?: Database.Database } = {}) {
  const db = options.db ?? new Database(':memory:')
  if (!options.db) db.exec(`CREATE TABLE channel_comment_creations (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE channel_comment_drafts (channel_id TEXT NOT NULL, post_id TEXT NOT NULL, text TEXT NOT NULL, revision TEXT NOT NULL UNIQUE, parent_id TEXT, parent_revision TEXT, PRIMARY KEY(channel_id,post_id));`)
  const net: { online: boolean; gone?: 'deleted' | 'refused' } = { online: options.online ?? true }, there = options.there ?? new Set<string>(), sent: string[] = [], removed: string[] = []
  const reader = {
    getDocument: async (path: string) => { if (net.gone === 'refused') throw new ReadFailure('permission', 'no'); if (net.gone && path.includes('/deletedPosts/')) return { name: path, fields: {} }
      const id = path.split('/comments/')[1]; return id && there.has(id) ? { name: path, fields: { authorId: { stringValue: uid } } } : null },
    createChannelComment: async (_uid: string, request: CommentCreationRequest) => { sent.push(request.text); await write(request); there.add(request.id) },
    close: () => {}
  }
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) }
  const creation = new ChannelCommentCreation(uid, auth, network => { if (network && !net.online) throw new Error('offline') }, target => { if (net.gone) throw new Error('not open'); return post(target.postId) },
    () => ({ authorId: uid, authorName: '나', authorPhotoURL: null, profileVersion: '1:0' }), () => '하준',
    async (command, validate) => { validate(); await Promise.resolve(); return executeCommentCreation(db, command, uid) as never }, () => {}, () => reader as never)
  creation.removed = pending => { removed.push(pending.text) }
  const draft = (postId: string): CommentDraftRecord => executeCommentDraft(db, { kind: 'comment-draft-read', target: { channelId, postId } }) as CommentDraftRecord
  return { db, net, creation, sent, removed, draft,
    async comment(text: string, postId = 'p1'): Promise<string> {
      const revision = randomUUID(), id = randomUUID()
      executeCommentDraft(db, { kind: 'comment-draft-write', request: { channelId, postId, text, expected: draft(postId).revision, revision } })
      await creation.prepare({ channelId, postId, id, draftRevision: revision, text })
      return id
    },
    shown: () => creation.snapshot.items.map(item => `${item.text}:${item.state}`) }
}
const gate = (): { wait: Promise<void>; open(): void } => { let open!: () => void; const wait = new Promise<void>(resolve => { open = resolve }); return { wait, open } }

test('#363: the next comments are taken while the first one goes; all are shown at once and go in the order written', async () => {
  const first = gate(), at = device(request => request.text === '첫째' ? first.wait : Promise.resolve())
  await at.creation.refresh()
  await at.comment('첫째'); await until(() => at.sent.length === 1)
  assert.equal(at.draft('p1').text, '', 'the field is free')
  await at.comment('둘째'); await at.comment('셋째')
  assert.deepEqual(at.shown(), ['첫째:submitted', '둘째:prepared', '셋째:prepared'])
  assert.deepEqual(at.creation.waiting(channelId, 'p1').map(row => row.text), ['첫째', '둘째', '셋째'])
  assert.deepEqual(at.creation.waiting(channelId, 'p2'), [])
  first.open(); await until(() => at.shown().every(text => text.endsWith(':confirmed')), 'all posted')
  assert.deepEqual(at.sent, ['첫째', '둘째', '셋째'])
  assert.deepEqual(at.shown(), ['첫째:confirmed', '둘째:confirmed', '셋째:confirmed'], 'just posted, they stay until their list has them')
  assert.equal((at.db.prepare('SELECT COUNT(*) AS n FROM channel_comment_creations WHERE payload IS NOT NULL').get() as { n: number }).n, 0)
  await at.creation.close()
})
test('#363: written with the connection down, a comment waits and goes when it is back, also after the app was opened again', async () => {
  const at = device(async () => {}, { online: false })
  await at.creation.refresh(); await at.comment('하나'); await at.comment('둘')
  await new Promise(resolve => setTimeout(resolve, 60)); assert.deepEqual([at.sent, at.shown()], [[], ['하나:prepared', '둘:prepared']]); await at.creation.close()
  const again = device(async () => {}, { db: at.db }); await again.creation.refresh()
  await until(() => again.sent.length === 2); assert.deepEqual(again.sent, ['하나', '둘']); await again.creation.close()
})
test('#363: one post whose comment has to wait holds its own later ones, not another post\'s', async () => {
  let cut = true
  const at = device(async request => { if (cut && request.postId === 'p1') { cut = false; throw new ChannelCommentCreationFailure('not-sent') } })
  await at.creation.refresh(); at.net.online = false
  await at.comment('가1'); await at.comment('가2'); await at.comment('나1', 'p2'); at.net.online = true; at.creation.resume()
  await until(() => at.sent.length === 2); assert.deepEqual(at.sent, ['가1', '나1'])
  await until(() => at.sent.length === 4, 'the rest by themselves'); assert.deepEqual(at.sent, ['가1', '나1', '가1', '가2']); await at.creation.close()
})
test('#363: one the server refuses keeps its words and holds nothing back; new words are not touched, it can go again or be deleted', async () => {
  let refuse = true
  const at = device(async request => { if (refuse && request.text === '거절') throw new ChannelCommentCreationFailure('refused', 'PERMISSION_DENIED') })
  await at.creation.refresh(); const id = await at.comment('거절'); await at.comment('다음')
  executeCommentDraft(at.db, { kind: 'comment-draft-write', request: { channelId, postId: 'p1', text: '새로 쓰던 말', expected: at.draft('p1').revision, revision: randomUUID() } })
  await until(() => at.sent.length === 2)
  await until(() => at.shown().includes('거절:rejected')); assert.equal(at.draft('p1').text, '새로 쓰던 말')
  // Closed and opened again: the refused one is still there.
  const again = device(async () => {}, { db: at.db }); await again.creation.refresh(); assert.deepEqual(again.shown(), ['거절:rejected']); assert.deepEqual(again.sent, []); await again.creation.close()
  refuse = false; await at.creation.action({ id, action: 'retry' }); await until(() => at.sent.length === 3); assert.equal(at.sent[2], '거절')
  await at.creation.close()
  refuse = true; const other = device(async () => { throw new ChannelCommentCreationFailure('refused', 'PERMISSION_DENIED') }); await other.creation.refresh(); const gone = await other.comment('지움')
  await until(() => other.shown()[0] === '지움:rejected'); await other.creation.action({ id: gone, action: 'dismiss' }); assert.deepEqual([other.shown(), other.removed], [[], []]); await other.creation.close()
})
test('#363: a comment deleted before it went is never sent; one the server may have is deleted there too', async () => {
  const at = device(async () => {}, { online: false })
  await at.creation.refresh(); const waiting = await at.comment('안 감'); await at.creation.action({ id: waiting, action: 'dismiss' })
  at.net.online = true; at.creation.resume(); await new Promise(resolve => setTimeout(resolve, 60)); assert.deepEqual([at.sent, at.removed, at.shown()], [[], [], []]); await at.creation.close()

  const going = gate(), sending = device(() => going.wait); await sending.creation.refresh(); const id = await sending.comment('가는 중')
  await until(() => sending.sent.length === 1); await sending.creation.action({ id, action: 'dismiss' }); assert.deepEqual(sending.shown(), [], 'gone from the list at once')
  going.open(); await until(() => sending.removed.length === 1); assert.deepEqual([sending.removed, sending.shown()], [['가는 중'], []]); await sending.creation.close()

  const lost = device(async () => { lost.net.online = false; throw new ChannelCommentCreationFailure('unknown') }); await lost.creation.refresh(); const unknown = await lost.comment('답을 잃음')
  await until(() => lost.shown()[0] === '답을 잃음:submitted'); await new Promise(resolve => setTimeout(resolve, 30)); await lost.creation.action({ id: unknown, action: 'dismiss' })
  assert.deepEqual([lost.removed, lost.shown()], [['답을 잃음'], []]); await lost.creation.close()
})
test('#363: one whose post is gone is over, not left as refused where nobody can reach it; refused ones take no place of others', async () => {
  // The post is not on screen, and the server has neither it nor the comment.
  const at = device(async () => {}, { online: false }); await at.creation.refresh(); await at.comment('게시물이 없음'); at.net.gone = 'deleted'; at.net.online = true; at.creation.resume()
  await until(() => at.shown().length === 0, 'over'); assert.deepEqual(at.sent, [])
  assert.deepEqual(at.db.prepare('SELECT payload FROM channel_comment_creations').all(), [{ payload: null }]); await at.creation.close()
  // A channel this account may not read any more: refused, not asked for ever.
  const out = device(async () => {}, { online: false }); await out.creation.refresh(); await out.comment('나온 채널'); out.net.gone = 'refused'; out.net.online = true; out.creation.resume()
  await until(() => out.shown()[0] === '나온 채널:rejected', 'refused'); await out.creation.close()
  const full = device(async () => {}, { online: false }); await full.creation.refresh(); const id = await full.comment('하나')
  const payload = (full.db.prepare('SELECT payload FROM channel_comment_creations WHERE id=?').get(id) as { payload: string }).payload
  for (let n = 0; n < 120; n++) { const other = randomUUID(); full.db.prepare("INSERT INTO channel_comment_creations(id,payload,state) VALUES(?,?,'rejected')").run(other, JSON.stringify({ ...JSON.parse(payload), id: other })) }
  await full.comment('둘'); assert.equal((full.db.prepare("SELECT COUNT(*) AS n FROM channel_comment_creations WHERE state='prepared'").get() as { n: number }).n, 2); await full.creation.close()
})
test('#363: what a version before left behind is read as it was', async () => {
  const at = device(async () => {}, { online: false }); await at.creation.refresh(); await at.comment('올라감'); await at.creation.close()
  at.db.prepare("UPDATE channel_comment_creations SET state='confirmed'").run()
  const again = device(async () => {}, { db: at.db }); await again.creation.refresh(); assert.deepEqual([again.shown(), again.sent], [[], []])
  assert.deepEqual(at.db.prepare('SELECT payload,state FROM channel_comment_creations').all(), [{ payload: null, state: 'dismissed' }]); await again.creation.close()
})
test('#363: in the list — after the ones the server has, an answer under its comment, once only when the server has it', () => {
  const item = (id: string, parent: ChannelCommentItem['parent'] = 'none', parentId: string | null = null): ChannelCommentItem => ({ revision: 'r', id, authorId: 'x', authorName: id, own: false, text: id, position: null, parent, parentId, parentAuthorName: '' })
  const row = (id: string, state: PendingCommentCreation['state'], parent?: string): PendingCommentCreation => ({ id, channelId, postId: 'p1', draftRevision: '', text: id, postRevision: '', authorId: uid, authorName: '나', authorPhotoURL: null, profileVersion: '1:0', state, ...(parent ? { parent: { id: parent, revision: 'r' }, parentAuthorName: 'a' } : {}) })
  const shown = withWaiting([item('a'), item('a1', 'present', 'a'), item('b'), item('here')], [row('here', 'confirmed'), row('new', 'prepared'), row('reply', 'submitted', 'a'), row('no', 'rejected')])
  assert.deepEqual(arrangeComments(shown, 'threads').rows.map(value => `${value.depth}${value.item.id}:${value.item.waiting ?? ''}`), ['0a:', '1a1:', '1reply:submitted', '0b:', '0here:', '0new:prepared', '0no:rejected'])
  assert.ok(shown.filter(value => value.waiting).every(value => value.own && value.authorId === uid))
})
test('#363: words handed over leave the draft in one piece; what is typed meanwhile is the next draft', async () => {
  const { DraftWriter } = await import('../../src/renderer/src/app/channel-drafts')
  let stored = { text: '', revision: null as string | null }, typed = '첫 댓글'
  const write = (text: () => string) => async (expected: string | null, revision: string) => { await Promise.resolve(); if (expected !== stored.revision) throw new Error('stale'); stored = { text: text(), revision }; return { ...stored } }
  const writer = new DraftWriter(async () => ({ ...stored }), write(() => typed)), going = gate(), taken: string[] = []
  await writer.load()
  const sent = typed; typed = ''
  const handed = writer.hand(write(() => sent), async record => { taken.push(record.text); await going.wait; stored = { text: '', revision: 'cleared' } })
  typed = '다음 말'; const saved = writer.save(); await new Promise(resolve => setTimeout(resolve, 20)); assert.deepEqual([taken, stored.text], [['첫 댓글'], '첫 댓글'])
  going.open(); await handed; await saved; assert.deepEqual([taken, stored.text], [['첫 댓글'], '다음 말'])
})
