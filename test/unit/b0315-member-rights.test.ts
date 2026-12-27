import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { canPinForAll } from '../../src/shared/pin-permission'
import { decodeDialog, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { participantSnapshot } from '../../src/main/accounts/participants'

// #100 ③ (contracts/group-member-rights.md · group-permissions.md, review 12-04 23:28 정함, night queue 1205 §Desktop 4): a plain
// private group's creator turns «메시지 고정» · «그룹 정보 바꾸기» off for its members (chats.memberRights — tdesktop's default
// restrictions PinMessages · ChangeInfo, data/data_peer.cpp:1750-1803); no field is open; a public group and a channel's
// discussion never read it; the row shows only to the creator while group_member_rights is on.
const root = 'projects/talky-a38c3/databases/(default)/documents/chats'
const chat = (id: string, fields: Record<string, unknown>): FirestoreDocument => ({
  name: `${root}/${id}`, updateTime: { seconds: '7', nanos: 0 }, createTime: { seconds: '1', nanos: 0 }, fields
} as unknown as FirestoreDocument)
const members = (...uids: string[]) => ({ arrayValue: { values: uids.map(uid => ({ stringValue: uid })) } })
const info = { mapValue: { fields: { boss: { mapValue: { fields: { displayName: { stringValue: '방장' } } } }, me: { mapValue: { fields: { displayName: { stringValue: '나' } } } } } } }
const rights = (pin: boolean, change: boolean) => ({ mapValue: { fields: { pinMessages: { booleanValue: pin }, changeInfo: { booleanValue: change } } } })
const group = (id: string, extra: Record<string, unknown> = {}) => chat(id, { type: { stringValue: 'group' }, participantUids: members('boss', 'me'),
  createdBy: { stringValue: 'boss' }, name: { stringValue: '모임' }, announcement: { stringValue: '' }, participantInfo: info, ...extra })

test('MR-1 «모두에게 고정»: the creator always; a member while memberRights.pinMessages is not false; public and discussion as before', () => {
  const closed = decodeDialog(group('g1', { memberRights: rights(false, true) }), 'me').summary
  assert.deepEqual((closed as { memberRights?: unknown }).memberRights, { pinMessages: false, changeInfo: true })
  assert.equal(canPinForAll(closed, 'me'), false)
  assert.equal(canPinForAll(closed, 'boss'), true)
  assert.equal(canPinForAll(decodeDialog(group('g2'), 'me').summary, 'me'), true, 'no field is open')
  const pub = decodeDialog(group('g3', { isPublic: { booleanValue: true }, memberRights: rights(true, true) }), 'me').summary
  assert.equal((pub as { memberRights?: unknown }).memberRights, undefined, 'a public group never reads it')
  assert.equal(canPinForAll(pub, 'me'), false)
})

test('MR-2 name and announcement go by changeInfo; a public group keeps today\'s name rule until the switch\'s release', () => {
  const snap = (doc: FirestoreDocument, uid: string, strict = false) => participantSnapshot('r', doc, decodeDialog(doc, uid), () => false, true, strict) as unknown as
    { canEditGroupAnnouncement: boolean; canChangeGroupName?: boolean; memberRights?: unknown }
  const open = snap(group('g1'), 'me')
  assert.deepEqual([open.canEditGroupAnnouncement, open.canChangeGroupName, open.memberRights], [true, true, { pinMessages: true, changeInfo: true }])
  const closed = snap(group('g2', { memberRights: rights(true, false) }), 'me')
  assert.deepEqual([closed.canEditGroupAnnouncement, closed.canChangeGroupName], [false, false])
  const creator = snap(group('g3', { memberRights: rights(false, false) }), 'boss')
  assert.deepEqual([creator.canEditGroupAnnouncement, creator.canChangeGroupName], [true, true])
  const pub = group('g4', { isPublic: { booleanValue: true } })
  assert.deepEqual([snap(pub, 'me').canChangeGroupName, snap(pub, 'me', true).canChangeGroupName, snap(pub, 'me').canEditGroupAnnouncement, snap(pub, 'me').memberRights], [true, false, false, null])
})

test('MR-3 the write: the creator\'s memberRights alone, both booleans, against the room as read', async () => {
  const module = await import('../../src/main/network/member-rights-write').catch(() => null) as { memberRightsWrite?(edit: unknown, doc: FirestoreDocument): Record<string, unknown> } | null
  assert.equal(typeof module?.memberRightsWrite, 'function', 'memberRightsWrite')
  const write = module!.memberRightsWrite!({ id: 'w1', requestId: 'r', chatId: 'g1', version: '7:0', pinMessages: false, changeInfo: true }, group('g1'))
  assert.deepEqual(write.updateMask, { fieldPaths: ['memberRights'] })
  assert.deepEqual((write.update as { fields: unknown }).fields, { memberRights: { mapValue: { fields: { pinMessages: { booleanValue: false }, changeInfo: { booleanValue: true } } } } })
  assert.deepEqual(write.currentDocument, { updateTime: { seconds: '7', nanos: 0 } })
  const shared = await import('../../src/shared/group-member-rights').catch(() => null) as { memberRightsEdit?(raw: unknown): unknown } | null
  assert.throws(() => shared!.memberRightsEdit!({ id: 'w', requestId: 'r', chatId: 'g', version: '7:0', pinMessages: 'no', changeInfo: true }))
  assert.throws(() => shared!.memberRightsEdit!({ id: 'w', requestId: 'r', chatId: 'g', version: '7:0', pinMessages: true, changeInfo: true, name: 'x' }))
})

test('MR-4 the row: the creator\'s, in a plain private group, only while group_member_rights is on; main checks the same', () => {
  const switches = readFileSync('src/main/api/feature-switch.ts', 'utf8')
  assert.match(switches, /group_member_rights: 'groupMemberRights'/)
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(panel, /window\.morse\.groupMemberRightsOn\(accountUid\)/)
  assert.match(panel, /rightsOn && rightsRoom && current\.memberRights && \{ label: tr\('멤버 권한'\), icon: <ShieldCheck size=\{18\} \/>/)
  assert.match(panel, /current\.groupName !== null && current\.canChangeGroupName && \{ label: tr\('그룹 이름 변경'\)/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /current\.memberRights === null \|\| !this\.memberRightsOn \|\| !dialog \|\| dialog\.summary\.publicGroup \|\|/)
  assert.match(session, /!current\.canChangeGroupName \|\|/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('group-member-rights-on', uid => screenLocked \? false :/)
  assert.match(main, /if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제한 뒤 멤버 권한을 저장해 주세요\.'\)\)/)
})

// Security read 12-05 00:0x (independent, on 3b6c4581): main learned the switch only when a creator's own group opened its row, so a
// public group's member kept «그룹 이름 변경» with the switch on (P2), and a save trusted that last answer (P3). Main now reads it
// itself as any member list opens, and again before a save.
test('MR-5 main reads group_member_rights as a member list opens and again before a save', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /this\.participantSelection = \{ chatId, requestId \}; this\.events\.changed\(\)\n(?:\s+\/\/[^\n]*\n)*\s+void this\.groupMemberRightsOn\(\)\.catch\(\(\) => \{\}\)/)
  assert.match(session, /async saveMemberRights\(request: MemberRightsEdit\): Promise<MemberRightsResult> \{\n\s+if \(!await this\.groupMemberRightsOn\(\)\) throw new Error/)
})
