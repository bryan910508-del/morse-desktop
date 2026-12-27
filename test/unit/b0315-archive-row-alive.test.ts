import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mounted, settle, type Drawn } from './mounted'

// The join of 0.241.63 (its invite row waits for a later server, server-parts.ts) left the settings of «새 대화» unread: its row was greyed for good, whatever the server.
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, hasFocus: () => true })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia

test('the row of new chats from strangers can be pressed while the invite row is not there, and says what was kept', async t => {
  const [{ AccountPrivacySection, Toggle }, { serverDoes }] = await Promise.all([import('../../src/renderer/src/settings/settings-box'), import('../../src/shared/server-parts')])
  const was = serverDoes.inviteAddBack; serverDoes.inviteAddBack = false; t.after(() => { serverDoes.inviteAddBack = was })
  const asked: boolean[] = []; let answer: 'done' | 'unsupported' = 'done'
  page.morse = { onEvent: () => () => {}, accountPrivacy: async () => ({ isPrivate: false, autoDeleteMonths: 0, inviteAddBack: true, archiveAndMuteNewNonContacts: true }),
    setArchiveUnknown: async (_uid: string, next: boolean) => { asked.push(next); return answer } }
  const section = mounted({ type: AccountPrivacySection, props: { accountUid: 'me' } })
  const row = (): { checked: boolean; disabled: boolean; onChange(next: boolean): void } => {
    const one = section.all.find((each: Drawn) => each.type === Toggle && String(each.props.label).startsWith('연락처가 아닌 사람의 새 대화')); assert.ok(one); return one.props as never }
  assert.equal(row().disabled, true, 'not before it is read')
  await settle(); assert.deepEqual([row().checked, row().disabled], [true, false])
  row().onChange(false); await settle(); assert.deepEqual([asked, row().checked, row().disabled], [[false], false, false])
  // A server before 1-05 does not take it: back to what it was.
  answer = 'unsupported'; row().onChange(true); await settle(); assert.deepEqual([row().checked, row().disabled], [false, false])
  assert.ok(!section.all.some(each => each.type === Toggle && String(each.props.label).startsWith('내 초대로')))
  section.end()
})
