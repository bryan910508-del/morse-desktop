import assert from 'node:assert/strict'
import { test } from 'node:test'
import './b384-dom-stub'
import en from '../../src/shared/i18n/en.json'
import ja from '../../src/shared/i18n/ja.json'
import ru from '../../src/shared/i18n/ru.json'
import { openLink } from '../../src/renderer/src/app/links'
import { desktop } from '../../src/renderer/src/app/store'
import { controller, ui } from '../../src/renderer/src/app/ui'
import { showInviteBox } from '../../src/renderer/src/boxes/invite-box'
import { showProfileShareBox } from '../../src/renderer/src/boxes/profile-share-box'
import { ContactProfile } from '../../src/renderer/src/info/info-panel'
import type { DesktopSnapshot } from '../../src/shared/model'
import { mounted, settle, type Mounted } from './mounted'

// #1011 (the user, 12-26 10:44): the profile's link is for anyone, an invite link for one person, and each box says so; a person opened by their profile
// link shows the ID that is in the address, and nothing else more than before.
Object.assign(globalThis, { HTMLElement: (globalThis as { HTMLElement?: unknown }).HTMLElement ?? class {} })
const uuid = '00000000-0000-4000-8000-000000000001', link = 'https://morsemessenger.web.app/u/abcd2345', masked = '@••••••'
globalThis.crypto.randomUUID = () => uuid
type Rule = 'everybody' | 'contacts' | 'nobody'
let revision = 0, answers: Record<string, unknown> = {}
const calls: string[] = []
;(globalThis as unknown as { window: Record<string, unknown> }).window.morse = new Proxy({}, { get: (_t, name: string) => (...args: unknown[]) => {
  if (name === 'onEvent') return () => {}
  calls.push(name); const answer = answers[name]
  return typeof answer === 'function' ? (answer as (...all: unknown[]) => unknown)(...args) : answer === undefined ? new Promise(() => {}) : Promise.resolve(answer)
} })
const world = (uid: string, profile: object | null = null, contacts: object[] = []): void => desktop.replace({ revision: ++revision, activeAccountUid: uid, accounts: [{ uid, userId: 'mine2345' }], dialogs: [], openDialogs: [], pendingDirects: [],
  preferences: {}, channelOperations: [], participants: null, contacts: { status: 'ready', items: contacts, profile, blocked: [] } } as unknown as DesktopSnapshot)
async function box(uid: string, open: () => void): Promise<Mounted> {
  world(uid); const before = controller.showLayer; let shown: Mounted | null = null
  Object.assign(controller, { showLayer: (render: (close: () => void) => unknown) => { shown = mounted(render(() => {})); return '' } })
  try { open(); await settle() } finally { Object.assign(controller, { showLayer: before }) }
  return shown!
}
const rule = (on: boolean, mode: Rule | null): void => { answers = { accountPrivacy: { isPrivate: false, autoDeleteMonths: 6 }, profilePhotoPrivacyOn: on, ...(mode ? { privacyRule: { mode, alwaysShareWith: [], neverShareWith: [] } } : {}) } }
const anyone = '누구나 볼 수 있는 내 링크예요.', later = ' 사진은 서로 추가한 뒤에 보여요.', one = '한 사람에게만 보내는 링크예요.', photo = ' 사진도 함께 보여요.'

test('each link says who it is for, and of the picture only what its rule allows', async () => {
  for (const [uid, on, mode, mine, invite] of [['off', false, null, anyone + later, one + photo], ['contacts', true, 'contacts', anyone + later, one + photo],
    ['everybody', true, 'everybody', anyone, one + photo], ['nobody', true, 'nobody', anyone, one], ['unread', true, null, anyone, one]] as const) {
    rule(on, mode)
    const share = await box(uid, () => showProfileShareBox('이름', 'mine2345', null)); assert.ok(share.text.includes(mine), `${uid}: ${share.text}`); assert.equal(share.text.includes(later), mine !== anyone, uid); share.end()
    const made = await box(uid, () => showInviteBox(uid)); assert.ok(made.text.includes(invite), `${uid}: ${made.text}`); assert.equal(made.text.includes(photo), invite !== one, uid)
    assert.equal(made.text.includes('링크를 연 사람은 내 이름, Morse ID, 소개를 볼 수 있어요'), mode === 'nobody', `#1012 ${uid}`); made.end()
  }
})

test('another person’s code keeps its own words', async () => {
  rule(false, null)
  const theirs = await box('other', () => showProfileShareBox('안나', 'abcd2345', null, false)); assert.ok(theirs.text.includes('QR 코드로 친구를 빠르게 추가하세요')); assert.ok(!theirs.text.includes(anyone)); theirs.end()
})

const stranger = (more: object = {}): object => ({ requestId: uuid, uid: 'ann', status: 'ready', contact: false, displayName: '안나', originalName: '', contactVersion: '', local: { status: 'ready', nickname: '', note: '', version: '' }, personalPhoto: { status: 'ready', version: '', photoId: null },
  visibility: 'hidden', photoShown: false, userId: '', bio: '', personalChannelId: '', message: '', photo: { url: null, status: 'none', message: '' }, ...more })
const rows = (drawn: Mounted): string[] => drawn.all.filter(each => typeof each.type === 'function' && each.type.name === 'InfoRow').map(each => String(each.props.value))
const open = (profile: object, linkId?: string): Mounted => { world('me', profile); return mounted({ type: ContactProfile, props: { accountUid: 'me', uid: 'ann', hint: '안나', fromChat: false, linkId } }) }

test('opened by the link: the ID of the address, no picture and no bio; opened any other way, masked', async () => {
  answers = { resolveProfileLink: { uid: 'ann', displayName: '안나' } }
  world('me', stranger()); await openLink('me', link); assert.deepEqual(ui().person, { uid: 'ann', hint: '안나', back: null, linkId: 'abcd2345' })
  controller.openPersonInfo('ann', '안나'); assert.deepEqual(ui().person, { uid: 'ann', hint: '안나', back: null }, 'the same person from a group: nothing kept')
  const byLink = open(stranger(), 'abcd2345'); assert.deepEqual(rows(byLink), ['@abcd2345']); assert.ok(byLink.text.includes('서로 연락처에 추가하면 소개와 사진이 표시돼요.'))
  const cover = byLink.all.find(each => typeof each.type === 'function' && each.type.name === 'Avatar')!; assert.equal(cover.props.url, null); byLink.end()
  const other = open(stranger()); assert.deepEqual(rows(other), [masked]); assert.ok(other.text.includes('서로 연락처에 추가하면 Morse ID, 소개와 사진이 표시돼요.')); other.end()
  const unread = open(stranger({ visibility: 'unknown' }), 'abcd2345'); assert.deepEqual(rows(unread), ['@abcd2345'], 'the profile could not be read'); unread.end()
})

test('pressing it copies the ID here, without asking main for one it does not give out', async () => {
  const said: string[] = [], toast = controller.toast, { execCommand, createElement, body } = document, field = { style: {}, value: '', setAttribute() {}, select() {}, remove() {} }
  Object.assign(controller, { toast: (text: string) => { said.push(text) } }); Object.assign(document, { execCommand: () => true, createElement: () => field, body: { append() {} } })
  try {
    const byLink = open(stranger(), 'abcd2345'); calls.length = 0
    ;(byLink.all.find(each => typeof each.type === 'function' && each.type.name === 'InfoRow')!.props.onClick as () => void)(); await settle()
    assert.deepEqual(said, ['Morse ID를 복사했어요.']); assert.equal(field.value, '@abcd2345'); assert.ok(!calls.includes('copyContactId')); byLink.end()
  } finally { Object.assign(controller, { toast }); Object.assign(document, { execCommand, createElement, body }) }
})

test('the words are there in the four languages', () => {
  for (const table of [en, ja, ru] as Record<string, unknown>[]) {
    for (const key of [anyone, anyone + later, one, one + photo, '서로 연락처에 추가하면 소개와 사진이 표시됩니다.', '링크를 연 사람은 내 이름, Morse ID, 소개를 볼 수 있어요', 'Morse ID는 서로 추가한 친구와 내 링크를 연 사람에게 보여요']) assert.equal(typeof table[key], 'string', key)
    assert.equal(Object.keys(table).filter(key => key.includes('내 프로필 링크를 연 사람에게는 Morse ID도 보여요.')).length, 2)
  }
})
