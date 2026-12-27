import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PeerProfiles } from '../../src/main/accounts/peer-profiles'
import { registerUserpicCache, UserpicCache } from '../../src/main/accounts/userpic-cache'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'

// #173 preview lock, corrected (review 12-03 14:5x; contracts/message-privacy.md 덧 14:4x): the server judges whether
// the person keeps ME as a contact, so «they are in my contacts» does not mean the 1:1 may start. canStartDirect is
// skipped only when the two are surely mutual contacts — in my contacts AND their read answered that they keep me; a
// one-sided contact, a person not answered yet or a refused read is asked (Android 56c0b199 · iOS from the start).
const me = 'me1'
const profile = (uid: string): FirestoreDocument => ({ name: `${documents}/publicProfiles/${uid}`, updateTime: { seconds: '1', nanos: 0 }, fields: { displayName: { stringValue: '이름' } } } as unknown as FirestoreDocument)
const keepsMe = (uid: string): FirestoreDocument => ({ name: `${documents}/users/${uid}/contacts/${me}`, fields: {} } as unknown as FirestoreDocument)
const rows = (...docs: FirestoreDocument[]): Map<string, FirestoreDocument> => new Map(docs.map(doc => [doc.name, doc]))
function setup(contacts: Set<string>) {
  const targets: { events: WatchEvents }[] = []
  const reader = { watch(_t: unknown, _s: AbortSignal, events: WatchEvents) { targets.push({ events }); return () => {} } } as unknown as FirestoreReader
  const auth = { signal: new AbortController().signal } as unknown as { signal: AbortSignal }
  registerUserpicCache(auth, new UserpicCache(async <T,>(): Promise<T> => null as T))
  const profiles = new PeerProfiles(me, auth, auth.signal, () => {}, undefined, 'contacts', uid => contacts.has(uid))
  return { profiles, reader, targets }
}

test('M-1 mutual only when in my contacts and their read answered that they keep me', () => {
  const contacts = new Set(['a', 'b'])
  const { profiles, reader, targets } = setup(contacts)
  profiles.bind(reader, ['a', 'b'])
  assert.equal(profiles.mutual('a'), false, 'not answered yet = not sure')
  targets[0]!.events.snapshot(rows(profile('a'), keepsMe('a'), profile('b')))
  assert.equal(profiles.mutual('a'), true, 'they keep me: mutual')
  assert.equal(profiles.mutual('b'), false, 'one-sided: I keep them, they do not keep me')
  contacts.delete('a')
  assert.equal(profiles.mutual('a'), false, 'out of my contacts again')
  assert.equal(profiles.mutual('nobody'), false)
})

test('M-2 a refused read is not sure', () => {
  const { profiles, reader, targets } = setup(new Set(['a']))
  profiles.bind(reader, ['a'])
  targets[0]!.events.snapshot(rows(profile('a'), keepsMe('a')))
  assert.equal(profiles.mutual('a'), true)
  targets[0]!.events.state('error', { code: 7 } as never)
  assert.equal(profiles.mutual('a'), false)
})

test('M-3 wired: the contacts answer «mutual» from their own read, and directStart skips the ask only then', () => {
  const contacts = readFileSync('src/main/accounts/contacts.ts', 'utf8')
  assert.match(contacts, /mutual\(uid: string\): boolean \{ return this\.has\(uid\) && this\.profileNames\.mutual\(uid\) \}/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(!peerUid \|\| this\.contacts\.mutual\(peerUid\)\) return 'open'/)
  assert.doesNotMatch(session, /this\.contacts\.has\(peerUid\)\) return 'open'/)
})
