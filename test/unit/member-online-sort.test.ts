import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { memberSortValue, presenceTargets, sortMembersByPresence, type PeerPresence } from '../../src/shared/presence'

// backlog #74 ① · ③ (review 11-29 14:3x — 2-18; contract contracts/group-presence-next.md §3 · §5 · §7 vectors 1-3, 6, 7;
// decided: no owner pinned, bound 48).
// ① A group's members, online first: the viewer on top (TI PeerInfoMembers.swift:111-132), then tdesktop's
//    SortByOnlineValue (data_peer_values.cpp:460-476) from the hidden copy alone — online now, a last seen its time,
//    «hidden» (Telegram's recently) three days back, last week seven, last month thirty, else 0; ties keep the list's own
//    order. Only while every other member is known (48 or fewer; TI sorts 50 or fewer :174-178, tdesktop and TA up to
//    chatSizeMax). Again one second after a change (edit_participants_box.cpp:56 kSortByOnlineDelay).
// ③ The 48 places split in two: what is open (a chat, the share box, a profile, member rows) keeps 48, the lists
//    (chat rows, contacts) keep 48 of their own, so a big group's room no longer takes the list rows' online dots.
const now = Date.UTC(2026, 11, 1, 12) / 1000, day = 86400
const p = (s: PeerPresence['s'], t?: number): PeerPresence => (t === undefined ? { s } : { s, t })

test('the sort value is what the row already says', () => {
  assert.equal(memberSortValue(p('online'), now), now)
  assert.equal(memberSortValue(p('present', now - 3600), now), now - 3600)
  assert.equal(memberSortValue(p('hidden'), now), now - 3 * day)
  assert.equal(memberSortValue(p('lastWeek'), now), now - 7 * day)
  assert.equal(memberSortValue(p('lastMonth'), now), now - 30 * day)
  for (const value of [p('longTimeAgo'), p('none'), null, undefined]) assert.equal(memberSortValue(value, now), 0)
})

test('vector 1: the viewer, then online, then by the time each row says; ties keep the list\'s order', () => {
  const rows = ['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a', 'me'].map(uid => ({ uid }))
  const presence: Record<string, PeerPresence> = { me: p('online'), a: p('online'), b: p('present', now - 3600), c: p('hidden'),
    d: p('present', now - 5 * day), e: p('lastWeek'), f: p('none'), h: p('lastMonth') }
  assert.deepEqual(sortMembersByPresence(rows, 'me', presence, now).map(row => row.uid), ['me', 'a', 'b', 'c', 'd', 'e', 'h', 'g', 'f'])
  // vector 2: someone hidden stays three days back whatever they are doing.
  assert.equal(memberSortValue(presence.c, now), now - 3 * day)
})

test('vector 3: with more than 48 others nothing moves; vector 6: a discussion\'s owner sorts as unknown', () => {
  const big = [{ uid: 'me' }, ...Array.from({ length: 49 }, (_, i) => ({ uid: `u${i}` }))]
  const all = Object.fromEntries(big.map(row => [row.uid, p('online')]))
  assert.deepEqual(sortMembersByPresence([...big].reverse(), 'me', all, now).map(row => row.uid), [...big].reverse().map(row => row.uid))
  const rows = [{ uid: 'own' }, { uid: 'x' }, { uid: 'me' }]
  assert.deepEqual(sortMembersByPresence(rows, 'me', { own: p('online'), x: p('lastMonth') }, now, 'own').map(row => row.uid), ['me', 'x', 'own'])
  // The owner is not counted against the bound: 48 others besides the owner still sort.
  const bound = [{ uid: 'own' }, ...Array.from({ length: 48 }, (_, i) => ({ uid: `v${i}` })), { uid: 'me' }]
  assert.equal(sortMembersByPresence(bound, 'me', {}, now, 'own')[0]!.uid, 'me')
})

test('vector 7: the lists keep their own 48 while something open takes 48; one person is watched once', () => {
  const people = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i}`)
  const targets = presenceTargets([people('g', 48)], [people('l', 48)])
  assert.equal(targets.length, 96)
  assert.ok(people('l', 48).every(id => targets.includes(id)), 'no list row loses its place to the group')
  const shared = presenceTargets([['a', 'b']], [['b', 'c']])
  assert.deepEqual(shared, ['a', 'b', 'c'])
  assert.equal(presenceTargets([people('g', 60)], []).length, 48, 'each side keeps its own cap')
  assert.equal(presenceTargets([], [people('l', 60)]).length, 48)
})

test('wired: the member list draws the sorted rows, again a second after a change; main watches by the two sides', () => {
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(panel, /const sorted = useMembersByPresence\(accountUid, memberRows, discussionOwner\(dialog\)\)/)
  // P2 gaps-7 ★2: the sorted list goes through the member search (all of it while the search is empty).
  assert.match(panel, /\{membersMatching\((?:sorted|shown), memberQuery\)\.map\(member => <(?:button|div) key=\{member\.uid\}/)
  const hook = readFileSync('src/renderer/src/app/presence.ts', 'utf8')
  assert.match(hook, /export function useMembersByPresence</)
  // One pending sort, not pushed back by further changes (tdesktop sortDelayed :1059-1063).
  assert.match(hook, /timer\.current = setTimeout\(\(\) => \{ timer\.current = null; setShown\(latest\.current\) \}, memberSortDelayMs\)/)
  assert.match(readFileSync('src/shared/presence.ts', 'utf8'), /export const memberSortDelayMs = 1000/)
  const main = readFileSync('src/main/accounts/presence.ts', 'utf8')
  assert.match(main, /const listSurfaces = new Set<PresenceSurface>\(\['dialogs', 'contacts'\]\)/)
  // 1-21 release review ⑦: the group's members fill the open side's places (watchTargets); the lists keep theirs.
  assert.match(main, /return \{ target: presenceTargets\(\[openSide\], side\(true\), max\), groupCounted \}/)
})
