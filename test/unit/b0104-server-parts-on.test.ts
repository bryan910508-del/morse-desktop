import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mounted, settle, type Drawn } from './mounted'

// The server pair of 1-05 (functions cc6ce57f1, talky cd4c831) does what server-parts.ts kept out of sight: here each part is drawn and pressed as the app is
// built, with nothing set by the test. What the server does with each is looked at on its emulators (handoff/desktop-tools/emu906/check0105.cjs).
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, hasFocus: () => true })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia
const bridge = (own: Record<string, unknown>): void => { page.morse = new Proxy({ language: 'ko', onEvent: () => () => {}, ...own }, { get: (all, name) => name in all ? all[name as keyof typeof all] : () => new Promise(() => {}) }) }
bridge({})
type Row = { label: string; checked: boolean; disabled: boolean; onChange(next: boolean): void }

test('people who come in by my invite: the row is there, on when nothing is stored, and turned off it asks the server once', async () => {
  const asked: boolean[] = []; let answer: 'done' | 'unsupported' = 'done'
  bridge({ accountPrivacy: async () => ({ isPrivate: false, autoDeleteMonths: 0, inviteAddBack: true, hideReadTime: false, archiveAndMuteNewNonContacts: false }), setInviteAddBack: async (_uid: string, next: boolean) => { asked.push(next); return answer } })
  const { Toggle } = await import('../../src/renderer/src/settings/settings-box'), { NewChatSwitches } = await import('../../src/renderer/src/settings/security-boxes')
  const section = mounted({ type: NewChatSwitches, props: { accountUid: 'me' } })
  const row = (): Row => { const one = section.all.find((each: Drawn) => each.type === Toggle && String(each.props.label).startsWith('연락처에 자동으로')); assert.ok(one, 'the row is drawn'); return one.props as never }
  assert.deepEqual([row().checked, row().disabled], [true, true], 'on, and not pressed before it is read')
  await settle(); row().onChange(false); await settle(); assert.deepEqual([asked, row().checked], [[false], false])
  answer = 'unsupported'; row().onChange(true); await settle(); assert.deepEqual([row().checked, row().disabled], [false, false], 'a server that does not take it: back to what it was')
  section.end()
})

test('the notice that someone came in by my invite: its switch is on the notification page, read from and written to the account', async () => {
  const [{ showSettingsBox }, { controller }, { desktop }] = await Promise.all([import('../../src/renderer/src/settings/settings-box'), import('../../src/renderer/src/app/ui'), import('../../src/renderer/src/app/store')])
  const { defaultPreferences } = await import('../../src/shared/model')
  const wrote: boolean[] = []
  bridge({ contactJoinedMuted: async () => false, setContactJoinedMuted: async (_uid: string, muted: boolean) => { wrote.push(muted); return muted } })
  Object.assign(desktop, { current: { revision: 1, preferences: defaultPreferences, accounts: [], accountStates: [], dialogs: [], platform: 'macOS' } })
  let box: unknown; const show = controller.showLayer; controller.showLayer = render => { box = render(() => {}); return 'x' }
  try { showSettingsBox('me', 'notifications') } finally { controller.showLayer = show }
  const settings = mounted(box), one = settings.all.find(each => typeof each.type === 'function' && each.type.name === 'ContactJoinedToggle')
  assert.ok(one, 'the switch is drawn'); assert.ok(settings.text.includes('그 밖의 알림'))
  const line = mounted(one), row = (): Row => line.all[0]!.props as never
  assert.equal(row().label, '내 초대로 친구가 됐을 때'); assert.equal(row().disabled, true)
  await settle(); assert.deepEqual([row().checked, row().disabled], [true, false])
  row().onChange(false); await settle(); assert.deepEqual([wrote, row().checked], [[true], false])
  line.end(); settings.end()
})

test('read times: «읽은 시각 숨기기» is under the last seen choice alone, off when nothing is stored, and saved as it is pressed', async () => {
  const [{ showPrivacyRuleBox }, { controller }] = await Promise.all([import('../../src/renderer/src/settings/security-boxes'), import('../../src/renderer/src/app/ui')])
  const asked: boolean[] = []
  bridge({ privacyRule: async () => ({ mode: 'everybody', alwaysShareWith: [], neverShareWith: [] }), setHideReadTime: async (_uid: string, next: boolean) => { asked.push(next); return 'done' },
    accountPrivacy: async () => ({ isPrivate: false, autoDeleteMonths: 0, inviteAddBack: true, hideReadTime: false, archiveAndMuteNewNonContacts: false }) })
  const opened = async (key: 'lastSeen' | 'photo') => {
    let box: unknown; const show = controller.showLayer; controller.showLayer = render => { box = render(() => {}); return 'x' }
    try { showPrivacyRuleBox('me', key) } finally { controller.showLayer = show }
    const drawn = mounted(box); await settle(); return { drawn, one: drawn.all.find(each => typeof each.type === 'function' && each.type.name === 'HideReadTime') }
  }
  const photo = await opened('photo'); assert.equal(photo.one, undefined); photo.drawn.end()
  const seen = await opened('lastSeen'); assert.ok(seen.one, 'the row is drawn')
  const line = mounted(seen.one), row = (): Row => line.all[0]!.props as never
  await settle(); assert.deepEqual([row().label, row().checked, row().disabled], ['읽은 시각 숨기기', false, false])
  row().onChange(true); await settle(); assert.deepEqual([asked, row().checked], [[true], true])
  line.end(); seen.drawn.end()
})

test('files, photos and voice: the send menu has a time to send at, in Saved Messages a reminder, in a secret chat neither', async () => {
  const [{ attachmentSendRows }, { desktop }] = await Promise.all([import('../../src/renderer/src/history/deferred-send'), import('../../src/renderer/src/app/store')])
  const chat = (id: string, kind: string, participantUids: string[]) => ({ id, kind, participantUids, title: id })
  Object.assign(desktop, { current: { revision: 1, accounts: [], accountStates: [], presence: {}, pendingDirects: [{ chatId: 'new' }], platform: 'macOS',
    dialogs: [chat('room', 'group', ['me', 'you', 'they']), chat('memo_me', 'direct', ['me']), chat('hidden', 'secret', ['me', 'you'])] } })
  const rows = (id: string, schedulable = true): string[] => attachmentSendRows('me', id, schedulable, () => {}).flatMap(each => each && 'label' in each ? [String(each.label)] : [])
  assert.deepEqual(rows('room'), ['무음 전송', '예약 전송']); assert.deepEqual(rows('memo_me').filter(label => label !== '무음 전송'), ['리마인더 설정'])
  assert.ok(rows('new').includes('예약 전송'), 'a 1:1 not made yet too'); assert.ok(!rows('hidden').some(label => ['예약 전송', '온라인시 보내기'].includes(label))); assert.ok(!rows('room', false).includes('예약 전송'))
})
