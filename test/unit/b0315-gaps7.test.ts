import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as sections from '../../src/renderer/src/info/media-sections'
import * as memberSearch from '../../src/renderer/src/info/member-search'

// P2 gaps-7 (reports/desktop/2026-12-05-p2-gaps-7.md, review 12-05 14:34 ⓒ «정함(권장)») @42f8a36d4:
// ★1 a member row opens that person's profile, the right button its menu (ParticipantsBoxController::rowClicked, Role::Profile
//    → showPeerInfo, edit_participants_box.cpp:1911-1945; rowContextMenu :1993-2058) — a row with no profile keeps the menu.
// ★2 from 20 members a search over the member list (info_profile_members.cpp:40 kEnableSearchMembersAfterCount · :233-240).
// ★3 shared media in sections: media, files and voice by month, links by day (Provider::sectionTitle,
//    info_media_provider.cpp:147-160).
const mod = (value: unknown) => value as Record<string, unknown>

test('G7-1 member search shows from 20 members and keeps the names that hold the words', () => {
  const shown = mod(memberSearch).memberSearchShown as ((count: number) => boolean) | undefined
  const matching = mod(memberSearch).membersMatching as (<T extends { displayName: string }>(members: readonly T[], query: string) => T[]) | undefined
  assert.equal(typeof shown, 'function', 'member-search.ts memberSearchShown'); assert.equal(typeof matching, 'function')
  assert.equal(shown!(19), false); assert.equal(shown!(20), true)
  const members = [{ displayName: 'Kim Minsu' }, { displayName: '김영희' }, { displayName: 'ＡＢＣ Lee' }]
  assert.deepEqual(matching!(members, '  ').map(m => m.displayName), members.map(m => m.displayName), 'an empty query keeps all')
  assert.deepEqual(matching!(members, 'minsu').map(m => m.displayName), ['Kim Minsu'], 'any case')
  assert.deepEqual(matching!(members, '영희').map(m => m.displayName), ['김영희'])
  assert.deepEqual(matching!(members, 'abc').map(m => m.displayName), ['ＡＢＣ Lee'], 'full-width letters as their plain form')
})

test('G7-2 the group info: a row opens the profile, the right button the menu, the search over 20', () => {
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(panel, /const profileOf = \(member: ParticipantSummary\): boolean => !member\.withdrawn && !current\.discussion && member\.uid !== accountUid && !member\.self/)
  assert.match(panel, /onClick=\{event => \{ if \(profileOf\(member\)\) controller\.openPersonInfo\(member\.uid, member\.displayName\); else openMember\(member, pointFor\(event, event\.currentTarget\)\) \}\}/)
  assert.match(panel, /onContextMenu=\{event => \{ event\.preventDefault\(\); openMember\(member, pointFor\(event, event\.currentTarget\)\) \}\}/)
  assert.match(panel, /\{memberSearchShown\(members\.length\) && /)
  assert.match(panel, /membersMatching\((?:sorted|shown), memberQuery\)\.map\(member =>/)
})

test('G7-3 shared media sections: by month for media · files · voice, by day for links, in the list\'s order', () => {
  const kindFor = mod(sections).sectionKindFor as ((filter: string) => 'month' | 'day') | undefined
  const sectionsOf = mod(sections).sectionsOf as (<T>(items: readonly T[], time: (item: T) => number, kind: 'month' | 'day') => { key: string; at: number; items: T[] }[]) | undefined
  assert.equal(typeof kindFor, 'function', 'media-sections.ts sectionKindFor'); assert.equal(typeof sectionsOf, 'function')
  assert.equal(kindFor!('media'), 'month'); assert.equal(kindFor!('files'), 'month'); assert.equal(kindFor!('voice'), 'month'); assert.equal(kindFor!('links'), 'day')
  const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime()
  const items = [at(2026, 11, 30), at(2026, 11, 2), at(2026, 10, 31, 23), at(2026, 10, 31, 1), at(2025, 10, 31)]
  const byMonth = sectionsOf!(items, item => item, 'month')
  assert.deepEqual(byMonth.map(s => s.items.length), [2, 2, 1], 'November, October, last year\'s October')
  assert.equal(byMonth[0]!.at, items[0])
  const byDay = sectionsOf!(items, item => item, 'day')
  assert.deepEqual(byDay.map(s => s.items.length), [1, 1, 2, 1])
  assert.deepEqual(sectionsOf!([], item => item as number, 'month'), [])
})

test('G7-4 every list of the shared media shows its section titles', () => {
  const media = readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8')
  assert.match(media, /const parts = sectionsOf\(hits\.map\(\(hit, hitIndex\) => \(\{ hit, hitIndex \}\)\), item => positionMilliseconds\(item\.hit\.position\), sectionKindFor\(filter\)\)/)
  assert.match(media, /<div className="shared-media-section">\{sectionTitle\(sectionKindFor\(filter\), part\.at\)\}<\/div>/)
  for (const filter of ['media', 'files', 'voice', 'links']) assert.match(media, new RegExp(`\\{filter === '${filter}' && parts\\.map\\(section =>`), filter)
})
