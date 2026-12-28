import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PostCards } from '../../src/main/accounts/post-cards'
import { documents, ReadFailure, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { shownPostCards, type ShownPostCard } from '../../src/shared/post-card'

// #993 ㉢: how this account stands with the channel of a card on screen. Only its own two records are listened to; the post is read for a subscriber
// alone, and a card this account sent stays as the friend sees it.
const me = 'me', str = (value: string) => ({ stringValue: value })
const subscription = `${documents}/users/${me}/subscriptions/ch1`, request = `${documents}/channels/ch1/joinRequests/${me}`, post = `${documents}/channels/ch1/posts/p1`
const card = (over: Partial<ShownPostCard> = {}): ShownPostCard => ({ channelId: 'ch1', postId: 'p1', photo: '', own: false, ...over })
const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
type Events = { snapshot(rows: Map<string, FirestoreDocument>): void; state(state: string, error?: unknown): void }
function made(over: { read?: (path: string) => Promise<FirestoreDocument | null>; owns?: boolean } = {}) {
  const listens: { names: string[]; events: Events; stopped: boolean }[] = [], reads: string[] = [], log = { changed: 0, closed: 0, opened: 0 }
  const reader = { watch: (target: { documents: { documents: string[] } }, _signal: AbortSignal, events: Events) => { const own = { names: target.documents.documents, events, stopped: false }; listens.push(own); return () => { own.stopped = true } },
    getDocument: async (path: string) => { reads.push(path); return over.read ? over.read(path) : null }, close: () => { log.closed++ } }
  const cards = new PostCards(me, { signal: new AbortController().signal } as never, () => { log.changed++ }, () => over.owns === true, null, () => { log.opened++; return reader as never })
  const say = (...docs: [string, Record<string, unknown>][]): void => listens.at(-1)!.events.snapshot(new Map(docs.map(([name, fields]) => [name, { name, fields } as unknown as FirestoreDocument])))
  return { cards, listens, reads, log, say, view: () => cards.snapshot?.[0] ?? null }
}

test('before the server has said, then: not subscribed, asked, let in — the same card, by itself', async () => {
  const { cards, listens, reads, say, view } = made({ read: async path => path === post ? { name: post, fields: { text: str('본문') } } as unknown as FirestoreDocument : null })
  assert.equal(cards.snapshot, null)
  cards.show([card()])
  assert.deepEqual(listens.map(item => item.names), [[subscription, request]], 'the two records of its own, and nothing of the channel')
  assert.equal(view()?.standing, 'unknown')
  say(); assert.equal(view()?.standing, 'none')
  say([request, { status: str('pending') }]); assert.equal(view()?.standing, 'requested')
  say([request, { status: str('denied') }]); assert.equal(view()?.standing, 'none', 'a refusal is not told: the button is back')
  assert.deepEqual(reads, [], 'nothing of the post is asked for by someone outside')
  say([subscription, { channelId: str('ch1') }])
  assert.equal(view()?.standing, 'subscriber'); await turn()
  assert.deepEqual(reads, [post]); assert.equal(view()?.text, '본문')
  say(); assert.equal(view()?.standing, 'none'); assert.equal(view()?.text, '', 'left again: nothing of the post stays on the card')
})

test('a deleted post: refused by the rules, told by its own record', async () => {
  for (const [record, gone] of [[true, true], [false, false]] as const) {
    const { cards, reads, say, view } = made({ read: async path => { if (path === post) throw new ReadFailure('permission'); return record ? { name: path, fields: {} } as unknown as FirestoreDocument : null } })
    cards.show([card()]); say([subscription, {}]); await turn(); await turn()
    assert.deepEqual(reads, [post, `${documents}/channels/ch1/deletedPosts/p1`])
    assert.equal(view()?.gone, gone)
  }
})

test('a line that dropped says nothing of the post', async () => {
  const { cards, reads, say, view } = made({ read: async () => { throw new ReadFailure('network') } })
  cards.show([card()]); say([subscription, {}]); await turn()
  assert.deepEqual([reads.length, view()?.gone, view()?.standing], [1, false, 'subscriber'])
  cards.resume(); await turn(); assert.equal(reads.length, 2, 'read again once the line is back')
})

test('a card this account sent: the listen, not the post', async () => {
  const { cards, reads, say } = made()
  cards.show([card({ own: true })]); say([subscription, {}]); await turn()
  assert.deepEqual(reads, [])
})

test('its own channel opens as a subscriber\'s does', async () => {
  const { cards, reads, view } = made({ owns: true })
  cards.show([card()]); await turn()
  assert.equal(view()?.standing, 'subscriber'); assert.deepEqual(reads, [post])
})

test('the answer to the button is on the card before the listen brings it', () => {
  const { cards, say, view } = made()
  cards.show([card()]); say(); cards.answered('ch1', 'requested'); assert.equal(view()?.standing, 'requested')
  cards.answered('ch1', 'subscriber'); assert.equal(view()?.standing, 'subscriber')
  cards.answered('other', 'subscriber')
})

test('one listen for a channel, kept while a card of it is on screen; scrolled back, the card is as it was', () => {
  const { cards, listens, log, say, view } = made()
  cards.show([card(), card({ postId: 'p2' }), card(), card({ own: true })])
  assert.equal(listens.length, 1); assert.equal(cards.snapshot?.length, 3)
  say([request, { status: str('pending') }])
  cards.show([card({ postId: 'p2' })]); assert.equal(listens[0]!.stopped, false)
  cards.show([]); assert.deepEqual([listens[0]!.stopped, log.closed, cards.snapshot], [true, 1, null])
  listens[0]!.events.snapshot(new Map()); cards.show([card()])
  assert.equal(view()?.standing, 'requested', 'what was known, and a new listen')
  assert.equal(listens.length, 2)
})

test('refused: the button is offered, and what was known stays', () => {
  const { cards, listens, view } = made()
  cards.show([card()]); listens[0]!.events.state('loading'); assert.equal(view()?.standing, 'unknown')
  listens[0]!.events.state('error'); assert.equal(view()?.standing, 'none')
})

test('a locked screen listens to nothing; unlocked, the cards on screen are listened to again', () => {
  const { cards, listens, view } = made()
  cards.show([card()]); cards.setLocked(true)
  assert.deepEqual([listens[0]!.stopped, cards.snapshot], [true, null])
  cards.setLocked(false); assert.equal(listens.length, 2); assert.equal(view()?.standing, 'unknown')
  cards.leaveWindow(); assert.equal(listens[1]!.stopped, true); assert.equal(cards.snapshot, null)
})

test('what the window may name', () => {
  assert.deepEqual(shownPostCards([card()]), [card()])
  for (const odd of [null, {}, [null], [card({ channelId: 'a/b' })], [card({ postId: '' })], [card({ photo: 'x'.repeat(3000) })], [{ ...card(), own: 'yes' }], Array.from({ length: 25 }, () => card())]) assert.throws(() => shownPostCards(odd))
})
