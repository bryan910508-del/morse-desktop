import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { contactsByPresence, presenceOrderKey, type PeerPresence } from '../../src/shared/presence'

// gaps-4 #10 (review 11-28 17:4x night 1): the contacts list is by name only, where tdesktop's contacts box opens by last
// seen and a top button turns it to names and back (peer_list_controllers.cpp:115-130 toggleSort, setSortMode :735-754;
// sortByOnline :794-806, re-sorted at most every 3 s as statuses change, kSortByOnlineThrottle :62). The rough values
// follow Telegram-Android's contacts (ContactsAdapter.java:118-163 sortOnlineContacts): exact times newest first, then
// «recently» · within a week · within a month, and the ones with no status last, each group keeping its name order.
// Desktop reads the copies the server already wrote for this viewer, presenceRedacted/{me} in one listen (the rules let a
// viewer read their whole node, reports/server/2026-11-28-desktop-gaps4-server.md §3-1); one with no copy goes after
// «a long time ago» (§3-2) — nothing new is asked of the server.

const now = 1_800_000_000

test('the order: online, then last seen newest first, recently, a week, a month, long ago, and no copy last', () => {
  const at = (s: PeerPresence['s'], t?: number): PeerPresence => (t === undefined ? { s } : { s, t })
  assert.ok(presenceOrderKey(at('online'), now) > presenceOrderKey(at('present', now - 10), now))
  assert.ok(presenceOrderKey(at('present', now - 10), now) > presenceOrderKey(at('present', now - 999), now))
  assert.ok(presenceOrderKey(at('present', 1), now) > presenceOrderKey(at('hidden'), now))
  assert.ok(presenceOrderKey(at('hidden'), now) > presenceOrderKey(at('lastWeek'), now))
  assert.ok(presenceOrderKey(at('lastWeek'), now) > presenceOrderKey(at('lastMonth'), now))
  assert.ok(presenceOrderKey(at('lastMonth'), now) > presenceOrderKey(at('longTimeAgo'), now))
  assert.ok(presenceOrderKey(at('longTimeAgo'), now) > presenceOrderKey(undefined, now))
  assert.equal(presenceOrderKey(at('none'), now), presenceOrderKey(undefined, now))
})

test('contacts sort by it and keep their name order within a group', () => {
  const items = ['가', '나', '다', '라', '마', '바'].map(uid => ({ uid }))
  const presence: Record<string, PeerPresence> = { 나: { s: 'lastWeek' }, 다: { s: 'present', t: now - 60 }, 라: { s: 'online' }, 바: { s: 'lastWeek' } }
  assert.deepEqual(contactsByPresence(items, presence, now).map(item => item.uid), ['라', '다', '나', '바', '가', '마'])
  assert.deepEqual(contactsByPresence(items, undefined, now).map(item => item.uid), ['가', '나', '다', '라', '마', '바'])
})

test('main listens to presenceRedacted/{me} once while the box sorts by it; the box opens by last seen and toggles', () => {
  const presence = readFileSync('src/main/accounts/presence.ts', 'utf8')
  assert.match(presence, /watchOrder\(on: boolean\): void \{/)
  assert.match(presence, /onValue\(ref\(database, `presenceRedacted\/\$\{this\.uid\}`\), snapshot => \{/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('contacts-presence-order', \(uid, on\) => \{/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /setContactsPresenceOrder: \(uid, on\) => ipcRenderer\.invoke\('morse:contacts-presence-order', uid, on\)/)
  const box = readFileSync('src/renderer/src/boxes/contacts-box.tsx', 'utf8')
  assert.match(box, /const \[byPresence, setByPresence\] = useState\(true\)/)
  assert.match(box, /void window\.morse\.setContactsPresenceOrder\(accountUid, byPresence\)/)
  assert.match(box, /const rows = byPresence \? contactsByPresence\(listed, sortPresence, Math\.floor\(Date\.now\(\) \/ 1000\)\) : listed/)
})
