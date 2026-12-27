import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { GroupLinkOffers } from '../../src/shared/group-add-privacy'

// Bundle 0315 security pass P2 (reports/desktop/2026-12-03-0315-bundle-security.md): main sent the group's link to any
// people the window named — anyone not a member, blocked people too. Now main sends only to those the server's own
// answer left out by their rule (privacyUids — which never holds the blocked) for that group, kept a while after the
// create or add, and each of them once.
test('O-1 only those the answer named for that group, for half an hour, once each', () => {
  const offers = new GroupLinkOffers()
  offers.remember('g1', ['a', 'b'], 0)
  assert.equal(offers.allows('g1', ['a'], 1000), true)
  assert.equal(offers.allows('g1', ['a', 'b'], 1000), true)
  assert.equal(offers.allows('g1', ['a', 'z'], 1000), false, 'someone the server did not name')
  assert.equal(offers.allows('g2', ['a'], 1000), false, 'another group')
  assert.equal(offers.allows('g1', ['a'], 31 * 60_000), false, 'too late')
  offers.spend('g1', ['a'])
  assert.equal(offers.allows('g1', ['a'], 2000), false, 'sent already')
  assert.equal(offers.allows('g1', ['b'], 2000), true)
  offers.remember('g1', [], 3000)
  assert.equal(offers.allows('g1', ['b'], 4000), true, 'an answer with none keeps what was offered')
})

test('O-2 wired: the create and the add remember; the send asks and spends', () => {
  const api = readFileSync('src/main/api/groups.ts', 'utf8')
  assert.equal((api.match(/this\.linkOffers\.remember\(request\.chatId, left\.privacy, Date\.now\(\)\)/g) ?? []).length, 2)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(!this\.groups\.linkOffers\.allows\(request\.chatId, request\.people\.map\(person => person\.uid\), Date\.now\(\)\)\) throw new Error/)
  assert.match(session, /this\.groups\.linkOffers\.spend\(request\.chatId, request\.people\.map\(person => person\.uid\)\)/)
})
