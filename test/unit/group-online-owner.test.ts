import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { discussionOwner, groupOnlineCount, groupOnlinePeers, groupStatusText, type PeerPresence } from '../../src/shared/presence'

// backlog #74 ②4-1 (contract contracts/group-presence-next.md §4-1 · §7 vector 6, review 11-29 14:3x — 2-04): a channel's
// discussion draws its owner as the channel (the server writes the room's createdBy = the channel's owner), so the owner's
// own presence is not counted — as iOS (MorseGroupOnline.roomPeers `excluding`, 08b54091) and Android (GroupOnline.peers,
// 529908ce) do. Above 48 others the header still says the members alone (§4-1; tdesktop chatSizeMax, top bar :1975-1997).
const me = 'me', owner = 'own'
const others = (count: number): string[] => Array.from({ length: count }, (_, index) => `u${index}`)
const online: PeerPresence = { s: 'online' }

test('a discussion\'s owner is the room\'s createdBy; a plain group, a 1:1 have none', () => {
  assert.equal(discussionOwner({ id: 'g1', kind: 'group', discussion: true, createdBy: owner }), owner)
  assert.equal(discussionOwner({ id: 'channel_discuss_c1', kind: 'group', createdBy: owner }), owner)
  assert.equal(discussionOwner({ id: 'g2', kind: 'group', createdBy: owner }), '')
  assert.equal(discussionOwner({ id: 'd1', kind: 'direct', discussion: true, createdBy: owner }), '')
  assert.equal(discussionOwner({ id: 'channel_discuss_c2', kind: 'group' }), '')
})

test('the owner is neither asked nor counted, nor counted against the bound', () => {
  assert.deepEqual(groupOnlinePeers([me, owner, 'a'], me, owner), ['a'])
  assert.deepEqual(groupOnlinePeers([me, owner, ...others(48)], me, owner), others(48), '48 others besides the owner are asked')
  assert.deepEqual(groupOnlinePeers([me, owner, ...others(49)], me, owner), [])
  const peers = groupOnlinePeers([me, owner, 'a'], me, owner)
  assert.equal(groupStatusText(3, groupOnlineCount(peers, { [owner]: online, a: online })), '참여자 3명, 2명 온라인')
  assert.equal(groupStatusText(3, groupOnlineCount(peers, { [owner]: online })), '참여자 3명', 'the owner alone online is no one')
  // §4-1 kept: above 48 others, the members alone.
  assert.equal(groupStatusText(50, groupOnlineCount(groupOnlinePeers([me, ...others(49)], me), Object.fromEntries(others(49).map(uid => [uid, online])))), '참여자 50명')
})

test('main and both headers leave the owner out', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /this\.presence\.setPeers\('group', group \? groupOnlinePeers\(summary\.participantUids, this\.profile\.uid, discussionOwner\(summary\)\) : \[\]\)/)
  const hook = readFileSync('src/renderer/src/app/presence.ts', 'utf8')
  assert.match(hook, /export function useGroupOnline\(accountUid: string, participantUids: readonly string\[\], excluded = '', chatId = ''\): number \{/)
  assert.match(hook, /groupOnlinePeers\(participantUids, accountUid, excluded\), \[participantUids, accountUid, excluded\]/)
  assert.match(readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8'), /useGroupOnline\(accountUid, dialog\.participantUids, discussionOwner\(dialog\), dialog\.id\)/)
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), /useGroupOnline\(accountUid, group && dialog \? dialog\.participantUids : noPeople, group && dialog \? discussionOwner\(dialog\) : '', group && dialog \? dialog\.id : ''\)/)
})
