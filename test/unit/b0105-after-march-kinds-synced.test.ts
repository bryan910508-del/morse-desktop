// Carried from the line after March (tests of 5d5765e63).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { appBadgeState } from '../../src/shared/app-badge'
import { AccountSession } from '../../src/main/accounts/session'
// B327 (contracts/B327-notify-settings-sync.md, review 04:15): the personal · group · channel switches are the account's
// (users/{uid} pushPersonalEnabled · pushGroupEnabled · pushChannelEnabled, B123 §2-3-A ①), as the phones keep them and tdesktop
// keeps its three kinds on the account (settings_notifications.cpp:1166-1181 DefaultNotify::User / Group / Broadcast). A missing
// field is on; the account's value wins over this device's, unasked (review). «데스크톱 알림» · 소리 stay this device's
// (core_settings.h:205).
const read = (path: string): string => readFileSync(path, 'utf8')

test('B327-1 the three switches are read from the account, a missing one on', async () => {
  const kinds = await import('../../src/shared/notify-kinds') as Record<string, unknown>
  const fromFields = kinds.notifyKindsFromFields as (fields: Record<string, unknown>) => { personal: boolean; group: boolean; channel: boolean }
  assert.deepEqual(fromFields({}), { personal: true, group: true, channel: true })
  assert.deepEqual(fromFields({ pushGroupEnabled: { booleanValue: false }, pushPersonalEnabled: { booleanValue: true } }), { personal: true, group: false, channel: true })
  assert.deepEqual(fromFields({ pushChannelEnabled: { stringValue: 'no' } }), { personal: true, group: true, channel: true })
  const withKinds = kinds.withNotifyKinds as <T>(preferences: T, value: unknown) => T
  const device = { notifyPersonal: false, notifyGroup: true, notifyChannel: false, notifications: true }
  assert.deepEqual(withKinds(device, { personal: true, group: false, channel: true }), { notifyPersonal: true, notifyGroup: false, notifyChannel: true, notifications: true })
  assert.deepEqual(withKinds(device, null), device)
  assert.match(read('src/main/accounts/self-profile.ts'), /notifyKinds: notifyKindsFromFields\(doc\.fields\)/)
})
test('B327-2 each account decides its notices and its badge by its own three switches', () => {
  const session = read('src/main/accounts/session.ts')
  assert.match(session, /accountPreferences\(\): Preferences \{ return withNotifyKinds\(this\.events\.notifications\.preferences\(\), this\.selfProfile\?\.snapshot\.profile\?\.notifyKinds \?\? this\.kindsKnown\) \}/)
  assert.match(session, /const host = \{ \.\.\.events\.notifications, preferences: \(\) => this\.accountPreferences\(\), foreground:/)
  assert.match(session, /new InquiryNotifications\(\{ \.\.\.events\.notifications, preferences: \(\) => this\.accountPreferences\(\),/)
  assert.match(session, /new ChannelJoinApprovals\(profile\.uid, credentials, connected, \{ \.\.\.events\.notifications, preferences: \(\) => this\.accountPreferences\(\),/)
  assert.match(session, /new ChannelNewPosts\(profile\.uid, credentials, \{ \.\.\.events\.notifications, preferences: \(\) => this\.accountPreferences\(\),/)
  // The Dock counts each account with its own switches.
  const dialog = { id: 'g', kind: 'group', unreadCount: 3, muted: false, participantUids: ['a', 'b'] } as never
  const state = appBadgeState({ showUnreadBadge: true, badgeMode: 'messages', badgeIncludeMuted: true, notifyGroup: true }, [{ uid: 'a', dialogs: [dialog], categories: { notifyGroup: false } }], true)
  assert.deepEqual(state, { count: 3, muted: true })
  assert.match(read('src/main/index.ts'), /\.map\(session => \(\{ uid: session\.profile\.uid, dialogs: badgeDialogs\(session\.profile\.uid, session\.dialogs\(\)\), categories: session\.accountPreferences\(\) \}\)\)/)
})
test('B327-3 the switches write the one field with its mask, and Settings shows the account\'s value', () => {
  const session = read('src/main/accounts/session.ts')
  assert.match(session, /reader\.updateUserFields\(this\.profile\.uid, \{ \[notifyKindFields\[kind\]\]: \{ booleanValue: on \} \}, \[notifyKindFields\[kind\]\], signal\)/)
  const settings = read('src/renderer/src/settings/settings-box.tsx')
  assert.match(settings, /const kept = profile\?\.status === 'ready' \? profile\.profile\?\.notifyKinds \?\? null : null/)
  assert.match(settings, /const kinds = kept && \{ \.\.\.kept, \.\.\.asked \}/, 'it moves at once, and goes back when it was not kept')
  assert.match(settings, /catch \(reason\) \{ setAsked\(\(\{ \[kind\]: last, \.\.\.rest \}\) => last === undefined \|\| last === value \? rest : \{ \.\.\.rest, \[kind\]: last \}\)/)
  assert.match(settings, /<Toggle label=\{tr\('그룹', \[\], 'notify'\)\} detail=\{tr\('그룹 메시지 알림'\)\} checked=\{shownKinds\?\.group \?\? preferences\.notifyGroup\} disabled=\{!preferences\.notifications \|\| !kinds\} onChange=\{value => \{ void setKind\('group', value\) \}\} \/>/)
})

type Kinds = { personal: boolean; group: boolean; channel: boolean }
function account(kinds: Kinds | null) {
  const log = { looked: 0, dropped: 0, channel: 0, writes: [] as string[] }, device = { notifyPersonal: true, notifyGroup: true, notifyChannel: true }
  const gates: (() => void)[] = []
  const self = Object.assign(Object.create(AccountSession.prototype) as Record<string, unknown>, { closed: false, locked: false, kindsSeen: '', kindsKnown: null, kindWrites: Promise.resolve(), profile: { uid: 'me' }, credentials: { signal: new AbortController().signal },
    events: { notifications: { preferences: () => device } }, selfProfile: { snapshot: { profile: kinds && { notifyKinds: kinds } } }, notifications: { pause: () => { log.dropped++ }, resume: (cause: string) => { if (cause === 'preferences') log.looked++ } }, channelNewPosts: { clearShown: () => { log.channel++ } },
    reader: { updateUserFields: async (uid: string, fields: object, mask: string[]) => { log.writes.push(`${uid} ${JSON.stringify(fields)} ${mask.join()}`); await new Promise<void>(resolve => { gates.push(resolve) }) } } })
  const session = self as unknown as { kindsLooked(): void; accountPreferences(): typeof device; setNotifyKind(kind: string, on: boolean): Promise<void> }
  return { log, gates, session, say: (value: Kinds | null) => { self.selfProfile = { snapshot: { profile: value && { notifyKinds: value } } }; session.kindsLooked() } }
}
test('B327-4 a switch changed on another device takes effect here at once, and stands while the account cannot be read', () => {
  const { log, session, say } = account(null), on = { personal: true, group: true, channel: true }
  say(null); say(on); assert.equal(log.looked, 0, 'nothing is decided again when the account says what this device had')
  say({ ...on, group: false }); assert.equal(log.looked, 1); assert.equal(session.accountPreferences().notifyGroup, false)
  say(null); assert.equal(session.accountPreferences().notifyGroup, false, 'the group stays quiet'); assert.equal(log.looked, 1)
  say(on); assert.equal(log.looked, 2)
  // #1061: what is shown of the other kinds stays, and what is being looked at goes on; a channel's posts go only with their own switch.
  assert.deepEqual([log.dropped, log.channel], [0, 0]); say({ ...on, channel: false }); assert.deepEqual([log.looked, log.dropped, log.channel], [3, 0, 1]); say(on); assert.deepEqual([log.looked, log.dropped, log.channel], [4, 0, 1])
})
test('#1061 while the profile is read again Settings and the badge keep the account\'s last answer, not this device\'s old one', async () => {
  const { lastKinds } = await import('../../src/renderer/src/app/notify-kinds'), off = { personal: true, group: false, channel: true }
  assert.equal(lastKinds('me', null), null); assert.equal(lastKinds('me', off), off); assert.equal(lastKinds('me', undefined), off); assert.equal(lastKinds('other', null), null, 'another account\'s are its own')
  assert.match(read('src/renderer/src/history/history-widget.tsx'), /withNotifyKinds\(snapshot\.preferences, lastKinds\(accountUid, snapshot\.activeAccountUid === accountUid \? snapshot\.selfProfile\?\.profile\?\.notifyKinds : null\)\)/)
  // Off and on again quickly: the server's list may show the last alone, which is what the switch says already.
  const settings = read('src/renderer/src/settings/settings-box.tsx')
  assert.match(settings, /setAsked\(current => keptNow\.current\?\.\[kind\] === value && current\[kind\] === value \? without\(current, kind\) : current\)/)
})
test('B327-5 two presses reach the server in their order, one that failed not in the way', async () => {
  const { log, gates, session } = account({ personal: true, group: true, channel: true }), turn = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))
  const first = session.setNotifyKind('group', false), second = session.setNotifyKind('group', true)
  await turn(); assert.deepEqual(log.writes, ['me {"pushGroupEnabled":{"booleanValue":false}} pushGroupEnabled'])
  gates.shift()!(); await first; await turn(); assert.equal(log.writes.length, 2); assert.ok(log.writes[1]!.includes('true')); gates.shift()!(); await second
})
