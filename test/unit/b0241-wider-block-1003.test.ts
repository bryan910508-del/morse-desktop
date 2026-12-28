import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { WiderBlocks } from '../../src/main/accounts/wider-blocks'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { executeWiderBlock, widerBlockTable, type WiderBlockCommand } from '../../src/main/storage/wider-block-table'
import { mounted } from './mounted'

// #1003 (contracts/1003-block-other-accounts.md): a block that takes in the person's other accounts.
type Answer = Record<string, unknown> | Error
function world(answers: Answer[], lookMs = 50) {
  const db = new Database(':memory:'); db.exec(widerBlockTable)
  const asked: string[] = []; let told = 0
  const queue = (): WiderBlocks => new WiderBlocks({ store: async <T>(command: WiderBlockCommand) => executeWiderBlock(db, command) as T,
    widen: async uid => { asked.push(uid); const answer = answers.shift() ?? { ok: true }; if (answer instanceof Error) throw answer; return answer }, limitedLate: () => { told++ } }, lookMs)
  return { queue, asked, told: () => told, kept: () => executeWiderBlock(db, { kind: 'wider-blocks-read' }) as string[] }
}
const turn = (ms = 5): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))
const noLine = (): Error => new MorseCallableFailure('not-sent', 'UNAVAILABLE')

test('taken at once: nothing is left, and nothing is said of how many accounts there were', async () => {
  const one = world([{ ok: true, linked: 3 }]), queue = one.queue()
  assert.deepEqual(await queue.add('ann'), { limited: false }); assert.deepEqual(one.asked, ['ann']); assert.deepEqual(one.kept(), []); queue.close()
})

test('the day is full: the one who pressed is told, and it is not asked again', async () => {
  const one = world([{ ok: true, limited: true }]), queue = one.queue()
  assert.deepEqual(await queue.add('ann'), { limited: true }); assert.deepEqual(one.kept(), []); assert.equal(one.told(), 0, 'the box says it')
  queue.retryNow(); await turn(); assert.equal(one.asked.length, 1); queue.close()
})

test('no line: the block stands, the request stays on the device and goes when the line is back or the app starts again', async () => {
  const one = world([noLine(), noLine()]), first = one.queue()
  assert.deepEqual(await first.add('ann'), { limited: false }); assert.deepEqual(one.kept(), ['ann'])
  first.retryNow(); await turn(); assert.equal(one.asked.length, 2); assert.deepEqual(one.kept(), ['ann']); first.close()
  const next = one.queue(); await next.load(); await turn()
  assert.equal(one.asked.length, 3); assert.deepEqual(one.kept(), []); next.close()
})

test('the day is full when nobody is waiting for the answer any more: told once in the window, and it is not asked again', async () => {
  const one = world([noLine(), { ok: true, limited: true }]), queue = one.queue()
  await queue.add('ann'); assert.equal(one.told(), 0); queue.retryNow(); await turn()
  assert.equal(one.told(), 1); assert.deepEqual(one.kept(), []); queue.retryNow(); await turn(); assert.equal(one.asked.length, 2); queue.close()
})

test('the switch is off by now: the request is kept, not asked again in this run, and goes when the app starts again', async () => {
  const one = world([new MorseCallableFailure('answered', 'FAILED_PRECONDITION', 'WIDER_BLOCK_OFF')]), first = one.queue()
  assert.deepEqual(await first.add('ann'), { limited: false }); first.retryNow(); await turn()
  assert.equal(one.asked.length, 1); assert.deepEqual(one.kept(), ['ann']); assert.equal(one.told(), 0); first.close()
  const next = one.queue(); await next.load(); await turn(); assert.equal(one.asked.length, 2); assert.deepEqual(one.kept(), []); next.close()
})

test('an unblock takes the request back, and a block that is gone on the server ends it', async () => {
  const one = world([noLine()]), queue = one.queue()
  await queue.add('ann'); queue.forget('ann'); await turn(); assert.deepEqual(one.kept(), [])
  queue.retryNow(); await turn(); assert.equal(one.asked.length, 1); queue.close()
  const two = world([new MorseCallableFailure('answered', 'FAILED_PRECONDITION', 'NOT_BLOCKED')]), other = two.queue()
  assert.deepEqual(await other.add('ann'), { limited: false }); assert.deepEqual(two.kept(), []); other.close()
})

test('the choice is there only while the switch is on; Enter cancels, and each button says what it does', async () => {
  const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
  const page = new EventTarget() as EventTarget & Record<string, unknown>
  put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, hasFocus: () => true })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
  put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia
  const [{ askBlock, blockedText, BlockChoiceButtons }, { controller }] = await Promise.all([import('../../src/renderer/src/boxes/block-box'), import('../../src/renderer/src/app/ui')])
  const show = controller.showLayer
  // The box that opens, its buttons drawn; `press` does what the button does.
  const asks = async (on: () => Promise<boolean>, press: string): Promise<{ answer: unknown; title: unknown; buttons: string[]; focused: string }> => {
    page.morse = { language: 'ko', onEvent: () => () => {}, widerBlockOn: on }
    let box: { props: Record<string, unknown> } | undefined
    controller.showLayer = ((draw: (close: () => void) => unknown) => { box = draw(() => {}) as typeof box; return 1 }) as typeof show
    const answer = askBlock('me', '민수')
    await turn()
    const buttons = box!.props.buttons as { type: unknown }, drawn = mounted(buttons.type === BlockChoiceButtons ? buttons : { type: () => buttons, props: {} })
    const all = drawn.all.filter(each => each.type === 'button'), focused = all.find(each => each.props['data-autofocus'] !== undefined)
    drawn.press(press)
    return { answer: await answer, title: box!.props.title, buttons: all.map(each => String(each.props.children)), focused: String(focused?.props.children) }
  }
  try {
    const on = async (): Promise<boolean> => true, off = async (): Promise<boolean> => false
    assert.deepEqual(await asks(on, '이 계정만 차단'), { answer: 'one', title: '민수님을 차단할까요?', buttons: ['이 계정만 차단', '다른 계정까지 차단', '취소'], focused: '취소' })
    assert.equal((await asks(on, '다른 계정까지 차단')).answer, 'wider'); assert.equal((await asks(on, '취소')).answer, null)
    assert.deepEqual(await asks(off, '차단'), { answer: 'one', title: '사용자 차단', buttons: ['취소', '차단'], focused: '차단' })
    assert.equal((await asks(() => Promise.reject(new Error('no')), '차단')).answer, 'one', 'a switch that cannot be read asks as before')
  } finally { controller.showLayer = show }
  const { desktop } = await import('../../src/renderer/src/app/store'), said: string[] = [], toast = controller.toast, seen = desktop as unknown as { current: unknown }
  controller.toast = ((text: string) => { said.push(text) }) as typeof toast
  const tell = (): void => { (desktop as unknown as { events: Set<(event: unknown) => void> }).events.forEach(listener => listener({ type: 'wider-block-limited', accountUid: 'me' })) }
  try {
    seen.current = { activeAccountUid: 'other' }; tell(); assert.deepEqual(said, [], 'another account is on screen'); seen.current = { activeAccountUid: 'me' }; tell()
    // The switch is read while the person goes to another account: that window is not asked.
    page.morse = { language: 'ko', onEvent: () => () => {}, widerBlockOn: async () => { await turn(); return true } }
    let boxes = 0; controller.showLayer = (() => { boxes++; return 1 }) as typeof show
    const asked = askBlock('me', '민수'); seen.current = { activeAccountUid: 'other' }
    assert.equal(await asked, null); assert.equal(boxes, 0)
  } finally { controller.toast = toast; controller.showLayer = show; seen.current = null }
  assert.deepEqual(said, [blockedText(true)])
  assert.equal(blockedText(false), '차단했어요.'); assert.equal(blockedText(true), '이 계정은 차단했어요. 다른 계정까지 차단하는 건 오늘 더 할 수 없어요.')
})
