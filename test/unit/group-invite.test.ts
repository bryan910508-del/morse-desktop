import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountToolsApi } from '../../src/main/api/account-tools'
import { callableAnswer } from '../../src/main/network/morse-callable'
import { groupInviteExpiries, groupInviteRefusalText, groupInviteRequest, groupInviteState, groupInviteToken, groupInviteUsageOptions,
  readGroupInviteJoin, readGroupInviteLinks, readGroupInvitePreview } from '../../src/shared/group-invite'
import { classifyLink, schemeLinkTarget } from '../../src/shared/text-links'

// Backlog #118 Desktop (review 11-29 16:2x — 3 월; contracts/group-invite-link.md, server 4f6462e1 morse-group-invite.js): a
// group's owner makes invite links — an end (1 hour, 1 day, 7 days or none), a number of uses (any or a limit), a name only
// the owner sees (tdesktop ui/boxes/edit_invite_link.cpp:82-374, 32 characters :33) — lists, copies and revokes them; a
// link opened shows the group first (name, photo, members — api/api_chat_invite.cpp:668-720 CheckChatInvite →
// ConfirmInviteBox) and «들어가기» joins (SubmitChatInvite :115-190) and opens the room (:155-160); a refusal says why.
const token = 'AbCdEfGhIjKlMnOpQrStUv'

test('a group link is https://…/g/{22 letters and digits} or morse://g/{same}; the token alone is taken as well', () => {
  assert.equal(token.length, 22)
  assert.deepEqual(classifyLink(`https://talky-a38c3.web.app/g/${token}`), { kind: 'groupInvite', url: `https://talky-a38c3.web.app/g/${token}`, token })
  assert.equal(schemeLinkTarget(`morse://g/${token}`), `https://talky-a38c3.web.app/g/${token}`)
  assert.equal(schemeLinkTarget(`talky://g/${token}`), `https://talky-a38c3.web.app/g/${token}`)
  for (const bad of [`https://talky-a38c3.web.app/g/${token}x`, `https://talky-a38c3.web.app/g/${token.slice(1)}`, `https://talky-a38c3.web.app/g/${token.slice(0, 21)}_`, `https://example.com/g/${token}`])
    assert.notEqual(classifyLink(bad).kind, 'groupInvite', bad)
  assert.equal(schemeLinkTarget(`morse://g/${token}?x=1`), null)
  assert.equal(groupInviteToken(token), token)
  assert.equal(groupInviteToken(` https://talky-a38c3.web.app/g/${token} `), token)
  assert.equal(groupInviteToken(`morse://g/${token}`), token)
  for (const bad of ['', 'short', `https://talky-a38c3.web.app/i/${token.slice(0, 16)}`, 'x'.repeat(3000)]) assert.throws(() => groupInviteToken(bad), bad)
})

test('a new link asks only what the server takes: the four ends, 0 or 1–100000 uses, a name of at most 32', () => {
  assert.deepEqual(groupInviteExpiries, [3600, 86400, 604800, 0])
  assert.deepEqual(groupInviteUsageOptions, [0, 1, 10, 50, 100])
  assert.deepEqual(groupInviteRequest({ chatId: 'g1', expiresInSeconds: 86400, usageLimit: 10, title: ' 친구들 ' }), { chatId: 'g1', expiresInSeconds: 86400, usageLimit: 10, title: '친구들' })
  assert.deepEqual(groupInviteRequest({ chatId: 'g1', expiresInSeconds: 0, usageLimit: 0, title: '' }), { chatId: 'g1', expiresInSeconds: 0, usageLimit: 0, title: '' })
  for (const bad of [{ chatId: '', expiresInSeconds: 0, usageLimit: 0, title: '' }, { chatId: 'g1', expiresInSeconds: 60, usageLimit: 0, title: '' },
    { chatId: 'g1', expiresInSeconds: 0, usageLimit: -1, title: '' }, { chatId: 'g1', expiresInSeconds: 0, usageLimit: 1.5, title: '' },
    { chatId: 'g1', expiresInSeconds: 0, usageLimit: 100001, title: '' }, { chatId: 'g1', expiresInSeconds: 0, usageLimit: 0, title: 'x'.repeat(33) }, null])
    assert.throws(() => groupInviteRequest(bad), JSON.stringify(bad))
})

test('the server\'s answers are read whole or not at all', () => {
  const link = { token, url: `https://talky-a38c3.web.app/g/${token}`, title: '친구들', createdAt: 1000, expiresAt: null, usageLimit: 0, usedCount: 3, revoked: false }
  assert.deepEqual(readGroupInviteLinks({ ok: true, links: [link] }), [link])
  assert.throws(() => readGroupInviteLinks({ ok: true, links: [{ ...link, url: 'https://evil.example/g/x' }] }))
  assert.throws(() => readGroupInviteLinks({ ok: true, links: [{ ...link, usedCount: -1 }] }))
  assert.deepEqual(readGroupInvitePreview({ ok: true, name: '친구들', photoURL: null, memberCount: 5, alreadyMember: false }), { name: '친구들', photoURL: null, memberCount: 5, alreadyMember: false, chatId: null })
  assert.deepEqual(readGroupInvitePreview({ ok: true, name: 'g', photoURL: 'https://firebasestorage.googleapis.com/x', memberCount: 2, alreadyMember: true, chatId: 'g1' }).chatId, 'g1')
  assert.throws(() => readGroupInvitePreview({ ok: true, name: 'g', photoURL: 'javascript:alert(1)', memberCount: 2, alreadyMember: false }))
  assert.throws(() => readGroupInvitePreview({ ok: true, name: 'g', photoURL: null, memberCount: 2, alreadyMember: true }), 'a member is told the room')
  assert.deepEqual(readGroupInviteJoin({ ok: true, chatId: 'g1', joined: true }), { chatId: 'g1', joined: true })
  assert.throws(() => readGroupInviteJoin({ ok: true, chatId: '../x', joined: true }))
})

test('a link\'s state: revoked, ended, used up, else live', () => {
  const link = { token, url: '', title: '', createdAt: 0, expiresAt: 10_000, usageLimit: 3, usedCount: 1, revoked: false }
  assert.equal(groupInviteState(link, 5_000), 'live')
  assert.equal(groupInviteState(link, 10_000), 'expired')
  assert.equal(groupInviteState({ ...link, usedCount: 3 }, 5_000), 'used-up')
  assert.equal(groupInviteState({ ...link, revoked: true, usedCount: 3 }, 20_000), 'revoked')
  assert.equal(groupInviteState({ ...link, expiresAt: null, usageLimit: 0, usedCount: 999 }, 9e15), 'live')
})

test('each refusal says why, in the contract\'s words; anything else a plain failure', () => {
  const reasons = ['BAD_TOKEN', 'INVITE_INVALID', 'INVITE_EXPIRED', 'INVITE_USED_UP', 'USER_REMOVED', 'CHAT_RESTRICTED', 'GROUP_FULL', 'RATE_LIMITED',
    'ACCOUNT_UNAVAILABLE', 'ACCOUNT_RESTRICTED', 'NOT_OWNER', 'NOT_GROUP', 'TOO_MANY_LINKS']
  const plain = groupInviteRefusalText('')
  for (const reason of reasons) assert.notEqual(groupInviteRefusalText(reason), plain, reason)
  assert.equal(groupInviteRefusalText('BAD_TOKEN'), groupInviteRefusalText('INVITE_INVALID'), 'a malformed link is an invalid one')
  assert.equal(groupInviteRefusalText('INVITE_EXPIRED'), '초대 링크가 만료되었거나 취소되었어요.')
  assert.equal(groupInviteRefusalText('GROUP_FULL'), '그룹 인원이 가득 찼어요.')
  assert.equal(groupInviteRefusalText('SOMETHING_NEW'), plain)
})

// Found on the emulators with the server of 2-16 (emu906/check0216.cjs, 12-25): it says a cancelled or ended link with deadline-exceeded, one of the statuses that
// may also come from a function cut off half-way, so the app said «check your connection».
test('a cancelled or ended link says so: the answer\'s own reason counts whatever status carries it', async () => {
  const said = async (status: string, reason: string, http = 400): Promise<string> => {
    const tools = Object.create(AccountToolsApi.prototype) as { call: unknown; checkGroupInvite(token: string): Promise<unknown> }
    tools.call = async () => callableAnswer(false, JSON.stringify({ error: { status, message: 'x', ...(reason ? { details: { reason } } : {}) } }), http)
    return tools.checkGroupInvite(token).then(() => 'done', (error: Error) => error.message)
  }
  assert.equal(await said('DEADLINE_EXCEEDED', 'INVITE_EXPIRED', 504), '초대 링크가 만료되었거나 취소되었어요.')
  assert.equal(await said('RESOURCE_EXHAUSTED', 'INVITE_USED_UP', 429), '이 초대 링크는 사용 횟수를 다 썼어요.')
  // Cut off, with no reason of its own: as before.
  for (const status of ['DEADLINE_EXCEEDED', 'INTERNAL', 'UNAVAILABLE']) assert.equal(await said(status, '', 504), groupInviteRefusalText(''), status)
})

test('wired: main calls the five functions; the owner\'s group info has «초대 링크»; a group link opens its preview', () => {
  const tools = readFileSync('src/main/api/account-tools.ts', 'utf8')
  for (const name of ['createMorseGroupInvite', 'listMorseGroupInvites', 'revokeMorseGroupInvite', 'checkMorseGroupInvite', 'joinMorseGroupInvite'])
    assert.match(tools, new RegExp(`this\\.groupInvite\\('${name}'`), name)
  // One helper calls them, so every refusal is read the one way (groupInviteRefusalText of the answer's reason).
  assert.match(tools, /private async groupInvite<T>\(name: string[^\n]*\n[^\n]*\n\s*try \{ result = await this\.call\(name, data\) \}\n\s*catch \(error\) \{ throw new Error\(groupInviteRefusalText\(/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  for (const name of ['create-group-invite', 'list-group-invites', 'revoke-group-invite', 'check-group-invite', 'join-group-invite']) assert.match(main, new RegExp(`handle\\('${name}'`), name)
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(panel, /owner && plain && linksOn && <ActionRow icon=\{<Link2 size=\{20\} \/>\} label=\{tr\('초대 링크'\)\} onClick=\{\(\) => showGroupInviteLinksBox\(accountUid, dialog\.id\)\} \/>/)
  const links = readFileSync('src/renderer/src/app/links.ts', 'utf8')
  assert.match(links, /if \(target\.kind === 'groupInvite'\) return showGroupInviteJoinBox\(accountUid, target\.token\)/)
  const box = readFileSync('src/renderer/src/boxes/group-invite-box.tsx', 'utf8')
  assert.match(box, /controller\.openChat\(/, 'joined, or a member already, the room opens')
  assert.match(box, /tr\('들어가기'\)/)
})
