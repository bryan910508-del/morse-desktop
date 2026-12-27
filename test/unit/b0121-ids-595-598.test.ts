import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { contactMatches, peerSearchWords, peopleWithoutRows, wordsMatch } from '../../src/shared/dialog-search'
import { ChannelJoinRequestsReader } from '../../src/main/accounts/channel-join-requests'
import { ChannelSubscribersReader } from '../../src/main/accounts/channel-subscribers'
import { ContactsSession } from '../../src/main/accounts/contacts'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// The review 12-23: a person's @id is for friends who have each other as a contact (the app's own words). #598: a channel's
// subscribers and join requests showed everyone's; #595: a search found a masked one by a part of it, so it could be read
// out letter by letter (iOS 428c08204 MorseShownUserId). And the channel post box's video had no picture of its own.
const source = (path: string): string => readFileSync(path, 'utf8')
const id = 'k7mzq2xa'

test('#595 a masked id is found by the whole of it only; a shown one by any part', () => {
  const masked = { displayName: '엄마', originalName: '김영희', userId: id }, shown = { ...masked, idShown: true }
  for (const query of ['엄마', '영희', id, `@${id}`, 'K7MZQ2XA', ` @${id} `, '']) assert.equal(contactMatches(masked, query), true, query)
  for (const query of ['k7mz', '@k7', 'q2xa', '@', id.slice(0, 7), `${id}x`]) assert.equal(contactMatches(masked, query), false, query)
  for (const query of ['k7mz', '@k7', 'q2xa']) assert.equal(contactMatches(shown, query), true, query)
  assert.deepEqual(peerSearchWords('엄마', masked, 'k7mz'), ['엄마', '김영희'])
})

test('#595 the chat list\'s people without a row go by the same rule', () => {
  const ask = (query: string, idShown?: boolean) => peopleWithoutRows({ matches: title => wordsMatch(title, query), query, listedPeers: new Set(), pendingPeers: new Set(), unlisted: [], self: 'me',
    contacts: [{ uid: 'mom', name: '엄마', userId: id, idShown }] }).length
  assert.deepEqual([ask('k7mz'), ask(id), ask('k7mz', true)], [0, 1, 1])
})

test('#595 #598 whose id is shown: a contact who keeps this account too, and no official account', () => {
  const shows = (contact: boolean, profile: unknown) => (ContactsSession.prototype as unknown as { showsId(this: unknown, uid: string): boolean }).showsId.call({ has: () => contact, profileNames: { profile: () => profile } }, 'u')
  assert.equal(shows(true, { mutual: true, official: null }), true)
  assert.equal(shows(true, { mutual: false, official: null }), false)
  assert.equal(shows(false, { mutual: true, official: null }), false)
  assert.equal(shows(true, { mutual: true, official: 'support' }), false)
  assert.equal(shows(true, null), false, 'not known yet')
  // The list is put in order before it is told ready (a reconnect, with the profiles known): the ids shown are shown then too.
  const list = { names: 0, status: 'loading', closed: false, locked: false, items: new Map([['u', { uid: 'u', displayName: '지수' }]]), labels: new Map(), ordered: [] as { idShown?: boolean }[],
    profileNames: { name: () => '지수', userId: () => id, profile: () => ({ mutual: true, official: null }) }, has: () => false }
  Object.setPrototypeOf(list, ContactsSession.prototype); (list as unknown as { order(): void }).order()
  assert.equal(list.ordered[0]?.idShown, true)
})

test('#598 a subscriber and someone asking to join show their id only when it may be', () => {
  for (const [Reader, collection] of [[ChannelSubscribersReader, 'subscribers'], [ChannelJoinRequestsReader, 'joinRequests']] as const) {
    let answer: (rows: Map<string, FirestoreDocument>) => void = () => {}
    const reader = { watch: (_target: unknown, _signal: unknown, events: { snapshot: typeof answer }) => { answer = events.snapshot; return () => {} } }
    const channel = { name: `${documents}/channels/c1`, updateTime: '2026-12-23T00:00:00Z', fields: { ownerId: { stringValue: 'me' }, isPublic: { booleanValue: false } } }
    const list = new Reader('me', { signal: new AbortController().signal } as never, () => ({ doc: channel, reader }) as never, () => {})
    list.idShown = uid => uid === 'friend'
    list.open({ requestId: 'r1', channelId: 'c1' })
    const row = (uid: string): [string, FirestoreDocument] => { const name = `${documents}/channels/c1/${collection}/${uid}`
      return [name, { name, updateTime: '2026-12-23T00:00:00Z', fields: { status: { stringValue: 'pending' }, displayName: { stringValue: uid }, userId: { stringValue: id }, requestedAt: { timestampValue: '2026-12-23T00:00:00Z' }, subscribedAt: { timestampValue: '2026-12-23T00:00:00Z' } } } as unknown as FirestoreDocument] }
    answer(new Map([row('friend'), row('stranger')]))
    const handles = Object.fromEntries((list.snapshot?.rows ?? []).map(item => [item.uid, item.handle]))
    assert.deepEqual(handles, { friend: id, stranger: '••••••' }, collection)
  }
})

test('#595 #598 the wiring', () => {
  const session = source('src/main/accounts/session.ts')
  assert.match(session, /this\.channels\.subscribers\.idShown = this\.channels\.joinRequests\.idShown = uid => this\.contacts\.showsId\(uid\)/)
  assert.match(session, /handle: uid === this\.profile\.uid \|\| this\.contacts\.showsId\(uid\) \? userId \|\| this\.contacts\.shownId\(uid\) : '••••••'/) // #596: the ID from its own place where the copy is empty
  assert.match(source('src/renderer/src/dialogs/dialogs-widget.tsx'), /peerSearchWords\(dialog\.title, directContact\(dialog\), query\)/)
  const likers = source('src/renderer/src/channels/post-likers-box.tsx')
  assert.doesNotMatch(likers, /searchFold\(item\.handle\)/); assert.match(likers, /contactMatches\(/)
})

test('a post\'s video shows its picture in the post box: a data: address, which the window may draw', () => {
  const policy = source('src/renderer/index.html').match(/img-src ([^;]*);/)![1]!
  assert.doesNotMatch(policy, /blob:/)
  const make = source('src/renderer/src/channels/channel-post-video.ts')
  assert.doesNotMatch(make, /createObjectURL/)
  assert.match(make, /readAsDataURL/)
  assert.doesNotMatch(source('src/renderer/src/channels/channel-section.tsx'), /revokeObjectURL/)
})
