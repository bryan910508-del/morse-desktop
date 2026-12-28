import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mounted, settle, type Drawn } from './mounted'

// #1004 (contracts/1004-privacy-screen.md; the user, 12-26): «메시지» is always there. With the server's rule off it holds the two switches of new chats
// alone; with it on, who may start one too. A switch is kept when it is pressed, the choice with «저장».
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, hasFocus: () => true })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia
const settings = { isPrivate: false, autoDeleteMonths: 0, inviteAddBack: true, hideReadTime: false, archiveAndMuteNewNonContacts: false }
async function messages(own: Record<string, unknown>) {
  page.morse = { language: 'ko', onEvent: () => () => {}, accountPrivacy: async () => settings, ...own }
  const [{ showMessagePrivacyBox, NewChatSwitches }, { Toggle }, { controller }] = await Promise.all([import('../../src/renderer/src/settings/security-boxes'), import('../../src/renderer/src/settings/settings-box'), import('../../src/renderer/src/app/ui')])
  let drawn: unknown; const show = controller.showLayer; controller.showLayer = render => { drawn = render(() => {}); return 'x' }
  try { showMessagePrivacyBox('me') } finally { controller.showLayer = show }
  const box = mounted(drawn as never)
  await settle()
  const inside = box.all.filter((each: Drawn) => each.type === NewChatSwitches); assert.equal(inside.length, 1, 'the switches are in the box')
  const switches = mounted(inside[0]); await settle()
  const words = (): string[] => box.all.filter((each: Drawn) => each.type === 'button' || each.type === 'div').map(each => String(each.props.children)).filter(text => /[가-힣]/.test(text))
  return { end: () => { box.end(); switches.end() }, box, words, radios: () => box.all.filter((each: Drawn) => each.type === 'input' && each.props.type === 'radio'), toggles: () => switches.all.filter((each: Drawn) => each.type === Toggle).map(each => each.props as { label: string; checked: boolean; disabled: boolean; onChange(next: boolean): void }) }
}

test('the rule off on the server: no choice of who, both switches, and nothing to save', async () => {
  const asked: unknown[] = []
  const { end, box, radios, toggles, words } = await messages({ messagePrivacyOn: async () => false, messagePrivacy: async () => { throw new Error('not asked') }, setArchiveUnknown: async (_uid: string, next: boolean) => { asked.push(next); return 'done' } })
  try {
    assert.equal(radios().length, 0); assert.ok(!words().includes('저장')); assert.ok(!box.all.some((each: Drawn) => each.props.role === 'alert'))
    assert.deepEqual(toggles().map(row => [row.label, row.checked, row.disabled]), [['보관하고 알림 끄기', false, false], ['연락처에 자동으로 추가', true, false]])
    toggles()[0]!.onChange(true); await settle(); assert.deepEqual([asked, toggles()[0]!.checked], [[true], true])
  } finally { end() }
})
test('the rule on: the choice with «저장», and the same two switches', async () => {
  const { end, radios, toggles, words } = await messages({ messagePrivacyOn: async () => true, messagePrivacy: async () => 'contacts' })
  try { assert.deepEqual(radios().map((each: Drawn) => each.props.checked), [false, true]); assert.equal(toggles().length, 2); assert.ok(words().some(text => text.includes('저장'))) } finally { end() }
})
test('the rule could not be read: it says so, and the switches are still there', async () => {
  const { end, box, radios, toggles } = await messages({ messagePrivacyOn: async () => { throw new Error('no line') } })
  try { assert.equal(radios().length, 0); assert.ok(box.all.some((each: Drawn) => each.props.role === 'alert')); assert.equal(toggles().length, 2) } finally { end() }
})
