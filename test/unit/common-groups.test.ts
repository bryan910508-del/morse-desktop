import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { commonGroups } from '../../src/shared/common-groups'
import type { DialogSummary } from '../../src/shared/model'

// Backlog #81 ⓒ (review 11-28 10:4x 1): a person's profile has no «공통 그룹», where tdesktop's user info has the groups in
// common (info_profile_inner_widget.cpp:317 MakeCommonGroupsTabDescriptor; CommonGroupsCountValue
// info_profile_values.cpp:633-638), from the server's messages.getCommonChats (common_groups/info_common_groups_inner_widget.cpp
// :92-104); TA the same tab (SharedMediaLayout.java:7035 TAB_COMMON_GROUPS). Morse has no such read, so the list is counted
// from what this account already holds and nothing new is read: its own group rooms (the list's documents, each one this
// account is a participant of) whose participants hold that person. A room that person or this account left or was removed
// from is not one; a channel's discussion room, a 1:1, a secret chat and the official notice chat never are, so a channel's
// members — a private channel's above all — do not show through this list.

const room = (id: string, extra: Partial<DialogSummary> = {}): DialogSummary => ({ id, kind: 'group', title: id, participantUids: ['me', 'peer'],
  top: { seconds: 10, nanoseconds: 0, id }, archived: false, ...extra }) as unknown as DialogSummary
const at = (seconds: number) => ({ top: { seconds, nanoseconds: 0, id: 'x' } }) as Partial<DialogSummary>

test('the groups both are in, newest first; archived ones count', () => {
  const dialogs = [room('old', at(5)), room('new', at(20)), room('archived', { ...at(10), archived: true })]
  assert.deepEqual(commonGroups(dialogs, 'me', 'peer').map(dialog => dialog.id), ['new', 'archived', 'old'])
  // Review 11-28 10:5x ④: a room the operator closed counts as the chat list shows it — the same rooms, the same filter.
  assert.deepEqual(commonGroups([room('closed', { restricted: true } as Partial<DialogSummary>)], 'me', 'peer').map(dialog => dialog.id), ['closed'])
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.doesNotMatch(widget, /restricted/)
})

// Review 11-28 10:5x ① (a discussion room whose channel owner hides behind the channel) and ③ (groups only, no channel
// subscription): no discussion room and nothing but a group counts at all.
test('nothing leaks: a group either left, a discussion room, a 1:1, a secret chat, the notice chat, oneself', () => {
  const dialogs = [
    room('shared'),
    room('peer-left', { participantUids: ['me', 'other'] }),
    room('i-left', { participantUids: ['peer', 'other'] }),
    room('discussion', { discussion: true, channelId: 'channel1' } as Partial<DialogSummary>),
    room('direct', { kind: 'direct' }),
    room('secret', { kind: 'secret' }),
    room('notice', { service: true } as Partial<DialogSummary>)
  ]
  assert.deepEqual(commonGroups(dialogs, 'me', 'peer').map(dialog => dialog.id), ['shared'])
  assert.deepEqual(commonGroups(dialogs, 'me', 'me'), [])
  assert.deepEqual(commonGroups(dialogs, 'me', ''), [])
})

test('the profile: «공통 그룹 N개» only when there are any, opening the list of rooms; counted in the window, nothing read', () => {
  const info = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(info, /const shared = useDesktop\(state => commonGroups\(state\?\.dialogs \?\? noDialogs, accountUid, uid\), sameRooms\)/)
  // Review 11-28 10:5x ②: a withdrawn account shows none — its profile is 'unavailable' and returns before this, and one
  // not read ('unknown') shows none either.
  assert.match(info, /\{shared\.length > 0 && profile\.visibility !== 'unknown' && <CommonGroups groups=\{shared\} \/>\}/)
  assert.ok(info.indexOf("if (profile.status !== 'ready') return") < info.indexOf('<CommonGroups groups={shared} />'))
  const contacts = readFileSync('src/main/accounts/contacts.ts', 'utf8')
  assert.match(contacts, /if \(doc && boolField\(doc\.fields, 'accountDeleted'\)\) \{/)
  assert.match(contacts, /peer\.value = \{ \.\.\.emptyProfile\(selection, 'unavailable', tr\('탈퇴했거나 현재 프로필을 확인할 수 없는 사용자입니다\.'\)\), contact, gone: true \}/)
  assert.match(info, /label=\{tr\('공통 그룹 \{0\}개', \[groups\.length\]\)\}/)
  assert.match(info, /onClick=\{\(\) => controller\.openChat\(group\.id\)\}/)
  const common = readFileSync('src/shared/common-groups.ts', 'utf8')
  assert.doesNotMatch(common, /window\.morse|reader|query\(/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  for (const text of ['공통 그룹 {0}개', '멤버 {0}명']) { assert.ok(en[text], text); assert.ok(ru[text], text) }
})
