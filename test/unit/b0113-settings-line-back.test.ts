import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { mounted, settle, type Drawn } from './mounted'

// The user's eyes (12-25): settings opened with no line. A row whose value could not be read stayed greyed, or without its value, until the page was
// opened again, though the line was back a moment later.
const world = globalThis as unknown as { window: Record<string, unknown> }
test('a settings page opened with no line has its values when the line is back, without being opened again', async () => {
  const [{ desktop }, { NewChatTimerEntry }, { NewChatSwitches }] = await Promise.all([import('../../src/renderer/src/app/store'), import('../../src/renderer/src/settings/settings-box'), import('../../src/renderer/src/settings/security-boxes')])
  const listeners = desktop as unknown as { current: unknown; listeners?: Set<() => void> }
  const line = (link: string): void => { listeners.current = { revision: 1, activeAccountUid: 'opener', link, dialogs: [], preferences: {} }; for (const listener of [...listeners.listeners ?? []]) listener() }
  let up = false; const asked: string[] = []
  const answer = (name: string, value: unknown) => async () => { asked.push(name); if (!up) throw new Error('no line'); return value }
  world.window.morse = { accountPrivacy: answer('privacy', { isPrivate: true, autoDeleteMonths: 6, hideReadTime: false, inviteAddBack: true, archiveAndMuteNewNonContacts: true }), accountAutoDeleteDefault: answer('timer', 86400) }
  line('connecting')
  const page = mounted({ type: NewChatSwitches, props: { accountUid: 'opener' } }), row = mounted({ type: NewChatTimerEntry, props: { accountUid: 'opener' } })
  const toggles = (): unknown[] => page.all.filter((each: Drawn) => typeof each.props.checked === 'boolean').map(each => [each.props.checked, Boolean(each.props.disabled)])
  const timer = (): unknown => row.all.find((each: Drawn) => each.props.label === '자동 삭제 메시지')!.props.detail
  try {
    await settle(); assert.ok(toggles().every(each => (each as unknown[])[1] === true), 'not known yet'); assert.equal(timer(), '새 채팅 기본값')
    up = true; line('ready'); await settle()
    assert.deepEqual([...new Set(toggles().map(each => JSON.stringify(each)))], ['[true,false]'], 'every row has its value and can be pressed'); assert.equal(timer(), '새 채팅 기본값 · 1일 후')
    const before = asked.length; line('connecting'); line('ready'); await settle(); assert.equal(asked.length, before, 'known: not asked again')
  } finally { page.end(); row.end() }
})

// Found by Android (12-25 20:34) after these: the same two on this computer.
test('two-step verification has its row and its page when the line is back', async () => {
  const [{ desktop }, { TwoStepEntry, TwoStepBox }] = await Promise.all([import('../../src/renderer/src/app/store'), import('../../src/renderer/src/settings/two-step-box')])
  const listeners = desktop as unknown as { current: unknown; listeners?: Set<() => void> }
  const line = (link: string): void => { listeners.current = { revision: 1, activeAccountUid: 'opener', link, dialogs: [], preferences: {} }; for (const listener of [...listeners.listeners ?? []]) listener() }
  let up = false
  world.window.morse = { twoStepSettings: async () => { if (!up) throw new Error('no line'); return { enabled: false, available: true, hint: '', resetAt: null } } }
  line('connecting')
  const rows: string[] = [], row = mounted({ type: TwoStepEntry, props: { accountUid: 'opener', render: (detail: string) => { rows.push(detail); return null } } })
  const box = mounted({ type: TwoStepBox, props: { accountUid: 'opener', close: () => {} } })
  try {
    await settle(); assert.deepEqual(rows, []); assert.ok(box.all.some((each: Drawn) => each.props.role === 'alert'), 'says why')
    up = true; line('ready'); await settle()
    assert.equal(rows.at(-1), '꺼짐'); assert.ok(!box.all.some((each: Drawn) => each.props.role === 'alert')); assert.ok(box.all.some((each: Drawn) => each.type === 'button' && each.props.disabled !== true), 'goes on')
  } finally { row.end(); box.end() }
})
test('a profile whose own channels could not be read does not offer to add one: a channel may be linked already', async () => {
  const [{ desktop }, { ProfilePage }] = await Promise.all([import('../../src/renderer/src/app/store'), import('../../src/renderer/src/settings/settings-box')])
  const listeners = desktop as unknown as { current: unknown; listeners?: Set<() => void> }
  let request = ''
  world.window.morse = new Proxy({}, { get: (_target, name) => async (...args: unknown[]) => { if (name === 'openOwnedChannels') request = args[1] as string } })
  const show = (status: string, channels: unknown[]): void => {
    listeners.current = { revision: 1, activeAccountUid: 'opener', link: 'ready', dialogs: [], preferences: {}, contacts: { marks: {} }, personalChannels: { cards: [], owned: { requestId: request, status, channels } },
      selfProfile: { status: 'ready', message: '', saving: false, profile: { uid: 'opener', userId: 'opener1', displayName: '나', bio: '', personalChannelId: 'ch-1', premium: false, hasPhoto: false, version: '1:0' }, photo: { status: 'none', url: null }, photoUpload: { busy: false, status: 'none', progress: 0, history: [] } } }
    for (const listener of [...listeners.listeners ?? []]) listener()
  }
  show('loading', [])
  const page = mounted({ type: ProfilePage, props: { accountUid: 'opener', close: () => {} } }), label = (): unknown => page.all.find((each: Drawn) => each.props.detail === '채널')?.props.label
  try {
    await settle(); show('error', []); await settle(); assert.ok(request); assert.equal(label(), undefined, 'not read: no row')
    show('ready', [{ id: 'ch-1', name: '개발 이야기', subscriberCount: 3 }]); await settle(); assert.equal(label(), '개발 이야기')
  } finally { page.end() }
})
test('every row of the settings that reads its value when it opens asks again', () => {
  const count = (file: string): number => readFileSync(`src/renderer/src/${file}`, 'utf8').match(/\buseRead\(/g)?.length ?? 0
  assert.deepEqual(['settings/settings-box.tsx', 'settings/security-boxes.tsx', 'boxes/auto-delete-box.tsx', 'settings/two-step-box.tsx'].map(count), [6, 6, 1, 2])
})
