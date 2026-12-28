import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { peerSearchWords, peopleWithoutRows } from '../../src/shared/dialog-search'
import { decodePeerProfile } from '../../src/main/accounts/peer-profiles'
import { searchFold } from '../../src/shared/search'

// P2 gaps 11-27 second round ⑥ (review 18:3x): the chat list's search finds a person by the name this account saved,
// by the person's own name and by their Morse ID, as tdesktop indexes a user under its name, its own name when this
// account renamed it (nameOrPhone) and its username (data/data_peer.cpp:1081-1103 PeerData::fillNames). The Morse ID is
// the public profile's userId (syncMorsePublicProfile).
const matcher = (query: string) => { const needle = searchFold(query); return (value: string): boolean => searchFold(value).includes(needle) }

test('the words a person is found by: the row\'s name, their own name, their ID with and without @', () => {
  assert.deepEqual(peerSearchWords('엄마', { originalName: '김영희', userId: 'k7mzq2xa', idShown: true }, ''), ['엄마', '김영희', 'k7mzq2xa', '@k7mzq2xa'])
  assert.deepEqual(peerSearchWords('엄마', { originalName: '엄마' }, ''), ['엄마'], 'the same name once')
  assert.deepEqual(peerSearchWords('엄마', undefined, ''), ['엄마'])
  const words = peerSearchWords('엄마', { originalName: '김영희', userId: 'k7mzq2xa', idShown: true }, '')
  for (const query of ['엄마', '영희', 'k7mz', '@k7mzq', 'K7MZ']) assert.ok(words.some(matcher(query)), query)
  assert.ok(!words.some(matcher('철수')))
})

test('a contact with no chat row is found the same way', () => {
  const base = { query: '', listedPeers: new Set<string>(), pendingPeers: new Set<string>(), unlisted: [], self: 'me' }
  const contacts = [{ uid: 'mom', name: '엄마', originalName: '김영희', userId: 'k7mzq2xa', idShown: true }]
  assert.deepEqual(peopleWithoutRows({ ...base, matches: matcher('영희'), contacts }).map(person => person.uid), ['mom'])
  assert.deepEqual(peopleWithoutRows({ ...base, matches: matcher('@k7mz'), contacts }).map(person => person.title), ['엄마'], 'shown by the saved name')
  assert.deepEqual(peopleWithoutRows({ ...base, matches: matcher('철수'), contacts }), [])
})

test('the public profile gives the person\'s ID', () => {
  const doc = { name: 'x', fields: { displayName: { stringValue: '김영희' }, userId: { stringValue: 'k7mzq2xa' } } }
  assert.equal(decodePeerProfile(doc as never, true)?.userId, 'k7mzq2xa')
  assert.equal(decodePeerProfile({ name: 'x', fields: { displayName: { stringValue: '김영희' } } } as never, true)?.userId, '')
})

test('the wiring: the contacts carry the ID, and a 1:1 row is matched by its person\'s words', () => {
  const contacts = readFileSync('src/main/accounts/contacts.ts', 'utf8')
  assert.match(contacts, /userId: this\.profileNames\.userId\(item\.uid\)/)
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /if \(!\(dialog\.id === savedId \? savedNames\(dialog\.title\) : peerSearchWords\(dialog\.title, directContact\(dialog\), query\)\)\.some\(matches\)\) continue/)
  assert.match(widget, /contacts: contactItems\.map\(item => \(\{ uid: item\.uid, name: item\.displayName, originalName: item\.originalName, userId: item\.userId, idShown: item\.idShown, official: item\.official \}\)\)/)
})
