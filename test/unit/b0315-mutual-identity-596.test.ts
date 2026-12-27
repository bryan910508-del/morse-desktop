import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelSubscribersReader } from '../../src/main/accounts/channel-subscribers'
import { ContactsSession } from '../../src/main/accounts/contacts'
import { mutualProfilePath, publicProfilePath } from '../../src/main/accounts/peer-profiles'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'

// #596 (contracts/564-596-channel-identity.md, «덧»): a Morse ID and an introduction are for those who keep each other as contacts. From the servers of 2-02 both
// stand in a place only they may read; it is asked only where the public profile's ID is empty, and what cannot be read leaves what was known.
const me = 'me1', at = (seconds: number) => ({ seconds: String(seconds), nanos: 0 }), text = (value: string) => ({ stringValue: value })
const doc = (name: string, fields: Record<string, unknown>, version = 1): FirestoreDocument => ({ name, updateTime: at(version), createTime: at(1), fields }) as unknown as FirestoreDocument
const open = (uid: string, userId: string, bio: string, version = 1, more: Record<string, unknown> = {}): FirestoreDocument => doc(publicProfilePath(uid), { displayName: text(`이름 ${uid}`), userId: text(userId), bio: text(bio), ...more }, version)
const keepsMe = (uid: string): FirestoreDocument => doc(`${documents}/users/${uid}/contacts/${me}`, {}), kept = (uid: string): FirestoreDocument => doc(`${documents}/users/${me}/contacts/${uid}`, { displayName: text(`이름 ${uid}`) })
const rows = (...docs: FirestoreDocument[]): Map<string, FirestoreDocument> => new Map(docs.map(item => [item.name, item]))
const settle = async (): Promise<void> => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)) }
function session(places: Record<string, { userId: string; bio: string } | 'refused' | 'none'>, contactUids: string[]) {
  const targets: { paths: string[]; events: WatchEvents }[] = [], asked: string[] = []
  const reader = {
    watch(target: { documents?: { documents: string[] }; query?: { parent: string } }, _signal: AbortSignal, events: WatchEvents) { targets.push({ paths: target.documents?.documents ?? [`query:${target.query?.parent}`], events }); return () => {} },
    async getDocument(path: string) {
      const uid = path.split('/').at(-3)!, place = places[uid]; assert.equal(path, mutualProfilePath(uid)); asked.push(uid)
      if (!place || place === 'refused') throw new Error('PERMISSION_DENIED')
      return place === 'none' ? null : doc(path, { userId: text(place.userId), bio: text(place.bio) })
    }, close() {}
  } as unknown as FirestoreReader
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'i', appCheckToken: 'a', expiresAt: Date.now() + 60000 }) }
  const contacts = new ContactsSession(me, auth, () => {}, (async (command: { kind: string }) => command.kind === 'contact-details' ? { nickname: '', note: '', version: '' } : []) as never, () => {}, () => reader)
  contacts.connection(true)
  targets.find(target => target.paths[0] === `query:${documents}/users/${me}`)!.events.snapshot(rows(...contactUids.map(kept)))
  const people = targets.find(target => target.paths.includes(publicProfilePath(contactUids[0]!)))!
  return { contacts, targets, places, asked, people, idOf: (uid: string) => contacts.snapshot.items.find(item => item.uid === uid)!.userId }
}

test('while the public profile holds the ID nothing more is read; empty, it is read for one’s own contacts who keep this account', async () => {
  const { asked, people, idOf, contacts } = session({ a: { userId: 'mina', bio: '안녕' }, b: { userId: 'x', bio: 'x' }, c: { userId: 'x', bio: 'x' }, d: { userId: 'x', bio: 'x' } }, ['a', 'b', 'c', 'd'])
  people.events.snapshot(rows(open('a', 'mina', '안녕'), keepsMe('a'), open('b', 'jiho', ''), open('c', 'sup', '', 1, { official: text('support') }), keepsMe('c'))); await settle()
  assert.deepEqual(asked, [], 'nothing more until the day it is emptied'); assert.equal(idOf('a'), 'mina')
  people.events.snapshot(rows(open('a', '', '', 2), keepsMe('a'), open('b', '', '', 2), open('c', '', '', 2, { official: text('support') }), keepsMe('c'), open('d', '', '', 2, { accountDeleted: { booleanValue: true } }), keepsMe('d'))); await settle()
  assert.deepEqual(asked, ['a'], 'not of one who does not keep this account, nor an official one, nor a deleted one'); assert.equal(idOf('a'), 'mina'); assert.equal(contacts.shownId('a'), 'mina'); assert.equal(contacts.shownId('b'), '')
  people.events.snapshot(rows(open('a', '', '', 2), keepsMe('a'))); await settle(); assert.deepEqual(asked, ['a'], 'the same answer again is not asked again')
  await contacts.close()
})

test('refused, missing or cut off, the ID known before stays, and the next answer asks again', async () => {
  for (const place of ['refused', 'none'] as const) {
    const s = session({ a: place }, ['a'])
    s.people.events.snapshot(rows(open('a', 'mina', '안녕'), keepsMe('a'))); await settle(); s.people.events.snapshot(rows(open('a', '', '', 2), keepsMe('a'))); await settle()
    assert.deepEqual(s.asked, ['a'], place); assert.equal(s.idOf('a'), 'mina', place)
    s.places.a = { userId: 'mina2', bio: '' }; s.people.events.snapshot(rows(open('a', '', '', 3), keepsMe('a'))); await settle(); assert.equal(s.idOf('a'), 'mina2', place)
    s.people.events.snapshot(rows(open('a', '', '', 3))); await settle(); assert.equal(s.contacts.shownId('a'), '', 'no longer kept by them: not shown'); await s.contacts.close()
  }
})

test('an open profile shows both words from the one place, and one opened later is read anew', async () => {
  const s = session({ a: { userId: 'mina', bio: '새 소개' } }, ['a'])
  s.people.events.snapshot(rows(open('a', '', '', 2), keepsMe('a'))); await settle(); assert.deepEqual(s.asked, ['a'])
  const shown = async (id: string): Promise<string[]> => {
    s.contacts.open('a', id); s.targets.at(-1)!.events.snapshot(rows(open('a', '', '', 2), keepsMe('a'))); await settle()
    const value = s.contacts.snapshot.profile!; return [value.userId, value.bio, value.visibility]
  }
  assert.deepEqual(await shown('r1'), ['mina', '새 소개', 'visible']); assert.equal(s.contacts.copyId('r1'), '@mina')
  s.places.a = { userId: 'mina', bio: '' }; s.contacts.closeProfile('r1'); assert.deepEqual(await shown('r2'), ['mina', '', 'visible'], 'an introduction taken away since')
  s.places.a = 'refused'; s.contacts.closeProfile('r2'); assert.deepEqual(await shown('r3'), ['mina', '', 'visible']); assert.deepEqual(s.asked, ['a', 'a', 'a', 'a']); await s.contacts.close()
})

test('a channel’s lists fill a friend’s emptied ID from the contacts; a name is never the ID', () => {
  const reader = new ChannelSubscribersReader(me, { signal: new AbortController().signal } as never, () => ({ doc: doc('c', { ownerId: text(me) }), reader: null as never }), () => {})
  Object.assign(reader, { idShown: (uid: string) => uid !== 'z', idOf: (uid: string) => uid === 'a' ? 'mina' : '', value: { channelId: 'c', status: 'ready', message: '', rows: [['a', ''], ['b', 'kept'], ['z', 'secret']].map(([uid, handle]) => ({ uid, handle, name: 'n', subscribed: null })) } })
  assert.deepEqual(reader.snapshot!.rows.map(row => row.handle), ['mina', 'kept', '••••••'])
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /this\.channels\.subscribers\.idOf = this\.channels\.joinRequests\.idOf = uid => this\.contacts\.shownId\(uid\)/)
  assert.match(session, /\(typeof user\.displayName === 'string' && user\.displayName\.trim\(\)\) \|\| 'Morse'/)
  assert.match(readFileSync('src/main/api/account-tools.ts', 'utf8'), /displayName: text\(f\.displayName\) \|\| tr\('알 수 없는 사용자'\)/)
})
