// Over 100 comments, those past the live 100 are read once (Decide-76 C5). A comment deleted here came back from that page when its delete had landed, one written here
// did not show, and the list shrank to 100 each time somebody commented (the post's count changes, the pane opens the post again).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelComments } from '../../src/main/accounts/channel-comments'
import { PublicChannelComments } from '../../src/main/accounts/channel-public-comments'

const at = (post: string): string => `projects/talky-a38c3/databases/(default)/documents/channels/c1/posts/${post}`
const doc = (n: number, post = 'p1') => { const id = `k${String(n).padStart(3, '0')}`; return { name: `${at(post)}/comments/${id}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { channelId: { stringValue: 'c1' }, postId: { stringValue: post }, text: { stringValue: `글 ${n}` }, authorId: { stringValue: `a${n}` }, authorName: { stringValue: `사람 ${n}` }, createdAt: { timestampValue: { seconds: String(1000 + n), nanos: 0 } } } } }
type Rows = Map<string, ReturnType<typeof doc>>
function opened(kind: 'member' | 'public') {
  const server = new Map(Array.from({ length: 130 }, (_, n) => doc(n)).map(item => [item.name, item])), asked: string[] = []
  let push: ((rows: Rows) => void) | null = null
  const reader = {
    watch: (target: { query?: { structuredQuery?: { from?: { collectionId: string }[] } } }, _signal: unknown, handlers: { snapshot(rows: Rows): void }) => {
      if (target.query?.structuredQuery?.from?.[0]?.collectionId === 'comments') push = handlers.snapshot
      return () => {}
    },
    getDocument: async (name: string) => { if (name.includes('/comments/')) asked.push(name); return server.get(name) ?? null },
    query: async (_at: string, structured: { startAt: { values: { referenceValue: string }[] } }) => [...server.values()].filter(item => item.name > structured.startAt.values[0]!.referenceValue).slice(0, 80),
    close: () => {}
  }
  const make = kind === 'member' ? ChannelComments : PublicChannelComments
  const comments = new make('me', { signal: new AbortController().signal } as never, (() => ({ reader, post: {} })) as never, () => {})
  const open = (selectionId: string, post = 'p1'): void => { comments.open({ selectionId, requestId: 'r1', channelId: 'c1', postId: post, revision: '1:0' }) }
  const live = (): void => { push!(new Map([...server].slice(0, 101))) }
  return { comments, server, asked, open, live, ids: () => comments.snapshot!.items.map(item => item.id) }
}
test('a new one before the live ones pushes the last of them out of the live rows, not out of the list', async () => {
  const list = opened('member'); list.open('s1'); list.live(); assert.equal(list.ids().includes('k099'), true)
  const all = [...list.server], first = { ...doc(1), name: `${at('p1')}/comments/k000a` }; all.splice(1, 0, [first.name, first]); list.server.clear(); for (const [name, item] of all) list.server.set(name, item)
  list.live(); assert.deepEqual([list.ids().includes('k099'), list.ids().includes('k000a'), list.ids().length], [true, true, 101])
  list.server.delete(doc(50).name); list.live(); assert.deepEqual([list.ids().includes('k050'), list.ids().length], [false, 100])
})
for (const kind of ['member', 'public'] as const) {
  test(`${kind}: a delete that landed stays gone, a comment written here shows, and the pages read are kept when the post is opened again`, async () => {
    const list = opened(kind); list.open('s1'); list.live(); await list.comments.more('s1'); assert.equal(list.ids().length, 130)
    list.server.delete(doc(120).name); await list.comments.look('c1', 'p1', 'k120')
    assert.equal(list.ids().includes('k120'), false, 'deleted'); assert.equal(list.ids().length, 129)
    list.server.set(doc(500).name, doc(500)); await list.comments.look('c1', 'p1', 'k500'); assert.equal(list.ids().includes('k500'), true, 'written here')
    list.comments.dismiss('s1'); list.open('s2'); list.live(); assert.equal(list.ids().length, 130, 'the same post, opened again at once')
    list.comments.dismiss('s2'); list.open('s3', 'p2'); list.comments.dismiss('s3'); list.open('s4'); list.live(); assert.equal(list.ids().length, 100, 'another post in between: from the start')
  })
  test(`${kind}: written while the pane is opened again for the new count; under 100 nothing more is read`, async () => {
    const list = opened(kind); list.open('s1'); list.live()
    list.server.set(doc(500).name, doc(500)); const looking = list.comments.look('c1', 'p1', 'k500'); list.comments.dismiss('s1'); list.open('s2'); await looking; list.live()
    assert.equal(list.ids().includes('k500'), true); assert.equal(list.comments.snapshot!.more, true)
    const few = opened(kind); for (const name of [...few.server.keys()].slice(50)) few.server.delete(name)
    few.open('s1'); few.live(); await few.comments.look('c1', 'p1', 'k500'); await few.comments.look('c1', 'other', 'k001'); assert.deepEqual([few.asked, few.ids().length], [[], 50])
  })
}
test('the account tells the open list of a comment written or deleted here', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(request\.kind === 'comment-delete'\) this\.lookAtComment\(request\.channelId, request\.postId, request\.commentId\)/)
  assert.match(session, /this\.commentCreation\.written = pending => \{ this\.lookAtComment\(pending\.channelId, pending\.postId, pending\.id\) \}/)
})
