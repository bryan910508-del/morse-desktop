import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AppUpdates } from '../../src/main/platform/app-updates'
import { installFailed } from '../../src/main/platform/install-hold'
import { desktop } from '../../src/renderer/src/app/store'
import { UpdateRequiredLink } from '../../src/renderer/src/auth/intro'
import { controller } from '../../src/renderer/src/app/ui'
import { tellUpdateNotInstalled, updateWords } from '../../src/renderer/src/window/update-bar'
import { UpdateRequiredScreen } from '../../src/renderer/src/window/update-required'
import type { AppUpdateSnapshot } from '../../src/shared/app-updates'
import type { DesktopSnapshot } from '../../src/shared/model'
import { mounted, settle } from './mounted'

// #865 (marketing 12-24, screen texts 21 · 44): every way an update could fail read «the check failed», one that was not installed read nothing, and the sign-in
// screen's «업데이트» showed nothing of what it had set going.
const update = (patch: Partial<AppUpdateSnapshot>): AppUpdateSnapshot => ({ available: true, status: 'idle', version: null, progress: 0, ...patch })
let revision = 0
const show = (patch: Partial<AppUpdateSnapshot>): void => desktop.replace({ revision: ++revision, appUpdate: update(patch), versionGate: { blocked: true, message: null, storeUrl: '' } } as unknown as DesktopSnapshot)
const bridge = (calls: Record<string, unknown>): void => { (globalThis as unknown as { window: Record<string, unknown> }).window.morse = calls }
const download = '업데이트를 내려받지 못했어요. 연결과 남은 저장 공간을 확인한 뒤 다시 눌러 주세요.'

test('what the updater was at when it failed is what is said', () => {
  const updates = Object.assign(Object.create(AppUpdates.prototype) as { fail(): void; value: AppUpdateSnapshot }, { value: update({ status: 'checking' }), changed() {} })
  updates.fail(); assert.deepEqual([updates.value.status, updates.value.failed], ['error', 'check'])
  updates.value = update({ status: 'downloading', progress: .4 }); updates.fail(); assert.deepEqual([updates.value.status, updates.value.failed, updates.value.progress], ['error', 'download', 0])
  updates.fail(); assert.equal(updates.value.failed, 'download', 'told twice, it stays what it was')
  assert.equal(updateWords(updates.value), download); assert.equal(updateWords(update({ status: 'error', failed: 'check' })), '업데이트 확인에 실패했습니다'); assert.equal(updateWords(update({ status: 'error' })), '업데이트 확인에 실패했습니다')
  assert.equal(updateWords(update({ available: false, status: 'error' })), ''); assert.equal(updateWords(update({ status: 'idle' })), '')
})

test('the version that asked to be replaced and opens again was not updated; another one, or nothing asked, was', () => {
  const at = 1_000_000
  assert.equal(installFailed({ from: '1.0.0', at }, '1.0.0', 'darwin', at + 20000), true); assert.equal(installFailed({ from: '1.0.0', at }, '1.0.1', 'darwin', at + 20000), false); assert.equal(installFailed(null, '1.0.0', 'darwin', at), false)
  // Opened by hand while the Windows installer may still be at it: nothing yet, and the next start tells.
  assert.equal(installFailed({ from: '1.0.0', at }, '1.0.0', 'win32', at + 20000), false); assert.equal(installFailed({ from: '1.0.0', at }, '1.0.0', 'win32', at + 60000), true)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /updateNotInstalled = installFailed\(asked, app\.getVersion\(\), process\.platform\)\n\s+if \(updateNotInstalled \|\| asked\?\.from !== app\.getVersion\(\)\) forgetInstallAsked\(/)
  assert.match(main, /handle\('take-update-not-installed', \(\) => \{ const value = updateNotInstalled; updateNotInstalled = false; return value \}\)/)
  assert.match(readFileSync('src/renderer/src/main.tsx', 'utf8'), /const started = ready && \(settled \|\| expired\) && !locked\n\s+useEffect\(\(\) => \{ if \(started\) void tellUpdateNotInstalled\(\) \}, \[started\]\)/)
})

test('told in a box that offers the page, and only then', async () => {
  const layers: unknown[] = [], opened: string[] = [], before = controller.showLayer; let failed = false
  Object.assign(controller, { showLayer: (render: (close: () => void) => unknown) => { layers.push(render(() => {})); return 'x' } }); bridge({ takeUpdateNotInstalled: async () => failed, openUpdatePage: async () => { opened.push('page') } })
  await tellUpdateNotInstalled(); assert.equal(layers.length, 0)
  failed = true; const told = tellUpdateNotInstalled(); await settle(); const box = mounted({ type: () => layers[0], props: {} })
  assert.match(box.text, /업데이트를 설치하지 못했어요\. 다시 업데이트하거나 내려받기 페이지에서 새 버전을 받아 주세요\./); box.press('내려받기 페이지 열기'); await told; assert.deepEqual(opened, ['page']); box.end()
  Object.assign(controller, { showLayer: before })
})

test('the sign-in screen shows what its button set going, and the page where that ends without a new version', () => {
  let asked = 0; bridge({ updateApplication: async () => { asked++ } })
  const at = (patch: Partial<AppUpdateSnapshot>) => { show({ status: 'idle' }); const link = mounted(createElement(UpdateRequiredLink)); assert.equal(link.text, '업데이트', 'nothing until it is pressed'); show(patch); link.press('업데이트'); const text = link.text, off = link.find('업데이트').props.disabled === true; link.end(); return { text, off } }
  assert.deepEqual(at({ status: 'checking' }), { text: '업데이트업데이트 확인 중…', off: true }); assert.deepEqual(at({ status: 'downloading', progress: .5 }), { text: '업데이트업데이트 내려받는 중… 50%', off: true })
  assert.deepEqual(at({ status: 'error', failed: 'download' }), { text: `업데이트${download}내려받기 페이지 열기`, off: false }); assert.deepEqual(at({ status: 'latest' }), { text: '업데이트내려받기 페이지 열기', off: false }); assert.equal(asked, 4)
  const intro = readFileSync('src/renderer/src/auth/intro.tsx', 'utf8'); assert.equal(intro.split('{auth.updateRequired && !error && <UpdateRequiredLink />}').length - 1, 2)
})

test('a version that may no longer run does not say it cannot connect, nor that it is the latest', () => {
  show({ status: 'latest' }); const screen = renderToStaticMarkup(createElement(UpdateRequiredScreen))
  assert.match(screen, /계속 쓰려면 최신 버전으로 업데이트해 주세요\. 보내지 않은 메시지와 초안은 그대로 있습니다\./); assert.doesNotMatch(screen, /최신 버전입니다|연결할 수/); assert.match(screen, /내려받기 페이지 열기/)
})
