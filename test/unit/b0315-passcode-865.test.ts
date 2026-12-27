import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import * as appLock from '../../src/main/platform/app-lock'
import { LocalDataKey } from '../../src/main/platform/local-data-key'
import { desktop } from '../../src/renderer/src/app/store'
import { controller } from '../../src/renderer/src/app/ui'
import { showPasscodeSettings } from '../../src/renderer/src/settings/passcode-boxes'
import { LockScreen } from '../../src/renderer/src/window/lock-screen'
import type { DesktopSnapshot } from '../../src/shared/model'
import { mounted, settle, type Mounted } from './mounted'

// #865 (marketing 12-24, screen texts 26 · 45 · 48): after every fifth wrong passcode the right one is refused too for up to an hour, and the window said «in a
// moment»; making one said nothing of what forgetting it costs; and one whose key was not sealed stood as a lock while the window said it was not saved.
const bridge = (calls: Record<string, unknown>): void => { (globalThis as unknown as { window: Record<string, unknown> }).window.morse = { appLock: calls } }
const field = (screen: Mounted, value: string): void => { const one = screen.all.find(each => typeof each.props.onChange === 'function' && ('value' in each.props))!; (one.props.onChange as (value: unknown) => void)(one.type === 'input' ? { target: { value } } : value) }
// What the wait is, wherever in the tree.
const timer = (screen: Mounted): string => { const one = screen.all.find(each => each.props.role === 'timer'); return one ? String(one.props.children) : '' }

test('the lock screen says how long the wait is, from its fifth wrong passcode and from its start', async t => {
  desktop.replace({ revision: 1, appLock: { enabled: true, locked: true, autoLock: 3600, systemUnlock: 'none', systemUnlockEnabled: false, systemUnlockAllowed: false } } as unknown as DesktopSnapshot)
  t.mock.timers.enable({ apis: ['setInterval'] })
  let left = 0, answer = 'wrong'; bridge({ wait: async () => left, unlock: async () => answer })
  const screen = mounted(createElement(LockScreen)); await settle()
  const enter = async (): Promise<void> => { field(screen, 'x'); (screen.all.find(each => each.type === 'form')!.props.onSubmit as (event: unknown) => void)({ preventDefault() {} }); await settle() }
  await enter(); assert.match(screen.text, /암호가 올바르지 않습니다/); assert.equal(timer(screen), '')
  left = 299_500; await enter(); assert.equal(timer(screen), '5분 후 다시 시도하세요'); assert.doesNotMatch(screen.text, /올바르지|잠시 후/)
  answer = 'flood'; left = 61_400; await enter(); assert.equal(timer(screen), '1분 2초 후 다시 시도하세요')
  screen.end()
  // Opened while one goes on, it is there before anything is typed; and gone when it ends.
  left = 600; const later = mounted(createElement(LockScreen)); await settle(); assert.equal(timer(later), '1초 후 다시 시도하세요')
  const end = performance.now() + 620; while (performance.now() < end) await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(250); assert.equal(timer(later), ''); later.end()
})

test('so does the box that asks for the passcode; the one that makes one says what forgetting it costs', async () => {
  const boxes: unknown[] = [], before = controller.showLayer; Object.assign(controller, { showLayer: (render: (close: () => void) => unknown) => { boxes.push(render(() => {})); return 'x' } })
  try {
    bridge({ wait: async () => 3_600_000, check: async () => 'flood' }); showPasscodeSettings(true)
    const check = mounted(boxes[0]); await settle(); assert.equal(timer(check), '1시간 후 다시 시도하세요'); assert.doesNotMatch(check.text, /모든 계정에서 로그아웃/); check.end()
    showPasscodeSettings(false); const create = mounted(boxes[1]); await settle(); assert.equal(timer(create), '')
    assert.match(create.text, /암호를 잊으면 모든 계정에서 로그아웃해야 하고, 이 컴퓨터의 초안과 보내지 못한 메시지는 지워져요\. 복구 코드가 있는지 먼저 확인해 두세요\./); create.end()
  } finally { Object.assign(controller, { showLayer: before }) }
})

test('a passcode whose key was not sealed is taken back; one that sealed it stays', async () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!; Object.defineProperty(process, 'platform', { value: 'darwin' })
  const directory = await mkdtemp(join(tmpdir(), 'morse-passcode-create-')), started = async () => { const lock = new appLock.AppLock(directory), key = new LocalDataKey(directory); await lock.load(); await key.load(); return { lock, key } }
  try {
    const first = await started(), data = first.key.hex(), protect = first.key.protect.bind(first.key)
    first.key.protect = async () => { throw new Error('no space') }
    await assert.rejects(appLock.createBoth(first.lock, first.key, '1111', false), /no space/); assert.equal(first.lock.enabled, false)
    const again = await started(); assert.equal(again.lock.enabled, false); assert.equal(again.lock.locked, false); assert.equal(again.key.hex(), data)
    // Sealed, and refused after that: without its passcode nothing would open the data.
    first.key.protect = async passcode => { await protect(passcode); throw new Error('late') }
    await assert.rejects(appLock.createBoth(first.lock, first.key, '2222', false), /late/); assert.equal(first.lock.enabled, true)
    const kept = await started(); assert.equal(await appLock.unlockBoth(kept.lock, kept.key, '2222'), 'correct'); assert.equal(kept.key.hex(), data)
    for (let wrong = 0; wrong < 5; wrong++) { assert.equal(kept.lock.waitLeft, 0); await kept.lock.check('no') }
    assert.ok(kept.lock.waitLeft > 50_000 && kept.lock.waitLeft <= 60_000)
  } finally { Object.defineProperty(process, 'platform', platform); await rm(directory, { recursive: true, force: true }) }
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /await createBoth\(lock, requireLocalKey\(\), passcode, touchIdAvailable\)\n\s+void publish\(\); checkAutoLock\(\)/)
})
