import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { countsOnline, presenceText, type PeerPresence } from '../../src/shared/presence'

// backlog #74 ① (review 11-27 21:1x): a group's member rows say each member's last seen under the name, as tdesktop's
// peer list does (boxes/peer_list_box.cpp:717-737 PeerListRow::refreshStatus: Data::OnlineText, the active colour
// while OnlineTextActive). Server check reports/server/2026-11-27-group-member-presence.md: the app gets only the copy
// the server hid for each viewer (presenceRedacted/{me}/{them}), so the members' privacy settings hold. Kept:
//   1. «hidden» (Telegram's «recently») is never drawn as online and never counted as online (§0 ①);
//   2. the raw presence/{uid} of another person is never read (§0 ②);
//   3. only the rows on screen are asked (§5 2 — each ask writes a viewer entry on the server).

test('only «online» is online: «hidden» and every other value neither draw nor count as online', () => {
  const values: PeerPresence[] = [{ s: 'hidden' }, { s: 'present', t: 1_795_770_000 }, { s: 'lastWeek' }, { s: 'lastMonth' }, { s: 'longTimeAgo' }, { s: 'none' }]
  for (const value of values) {
    assert.equal(countsOnline(value), false, value.s)
    assert.equal(presenceText(value, 1_795_770_100_000)?.online ?? false, false, value.s)
  }
  assert.equal(countsOnline(undefined), false)
  assert.equal(countsOnline(null), false)
  assert.equal(countsOnline({ s: 'online' }), true)
  assert.equal(presenceText({ s: 'online' })?.online, true)
  assert.equal(presenceText({ s: 'hidden' })?.text, '최근에 접속함')
})

test('the member rows on screen are a presence surface of their own, after the open chat and profile', () => {
  const presence = readFileSync('src/main/accounts/presence.ts', 'utf8')
  assert.match(presence, /export type PresenceSurface = 'chat' \| 'profile' \| 'members' \| 'dialogs' \| 'contacts' \| 'share'/)
  assert.match(presence, /const surfaceOrder: PresenceSurface\[\] = \['share', 'chat', 'profile', 'members', 'dialogs', 'contacts'\]/, 'the share box over the chat first (#74 ③ 관찰 3)')
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /if \(surface === 'members'\) session\.presence\.setPeers\('members', list\)/)
  // Let go even when the account is no longer the active one (the panel closes after a switch).
  assert.match(main, /if \(surface === 'members' && !list\.length\) accounts\.all\.find\(session => session\.profile\.uid === id\)\?\.presence\.setPeers\('members', \[\]\)/)
})

test('another person\'s presence is read only from the copy hidden for this viewer, never from presence/{uid}', () => {
  const presence = readFileSync('src/main/accounts/presence.ts', 'utf8')
  const reads = [...presence.matchAll(/onValue\(ref\(database, `([^`]+)`\)/g)].map(match => match[1])
  assert.ok(reads.includes('presenceRedacted/${this.uid}/${id}'), reads.join(' · '))
  assert.ok(reads.every(path => !/^presence\/\$\{id\}/.test(path)), reads.join(' · '))
})

test('the info panel: each member row on screen says its last seen, «online» in the active colour; the rows asked are the rows on screen', () => {
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(panel, /function MemberStatus\(\{ uid \}: \{ uid: string \}\) \{\s*const presence = usePresence\(uid\)/)
  assert.match(panel, /<small className=\{`ellipsis\$\{presence\.online \? ' online' : ''\}`\}>\{presence\.text\}<\/small>/)
  assert.match(panel, /member\.withdrawn \? <small>\{tr\('탈퇴한 계정'\)\}<\/small> : member\.self \? <small>\{tr\('나'\)\}<\/small> : <MemberStatus uid=\{member\.uid\} \/>/)
  assert.match(panel, /useOfficialMarks\(accountUid, 'members', useRowsOnScreen\(memberList, memberRows\)\)/)
  const css = readFileSync('src/renderer/src/styles/window.css', 'utf8')
  assert.match(css, /\.member-row-text small\.online/)
})
