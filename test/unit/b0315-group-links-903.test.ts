import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { featureSwitches } from '../../src/main/api/feature-switch'
import { desktop } from '../../src/renderer/src/app/store'
import { controller } from '../../src/renderer/src/app/ui'
import { showAddMembersBox, tellLeftOut } from '../../src/renderer/src/boxes/group-boxes'
import { showPrivacyRuleBox } from '../../src/renderer/src/settings/security-boxes'
import type { DesktopSnapshot, DialogSummary } from '../../src/shared/model'
import { mounted, settle, type Mounted } from './mounted'

// #903: neither phone opens a group's invite link yet, so while the switch is off nothing here makes or sends one. An inviting row whose link does
// nothing at the other end was found reading the phones (reports/desktop/2026-12-24-march-server-needs.md).
let revision = 0
const link = '링크로 초대', offer = '초대 링크 보내기', counted = (n: number): string => `${n}명은 이 그룹에 추가할 수 없었어요.`
async function shown(on: boolean | null, open: () => unknown): Promise<{ boxes: Mounted[]; toasts: string[] }> {
  desktop.replace({ revision: ++revision, activeAccountUid: 'me' } as unknown as DesktopSnapshot)
  const answers: Record<string, unknown> = { groupInviteLinksOn: async () => { if (on === null) throw new Error('offline'); return on },
    privacyRule: async () => ({ mode: 'contacts', alwaysShareWith: [], neverShareWith: [] }) }
  ;(globalThis as unknown as { window: Record<string, unknown> }).window.morse = new Proxy(answers, { get: (target, name) => target[name as string] ?? (async () => { throw new Error('offline') }) })
  const before = { showLayer: controller.showLayer, toast: controller.toast }, boxes: Mounted[] = [], toasts: string[] = []
  Object.assign(controller, { showLayer: (render: (close: () => void) => unknown) => { boxes.push(mounted(render(() => {}))); return '' }, toast: (text: string) => { toasts.push(text) } })
  try { await open(); await settle() } finally { Object.assign(controller, before) }
  return { boxes, toasts }
}
const group = (createdBy: string) => ({ id: 'g1', kind: 'group', title: 'g', version: '1:0', createdBy, participantUids: ['me', 'a'] }) as unknown as DialogSummary

test('adding people offers the links to the owner while they are on, and to nobody while they are off or not known', async () => {
  for (const [on, by, seen] of [[true, 'me', true], [true, 'a', false], [false, 'me', false], [null, 'me', false]] as const) {
    const { boxes } = await shown(on, () => showAddMembersBox('me', group(by)))
    assert.equal(boxes[0]!.text.includes(link), seen, `${on} ${by}`); boxes[0]!.end()
  }
})

test('those left out by their own rule are offered the link while links are on, and counted with the others while they are off', async () => {
  const on = await shown(true, () => tellLeftOut('me', 'g1', true, ['a', 'b', 'c'], ['b', 'c']))
  assert.deepEqual(on.toasts, [counted(1)]); assert.equal(on.boxes.length, 1); assert.ok(on.boxes[0]!.find(offer)); on.boxes[0]!.end()
  for (const answer of [false, null]) assert.deepEqual(await shown(answer, () => tellLeftOut('me', 'g1', true, ['a', 'b', 'c'], ['b', 'c'])), { boxes: [], toasts: [counted(3)] })
  assert.deepEqual(await shown(true, () => tellLeftOut('me', 'g1', true, ['a'], [])), { boxes: [], toasts: [counted(1)] })
  assert.deepEqual(await shown(true, () => tellLeftOut('me', 'g1', true, [], [])), { boxes: [], toasts: [] })
})

test('the «그룹 초대» setting tells of a link only while links are on; the other settings say what they said', async () => {
  for (const on of [true, false, null]) {
    const { boxes } = await shown(on, () => showPrivacyRuleBox('me', 'groupAdds')), text = boxes[0]!.text; boxes[0]!.end()
    assert.equal(text.includes('바로 추가할 수 없지만, 초대 링크는 보낼 수 있어요.'), on === true, `${on}`); assert.equal(text.includes('허용하지 않은 사람은 나를 그룹에 추가할 수 없어요.'), on !== true, `${on}`)
  }
  const { boxes } = await shown(true, () => showPrivacyRuleBox('me', 'lastSeen')); assert.ok(boxes[0]!.text.includes('마지막 접속을 숨기면')); assert.ok(!boxes[0]!.text.includes('초대 링크')); boxes[0]!.end()
})

test('the group panel’s row waits for the same switch, by the names the contract gives it', () => {
  assert.equal(featureSwitches.group_invite_links, 'groupInviteLinks')
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(panel, /const ownGroup = current\?\.status === 'ready' && !current\.discussion && current\.members\.some\(member => member\.self && member\.owner\)\n\s+const linksOn = useGroupInviteLinks\(accountUid, ownGroup\)/)
  assert.match(panel, /\{owner && plain && linksOn && <ActionRow icon=\{<Link2 size=\{20\} \/>\} label=\{tr\('초대 링크'\)\}/)
})
