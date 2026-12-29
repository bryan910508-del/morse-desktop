import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { TouchPrompt, type TouchWindow } from '../../src/main/platform/touch-prompt'
import { desktop } from '../../src/renderer/src/app/store'
import { DeletedGate } from '../../src/renderer/src/dialogs/recently-deleted'
import { LockScreen } from '../../src/renderer/src/window/lock-screen'
import type { DesktopSnapshot } from '../../src/shared/model'
import { mounted, settle, type Mounted } from './mounted'

// #1233 (the user, 12-28, 0.241.64): the app was unlocked with the passcode and the Mac's Touch ID window went on standing over it.
// No window is raised here: the native part is a stand-in, and the real one is only read.
const read = (file: string): string => readFileSync(file, 'utf8')
class Standing implements TouchWindow {
  up = 0; asked = 0; answered: ((yes: number) => void) | null = null; late: ((yes: number) => void)[] = []
  ask(_reason: string, answered: (yes: number) => void): void { this.up++; this.asked++; this.answered = answered; this.late.push(answered) }
  cancel(): void { this.up = 0; const answered = this.answered; this.answered = null; answered?.(0) }
}
const noElectron = async (): Promise<never> => { throw new Error('not asked') }

test('a window whose question is over is taken away; it is neither a yes nor a failed try', async () => {
  const window = new Standing(), prompt = new TouchPrompt(() => window, noElectron), asked = prompt.ask('잠금 해제')
  assert.equal(window.up, 1); prompt.cancel(); assert.equal(window.up, 0); assert.equal(await asked, 'taken')
  prompt.cancel(); assert.equal(window.asked, 1, 'nothing up: nothing to take')
})
test('a finger that comes as it is taken away unlocks nothing, nor does it answer the next question', async () => {
  const window = new Standing(), prompt = new TouchPrompt(() => window, noElectron), first = prompt.ask('잠금 해제'), late = window.late[0]!
  prompt.cancel(); const next = prompt.ask('잠금 해제'); late(1); assert.equal(await first, 'taken')
  window.answered!(0); assert.equal(await next, 'no')
})
test('one at a time: a new question takes the older window away; yes and no are said as they are', async () => {
  const window = new Standing(), prompt = new TouchPrompt(() => window, noElectron), first = prompt.ask('a'), second = prompt.ask('b')
  assert.equal(await first, 'taken'); assert.equal(window.up, 1); window.answered!(1); assert.equal(await second, 'yes')
  const third = prompt.ask('c'); window.answered!(0); assert.equal(await third, 'no')
  const broken = new TouchPrompt(() => ({ ask() { throw new Error('no window') }, cancel() {} }), noElectron); assert.equal(await broken.ask('d'), 'no')
})
test('without the native part Electron\'s window asks; one that stays up counts for nothing afterwards', async () => {
  let yes = (): void => {}; const prompt = new TouchPrompt(() => null, () => new Promise<void>(resolve => { yes = resolve }))
  const first = prompt.ask('a'); prompt.cancel(); yes(); assert.equal(await first, 'taken')
  const second = prompt.ask('b'); yes(); assert.equal(await second, 'yes'); assert.equal(await new TouchPrompt(() => null, noElectron).ask('c'), 'no')
})

const locked = (): void => desktop.replace({ revision: 1, appLock: { enabled: true, locked: true, autoLock: 3600, systemUnlock: 'touch-id', systemUnlockEnabled: true, systemUnlockAllowed: true } } as unknown as DesktopSnapshot)
const type = (screen: Mounted): void => (screen.all.find(node => node.type === 'input')!.props.onChange as (event: unknown) => void)({ target: { value: '1' } })
test('the lock screen: it asks as the window comes to the front, not once the passcode has been begun; the button still asks; one taken away makes no wait', async () => {
  const page = globalThis as unknown as { window: Record<string, unknown>; document: { hasFocus?: () => boolean } }, before = page.document.hasFocus
  page.document.hasFocus = () => false; locked()
  let asked = 0, answer = 'taken'; page.window.morse = { appLock: { wait: async () => 0, systemUnlock: async () => { asked++; return answer } } }
  const heard = new Set<() => void>(), { addEventListener, removeEventListener } = page.window
  page.window.addEventListener = (name: string, run: () => void) => { if (name === 'focus') heard.add(run) }; page.window.removeEventListener = (_name: string, run: () => void) => { heard.delete(run) }
  const screen = mounted(createElement(LockScreen)), front = async (): Promise<void> => { for (const run of [...heard]) run(); await settle() }
  try {
    await settle(); assert.equal(asked, 0); await front(); assert.equal(asked, 1); await front(); assert.equal(asked, 2, 'taken away: no second of waiting')
    type(screen); await front(); assert.equal(asked, 2, 'the passcode is being typed')
    const button = (): void => (screen.all.find(node => node.props['aria-label'] === 'Touch ID로 잠금 해제')!.props.onClick as () => void)()
    answer = 'no'; button(); await settle(); assert.equal(asked, 3); button(); await settle(); assert.equal(asked, 3, 'a refused one waits a second')
  } finally { screen.end(); page.document.hasFocus = before; Object.assign(page.window, { addEventListener, removeEventListener }) }
})
test('the deleted chats\' own question takes its window with it, and only while one is up', async () => {
  const page = globalThis as unknown as { window: Record<string, unknown> }; locked()
  let ended = 0, opened = 0, answer = (_yes: boolean): void => {}
  page.window.morse = { appLock: { wait: async () => 0, systemCheck: () => new Promise<boolean>(resolve => { answer = resolve }), endSystemCheck: async () => { ended++ } } }
  const gate = (): Mounted => mounted(createElement(DeletedGate, { onOpen: () => { opened++ } })), press = (screen: Mounted): void => (screen.all.find(node => node.props['aria-label'] === 'Touch ID로 잠금 해제')!.props.onClick as () => void)()
  const left = gate(); await settle(); press(left); left.end(); assert.equal(ended, 1); answer(false); await settle(); assert.equal(opened, 0)
  const passed = gate(); await settle(); press(passed); answer(true); await settle(); assert.equal(opened, 1); passed.end(); assert.equal(ended, 1, 'none up')
})

test('the wiring: unlocked, signed out, locked again and quitting each take it away; nothing calls Electron\'s window but the way without the native part', () => {
  const main = read('src/main/index.ts'), handler = (name: string): string => main.slice(main.indexOf(`handle('${name}'`), main.indexOf('\n  })\n', main.indexOf(`handle('${name}'`)))
  assert.match(handler('app-lock-unlock'), /if \(result === 'correct'\) \{\n\s+touchPrompt\.cancel\(\)/); assert.match(handler('app-lock-sign-out'), /touchPrompt\.cancel\(\)/)
  assert.match(main, /touchPrompt\.cancel\(\); appLock\.lock\(\)/); assert.match(main, /shutdown = 'closing'; touchPrompt\.cancel\(\)/)
  assert.match(handler('app-lock-system-unlock'), /if \(result === 'yes' && lock\.locked\) \{ lock\.unlockBySystem\(\)/); assert.match(handler('app-lock-system-check'), /=== 'yes' && !lock\.locked/)
  assert.equal(main.match(/promptTouchID/g)!.length, 1)
})
test('the native part asks as Electron does, can be taken away, and is built and packed with the others', () => {
  const native = read('native/morse-touch/binding.mm'), compile = read('scripts/compile-scroll.cjs')
  assert.match(native, /\[asking invalidate\]/); assert.match(native, /kSecAccessControlPrivateKeyUsage \| kSecAccessControlUserPresence/); assert.match(native, /LAAccessControlOperationUseKeySign/)
  assert.match(compile, /\['morse-touch', 'morse_touch', \['LocalAuthentication', 'Security', 'Foundation'\]\]/); assert.match(read('package.json'), /"resources\/native\/\*\.node"/)
  assert.match(read('src/main/platform/touch-window.ts'), /if \(process\.platform !== 'darwin'\) return found = null/)
})
