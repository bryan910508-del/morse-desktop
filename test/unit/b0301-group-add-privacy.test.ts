import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { privacyKeys } from '../../src/shared/account-tools'
import { groupInviteLinkAllowed, groupInviteSendRequest, groupLeftOut, privacyDefaultMode, reusableGroupInvite } from '../../src/shared/group-add-privacy'

// Backlog #171 Desktop (review 12-02 21:2x night queue 2; contracts/group-add-privacy.md, default «내 연락처» decided by the
// user 21:2x): who may put this account into a group — users/{uid}.privacy.groupAdds in lastSeen's shape, written only
// through syncPrivacySettings' groupAddsPrivacy (tdesktop settings_privacy_security.cpp:970-978 Key::Invites). The row shows
// only while the server's switch app_config/group_add_privacy is on (an older server would skip the field). A create or an
// add the server answers with privacyUids — the people left out by their own setting, a subset of missingUids — offers to
// send them the group's invite link in a 1:1 each (tdesktop add_participants_box.cpp:692-735, lng_via_link_*); only the
// owner makes links (server morse-group-invite.js assertOwner), so anyone else reads «초대 링크는 방장만 보낼 수 있어요.» (:461-470).

test('G-1 the third privacy key, «내 연락처» when nothing is stored; the others keep «모든 사람»', () => {
  assert.ok((privacyKeys as readonly string[]).includes('groupAdds'))
  assert.equal(privacyDefaultMode('groupAdds'), 'contacts')
  assert.equal(privacyDefaultMode('lastSeen'), 'everybody')
  assert.equal(privacyDefaultMode('forwards'), 'everybody')
})

test('G-2 privacyUids: a subset of missingUids, none from an older server; anything else is a bad answer', () => {
  assert.deepEqual(groupLeftOut(undefined, undefined, ['a', 'b']), { missing: [], privacy: [] })
  assert.deepEqual(groupLeftOut(['a', 'b'], undefined, ['a', 'b', 'c']), { missing: ['a', 'b'], privacy: [] })
  assert.deepEqual(groupLeftOut(['a', 'b'], ['b'], ['a', 'b', 'c']), { missing: ['a', 'b'], privacy: ['b'] })
  assert.deepEqual(groupLeftOut(['a'], null, ['a']), { missing: ['a'], privacy: [] })
  assert.throws(() => groupLeftOut(['a'], ['c'], ['a', 'c']), 'one not left out cannot be left out by privacy')
  assert.throws(() => groupLeftOut(['a'], ['a', 'a'], ['a']))
  assert.throws(() => groupLeftOut(['a'], 'a', ['a']))
  assert.throws(() => groupLeftOut(['z'], undefined, ['a']), 'missing stays a subset of those asked')
})

test('G-3 the link sent is a live one with no end and no limit, else none (a new one is made)', () => {
  const link = (over: Record<string, unknown>) => ({ token: 't', url: 'https://x/g/1', title: '', createdAt: 1, expiresAt: null, usageLimit: 0, usedCount: 0, revoked: false, ...over })
  const now = 1_000_000
  assert.equal(reusableGroupInvite([], now), null)
  assert.equal(reusableGroupInvite([link({ revoked: true })], now), null)
  assert.equal(reusableGroupInvite([link({ expiresAt: now + 3600_000 })], now), null, 'one that ends would stop working for them')
  assert.equal(reusableGroupInvite([link({ usageLimit: 10 })], now), null, 'one with a limit may be used up')
  const open = link({ url: 'https://x/g/2' })
  assert.equal(reusableGroupInvite([link({ revoked: true }), open], now), open)
})

test('G-4 what the window asks: a group, 1–99 people each with their own message id', () => {
  const ok = groupInviteSendRequest({ id: 'op1', chatId: 'g1', people: [{ uid: 'a', messageId: 'm1' }, { uid: 'b', messageId: 'm2' }] })
  assert.deepEqual(ok, { id: 'op1', chatId: 'g1', people: [{ uid: 'a', messageId: 'm1' }, { uid: 'b', messageId: 'm2' }] })
  assert.throws(() => groupInviteSendRequest({ id: 'op1', chatId: 'g1', people: [] }))
  assert.throws(() => groupInviteSendRequest({ id: 'op1', chatId: 'g1', people: Array.from({ length: 100 }, (_, i) => ({ uid: `u${i}`, messageId: `m${i}` })) }))
  assert.throws(() => groupInviteSendRequest({ id: 'op1', chatId: 'g1', people: [{ uid: 'a', messageId: 'm1' }, { uid: 'a', messageId: 'm2' }] }))
  assert.throws(() => groupInviteSendRequest({ id: 'op1', chatId: 'g1', people: [{ uid: 'a', messageId: 'm1' }, { uid: 'b', messageId: 'm1' }] }))
  assert.throws(() => groupInviteSendRequest({ id: 'op1', chatId: 'g1', people: [{ uid: 'a', messageId: 'm1', text: 'x' }] }), 'the window names no words')
  assert.throws(() => groupInviteSendRequest({ id: 'op1', chatId: 'g1', people: [{ uid: 'a', messageId: 'm1' }], url: 'https://evil' }))
})

test('G-5 only the group owner may send a link', () => {
  assert.equal(groupInviteLinkAllowed({ createdBy: 'me' }, 'me'), true)
  assert.equal(groupInviteLinkAllowed({ createdBy: 'other' }, 'me'), false)
  assert.equal(groupInviteLinkAllowed({}, 'me'), false)
  assert.equal(groupInviteLinkAllowed(null, 'me'), false)
})

test('G-6 wired: switch, rule default, save refusal, both answers, the sending path and the two windows', () => {
  const sw = readFileSync('src/main/api/feature-switch.ts', 'utf8')
  assert.match(sw, /group_add_privacy: 'groupAddPrivacy'/)
  const tools = readFileSync('src/main/api/account-tools.ts', 'utf8')
  assert.match(tools, /privacyModeOfWire\(key, rule\?\.mode\?\.stringValue\) \?\? privacyDefaultMode\(key\)/, 'the stored mode, else the key\'s default')
  // Review 12-03 15:3x ★1: the picture rule («photo») is refused the same way by an older server.
  assert.match(tools, /if \(\(key === 'groupAdds' \|\| key === 'photo'\) && inviteAddBackAnswer\(result\) === 'unsupported'\)/)
  const members = readFileSync('src/main/network/group-members-api.ts', 'utf8'), create = readFileSync('src/main/network/group-create-api.ts', 'utf8')
  assert.match(members, /groupLeftOut\(result\.missingUids, result\.privacyUids, request\.addUids\)/)
  assert.match(create, /groupLeftOut\(result\.missingUids, result\.privacyUids, request\.participantUids\)/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /missing: outcome\.missing, privacy: outcome\.privacy \}/)
  assert.match(main, /handle\('send-group-invite-links', \(uid, raw\) => \{/)
  assert.match(main, /handle\('group-add-privacy-on', uid => /)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /async sendGroupInviteLinks\(request: GroupInviteSendRequest\)/)
  assert.match(session, /reusableGroupInvite\(await this\.accountTools\.listGroupInvites\(request\.chatId\), Date\.now\(\)\)/)
  assert.match(session, /this\.accountTools\.createGroupInvite\(\{ chatId: request\.chatId, expiresInSeconds: 0, usageLimit: 0, title: '' \}\)/)
  assert.match(session, /await this\.delivery\.enqueueShareText\(\{ id: request\.id, targets \}, \(\) => link\.url\)/)
  assert.match(session, /for \(const \{ chatId \} of made\) void this\.delivery\.discardEmptyDirect\(chatId\)/, 'a 1:1 made for a refused send goes again')
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /\{groupAdds && <Entry icon=\{<UsersRound size=\{20\} \/>\} label=\{tr\('그룹 초대'\)\}/)
  const boxes = readFileSync('src/renderer/src/boxes/group-boxes.tsx', 'utf8')
  assert.equal((boxes.match(/await tellLeftOut\(accountUid, /g) ?? []).length, 2, 'create and add both offer the link (b0315-group-links-903.test.ts)')
  assert.match(boxes, /tr\('초대 링크는 방장만 보낼 수 있어요\.'\)/)
  assert.match(boxes, /tr\('초대 링크 보내기'\)/)
})
