import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { groupOnlineCount, groupOnlineLimit, groupOnlinePeers, groupStatusText, type PeerPresence } from '../../src/shared/presence'

// backlog #74 ② (review 11-27 21:4x): a group's header says «참여자 N명, M명 온라인», as tdesktop's does
// (info/profile/info_profile_status_label.cpp:39-62 ChatStatusText: members and online when 1 < online <= members;
// history/view/history_view_top_bar_widget.cpp updateOnlineDisplay: the viewer counted, shown when someone else is on).
// tdesktop counts only a group it reads whole — above chatSizeMax (mtproto/mtproto_config.h:17, 200) the count is 0
// (boxes/peers/edit_participants_box.cpp:1066-1072). Morse's bound is the watch cap, 48 (main accounts/presence.ts
// maxWatched; resolvePeerPresences takes 48 a call). Kept from #74 ① and reports/server/2026-11-27-group-member-presence.md:
//   1. «hidden» (Telegram's «recently») is never counted (§0 ①);
//   2. only the copy hidden for this viewer is read (presenceRedacted/{me}/{them}, §0 ②);
//   3. no more people are asked than the header needs, and none above the bound (§5 2).

const me = 'me'
const others = (count: number): string[] => Array.from({ length: count }, (_, index) => `u${index}`)

test('the header counts the other members of a group up to the bound, and nobody in a larger one', () => {
  assert.equal(groupOnlineLimit, 48)
  assert.deepEqual(groupOnlinePeers([me, 'a', 'b', 'a'], me), ['a', 'b'])
  assert.deepEqual(groupOnlinePeers([me, ...others(48)], me), others(48))
  assert.deepEqual(groupOnlinePeers([me, ...others(49)], me), [])
  assert.deepEqual(groupOnlinePeers(['', me], me), [])
})

test('only «online» is counted; the viewer is counted with them once someone else is on', () => {
  const presence: Record<string, PeerPresence> = { a: { s: 'online' }, b: { s: 'online' }, c: { s: 'present', t: 1_795_770_000 }, d: { s: 'lastWeek' }, e: { s: 'none' } }
  assert.equal(groupOnlineCount(['a', 'b', 'c', 'd', 'e', 'f'], presence), 3)
  assert.equal(groupOnlineCount(['a'], presence), 2)
  assert.equal(groupOnlineCount(['c', 'd'], presence), 0)
  // Someone not in the list (a member above the bound, or of another chat) is not counted.
  assert.equal(groupOnlineCount([], presence), 0)
})

test('«hidden» counts 0: members who share their last seen with contacts only never add to the number', () => {
  const presence: Record<string, PeerPresence> = { a: { s: 'hidden' }, b: { s: 'hidden' }, c: { s: 'hidden' } }
  assert.equal(groupOnlineCount(['a', 'b', 'c'], presence), 0)
  assert.equal(groupOnlineCount(['a', 'b', 'c'], null), 0)
  assert.equal(groupStatusText(4, groupOnlineCount(['a', 'b', 'c'], presence)), '참여자 4명')
})

test('the words: members alone until two are on, then members and online (ChatStatusText)', () => {
  assert.equal(groupStatusText(5, 0), '참여자 5명')
  assert.equal(groupStatusText(5, 1), '참여자 5명')
  assert.equal(groupStatusText(5, 2), '참여자 5명, 2명 온라인')
  assert.equal(groupStatusText(5, 5), '참여자 5명, 5명 온라인')
  assert.equal(groupStatusText(5, 6), '참여자 5명')
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, unknown>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, unknown>
  assert.deepEqual(en['{0}명 온라인'], { one: '{0} online', other: '{0} online' })
  assert.ok(ru['{0}명 온라인'])
})

test('main: the open group\'s members are its chat surface, again when the list changes who is in it', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  // 1-21 release review ⑦: the group's members are their own surface, watched after the others (b0121-review ⑦).
  assert.match(session, /this\.showChatPresence\(dialog\.summary\.id\)/)
  assert.match(session, /this\.presence\.setPeers\('group', group \? groupOnlinePeers\(summary\.participantUids, this\.profile\.uid, discussionOwner\(summary\)\) : \[\]\)/)
  assert.match(session, /if \(this\.selected && this\.presence\) this\.showChatPresence\(this\.selected\.dialog\.summary\.id\)/)
  // Still only the hidden copy is read.
  const presence = readFileSync('src/main/accounts/presence.ts', 'utf8')
  const reads = [...presence.matchAll(/onValue\(ref\(database, `([^`]+)`\)/g)].map(match => match[1])
  assert.ok(reads.every(path => !/^presence\/\$\{id\}/.test(path)), reads.join(' · '))
})

test('window: the chat header and the group info say members and online from the store\'s hidden copies', () => {
  const hook = readFileSync('src/renderer/src/app/presence.ts', 'utf8')
  assert.match(hook, /export function useGroupOnline\(accountUid: string, participantUids: readonly string\[\], excluded = '', chatId = ''\): number \{/, 'a discussion\'s owner left out (#74 ②4-1, group-online-owner)')
  assert.match(hook, /useDesktop\(snapshot => snapshot\?\.groupOnlineCounted \? groupOnlineCount\(peers, snapshot\.presence\) : 0\)/)
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /group \? groupStatusText\(dialog\.participantUids\.length, groupOnline\)/)
  assert.match(history, /const groupOnline = useGroupOnline\(accountUid, group && dialog \? dialog\.participantUids : noPeople, group && dialog \? discussionOwner\(dialog\) : '', group && dialog \? dialog\.id : ''\)/)
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(panel, /tr\('\{0\} · \{1\}', \[current\.discussion \? tr\('채널 토론방'\) : tr\('그룹', \[\], 'kind'\), groupStatusText\(members\.length, online\)\]\)/)
})

test('review 23:1x 2: a group with more than 48 others says its members alone, even with every one of them online', () => {
  const uids = [me, ...others(49)]
  const allOnline = Object.fromEntries(others(49).map(uid => [uid, { s: 'online' } as PeerPresence]))
  assert.equal(groupStatusText(uids.length, groupOnlineCount(groupOnlinePeers(uids, me), allOnline)), '참여자 50명')
  // At the bound the count is there.
  const bound = [me, ...others(48)]
  assert.equal(groupStatusText(bound.length, groupOnlineCount(groupOnlinePeers(bound, me), allOnline)), '참여자 49명, 49명 온라인')
  // Main asks for nobody of the larger group for its header (showChatPresence → groupOnlinePeers → []).
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /this\.presence\.setPeers\('group', group \? groupOnlinePeers\(summary\.participantUids, this\.profile\.uid, discussionOwner\(summary\)\) : \[\]\)/)
})
