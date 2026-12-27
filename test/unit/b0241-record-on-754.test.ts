import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import * as React from 'react'
import type { HeldRef } from '../../src/renderer/src/history/record-button'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { VoiceCaptures } from '../../src/main/platform/voice-captures'

// #754 (the user, 12-24: «권장대로해라»): a recording was thrown away as soon as its window was left, covered or hidden, also one
// locked to go on by itself. tdesktop looks at no window while it records (history_view_voice_record_bar.cpp), and at the longest
// length it stops to be listened to (:2652-2658). The components run here as React would run them, on stand-ins for the devices.
type Element = { type: unknown; props: Record<string, unknown> }
const flat = (node: unknown): Element[] => Array.isArray(node) ? node.flatMap(flat) : node && typeof node === 'object' && 'props' in node ? [node as Element, ...flat((node as Element).props.children)] : []
const wrote = (node: unknown): string => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(wrote).join('') : node && typeof node === 'object' && 'props' in node ? wrote((node as Element).props.children) : ''

let now = 0, focused = true
const toasts: string[] = [], calls: string[] = [], keptWith: unknown[][] = [], painted = { count: 0 }
const page = new EventTarget() as EventTarget & Record<string, unknown>, paper = new EventTarget() as EventTarget & Record<string, unknown>
class Recorder {
  static isTypeSupported = (): boolean => true
  static last: Recorder
  state = 'inactive'; ondataavailable: ((event: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null; onerror: (() => void) | null = null; audioBitsPerSecond = 64000
  constructor() { Recorder.last = this }
  start(): void { this.state = 'recording' }
  stop(): void { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['sound']) }); queueMicrotask(() => this.onstop?.()) }
}
const track = () => ({ stop() { calls.push('device off') }, addEventListener() {}, getSettings: () => ({ sampleRate: 48000 }) })
const stream = () => { const audio = [track()], video = [track()]; return { getAudioTracks: () => audio, getVideoTracks: () => video, getTracks: () => [...audio, ...video] } }
const context2d = { setTransform() {}, drawImage() { painted.count++ } }
Object.assign(paper, { hasFocus: () => focused, hidden: false, documentElement: { style: {} }, createElement: () => ({ getContext: () => context2d, captureStream: stream, toDataURL: () => 'data:image/jpeg;base64,QUJD' }) })
let events: ((event: Record<string, unknown>) => void)[] = []
const answers = (name: string, give: (...args: never[]) => unknown = () => undefined) => async (...args: unknown[]) => { calls.push(name); return give(...args as never[]) }
page.morse = {
  onEvent: (listen: (event: Record<string, unknown>) => void) => { events.push(listen); return () => { events = events.filter(each => each !== listen) } },
  recordVoiceStep: () => {}, beginVoiceCapture: answers('begin'), activateVoiceCapture: answers('activate'), releaseVoiceCapture: answers('release'), beginInquiryVoice: answers('begin'), activateInquiryVoice: answers('activate'),
  finishVoiceCapture: answers('finish', () => ({ id: 'x', chatId: 'c1', url: 'morse://x', bytes: 5, sha256: 'a'.repeat(64), expiresAt: Date.now() + 600000 })),
  finishInquiryVoice: answers('finish', () => ({ id: 'x', chatId: 'c1', url: 'morse://x', bytes: 5, sha256: 'a'.repeat(64), expiresAt: Date.now() + 600000 })),
  sendVoiceCapture: answers('send', () => 'queued'), keepVoiceCapture: answers('keep', (...given: unknown[]) => { keptWith.push(given); return { chatId: 'c1', revision: 'r1', voice: { id: 'x' } } })
}
class Sound { static last: Sound; constructor() { Sound.last = this } error: unknown = null; loads = 0; plays = 0; duration = 60; paused = true; onloadedmetadata: (() => void) | null = null; set src(_url: string) { queueMicrotask(() => this.onloadedmetadata?.()) } removeAttribute(): void {} load(): void { this.loads++; this.error = null } pause(): void {} async play(): Promise<void> { if (this.error) throw new Error('refused'); this.plays++;} }
class Meter { createAnalyser() { return { fftSize: 0, getFloatTimeDomainData() {} } } createMediaStreamSource() { return { connect() {} } } async close(): Promise<void> {} }
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
put('window', page); put('document', paper); put('navigator', { mediaDevices: { getUserMedia: async () => { calls.push('device on'); return stream() }, addEventListener() {}, enumerateDevices: async () => [] }, language: 'ko', platform: 'MacIntel', userAgent: '' })
put('MediaRecorder', Recorder); put('MediaStream', class { constructor() { return stream() } }); put('AudioContext', Meter); put('Audio', Sound); put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} })
put('requestAnimationFrame', () => 0); put('cancelAnimationFrame', () => {}); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia
Object.defineProperty(performance, 'now', { value: () => now, configurable: true })
const loaded = Promise.all([import('../../src/renderer/src/history/voice-record'), import('../../src/renderer/src/history/round-video-record'), import('../../src/renderer/src/channels/inquiry-voice'), import('../../src/renderer/src/history/record-button'), import('../../src/renderer/src/app/ui')])

const internals = (React as unknown as Record<string, { H: unknown }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!
const camera = { srcObject: null, videoWidth: 1280, videoHeight: 720, async play() {}, requestVideoFrameCallback: () => 1, cancelVideoFrameCallback() {} }
function mount<P>(component: (props: P) => unknown, props: P) {
  const slots: { value?: unknown; deps?: unknown[]; end?: (() => void) | void }[] = []
  let at = 0, tree: unknown, waiting: (() => void)[] = [], gone = false, busy = false, again = false
  const slot = () => slots[at] ? slots[at++]! : (slots.push({}), slots[at++]!)
  const effect = (run: () => (() => void) | void, deps?: unknown[]): void => {
    const mine = slot(), same = mine.deps && deps && deps.length === mine.deps.length && deps.every((each, index) => Object.is(each, mine.deps![index]))
    if (!same) { mine.deps = deps ?? undefined; waiting.push(() => { mine.end?.(); mine.end = run() }) }
  }
  const hooks = {
    useState: (init: unknown) => { const mine = slot(); if (!('value' in mine)) mine.value = typeof init === 'function' ? (init as () => unknown)() : init
      return [mine.value, (next: unknown) => { const value = typeof next === 'function' ? (next as (old: unknown) => unknown)(mine.value) : next; if (!Object.is(value, mine.value)) { mine.value = value; render() } }] },
    useRef: (value: unknown) => { const mine = slot(); if (!('value' in mine)) mine.value = { current: value }; return mine.value }, useEffect: effect, useLayoutEffect: effect,
    useMemo: (make: () => unknown) => make(), useCallback: (f: unknown) => f, useSyncExternalStore: (_s: unknown, get: () => unknown) => get(), useContext: (context: { _currentValue?: unknown }) => context._currentValue
  }
  const render = (): void => {
    if (gone) return
    if (busy) { again = true; return }
    busy = true
    do {
      again = false; at = 0; const before = internals.H; internals.H = hooks
      try { tree = component(props) } finally { internals.H = before }
      for (const each of flat(tree)) { const ref = each.props.ref as { current: unknown } | undefined; if (each.type === 'video' && ref) ref.current = camera }
      const runs = waiting; waiting = []; for (const run of runs) run()
    } while (again)
    busy = false
  }
  render()
  return { get all() { return flat(tree) }, get text() { return wrote(tree) }, get labels() { return flat(tree).filter(each => each.type === 'button' && !each.props.disabled).map(each => each.props['aria-label']) }, end() { gone = true; for (const each of slots) each.end?.() } }
}
const settle = async (): Promise<void> => { for (let i = 0; i < 60; i++) await Promise.resolve(); await new Promise(resolve => setImmediate(resolve)); for (let i = 0; i < 60; i++) await Promise.resolve() }
async function start(): Promise<Awaited<typeof loaded>> {
  const all = await loaded; toasts.length = 0; calls.length = 0; focused = true; now = 0; Object.assign(paper, { hidden: false })
  ;(all[4].controller as unknown as { toast(text: string): void }).toast = text => { toasts.push(text) }
  mock.timers.reset(); mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] }); return all
}
const leave = (): void => { focused = false; Object.assign(paper, { hidden: true }); page.dispatchEvent(new Event('blur')); paper.dispatchEvent(new Event('visibilitychange')) }
const back = (): void => { focused = true; Object.assign(paper, { hidden: false }); page.dispatchEvent(new Event('focus')); paper.dispatchEvent(new Event('visibilitychange')) }
const pass = async (ms: number): Promise<void> => { now += ms; mock.timers.tick(ms); await settle() }
const surface = (sent: number[]) => ({ surface: 'chat' as const, place: 'me\nchat\nc1', begin: async () => { calls.push('begin') }, activate: async () => { calls.push('activate') }, rest: async () => { calls.push('rest') }, send: async (_id: string, bytes: Uint8Array) => { sent.push(bytes.length) } })

test('#754 a voice and a video message go on recording while the window is left, covered and come back to', async () => {
  const [voice, round, inquiry] = await start()
  for (const [name, bar] of [
    ['voice', () => mount(voice.VoiceRecordBar, { accountUid: 'me', chatId: 'c1', reply: () => ({ status: 'none', selection: null }) as never, onSaved() {}, onClose() { calls.push('closed') } })],
    ['inquiry voice', () => mount(inquiry.InquiryVoiceBar, { accountUid: 'me', requestId: 'r1', inquiryId: 'i1', async onSend() {}, onClose() { calls.push('closed') } })],
    ['video', () => mount(round.RoundVideoRecorder, { target: surface([]), onClose() { calls.push('closed') } })]
  ] as const) {
    calls.length = 0; const shown = bar(); await settle(); assert.equal(Recorder.last.state, 'recording', name)
    leave(); await pass(20000); back(); await pass(1000)
    assert.equal(Recorder.last.state, 'recording', name); assert.deepEqual(toasts, [], name); assert.ok(!calls.includes('closed') && !calls.includes('device off'), name)
    assert.match(shown.text, /0:21/, name); shown.end(); await settle(); assert.ok(calls.includes('device off'), `${name}: the devices go off with the bar`)
  }
  mock.timers.reset()
})

test('#754 a button still held when the window is left locks the recording, also before its bar is there', async () => {
  const [, , , button] = await start(), area = { getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 100 }) } as never
  const press = async (): Promise<HeldRef> => {
    let held: HeldRef | null = null
    const shown = mount(button.RecordButton, { choice: { recordVideoMessages: false, availability: 'audio', mode: 'voice' }, disabled: false, area: () => area, onHold: next => { held = next } })
    ;(shown.all[0]!.props.onPointerDown as (event: unknown) => void)({ button: 0, clientX: 10, clientY: 10, preventDefault() {} }); await pass(300); return held!
  }
  const log: string[] = [], api = { release: (send: boolean) => { log.push(send ? 'send' : 'cancel') }, lock: () => { log.push('lock') } }
  const up = (): void => { const event = new Event('pointerup'); Object.assign(event, { clientX: 10, clientY: 10 }); page.dispatchEvent(event) }
  const ready = await press(); button.takeHold(ready, api); leave(); up(); assert.deepEqual(log.splice(0), ['lock'], 'the release after it neither sends nor cancels')
  const early = await press(); leave(); up(); button.takeHold(early, api); assert.deepEqual(log.splice(0), ['lock'])
  const held = await press(); button.takeHold(held, api); up(); assert.deepEqual(log.splice(0), ['send'], 'in front, a release sends as before')
  mock.timers.reset()
})

test('#899 Enter and Space on the button record, locked from the start, and do not change voice to video; a key kept down starts one', async () => {
  const [, , , button] = await start(), log: string[] = []
  for (const [key, repeat, disabled, starts] of [['Enter', false, false, 1], [' ', false, false, 1], ['Enter', true, false, 0], ['Enter', false, true, 0], ['Tab', false, false, 0]] as const) {
    const holds: HeldRef[] = []; let kept = true; calls.length = 0; toasts.length = 0
    const shown = mount(button.RecordButton, { choice: { recordVideoMessages: false, availability: 'videoAndAudio', mode: 'voice' }, disabled, area: () => null, onHold: next => { holds.push(next) } })
    ;(shown.all[0]!.props.onKeyDown as (event: unknown) => void)({ key, repeat, preventDefault() { kept = false } }); await settle(); shown.end()
    assert.equal(holds.length, starts, `${key} ${repeat} ${disabled}`); assert.equal(kept, key === 'Tab', key); assert.deepEqual(toasts, [], 'the choice is not turned over')
    for (const held of holds) { button.takeHold(held, { release: () => { log.push('release') }, lock: () => { log.push('lock') } }); assert.deepEqual(log.splice(0), ['lock'], key) }
  }
  mock.timers.reset()
})

test('#754 · #857 at the longest length a recording stops and waits to be sent by hand, its window in front or left', async () => {
  const [voice, round, inquiry] = await start(), said = '음성 메시지는 1분까지 녹음할 수 있어요. 듣고 나서 보내 주세요.'
  for (const away of [false, true]) for (const held of [false, true]) {
    const where = `${away ? 'left' : 'in front'}, ${held ? 'held' : 'locked'}`, hold = (): { held?: HeldRef } => held ? { held: { api: null, pending: null } } : {}
    const lines: string[] = [], spoken = async (request: { captureId: string }) => { lines.push(request.captureId) }
    for (const [name, bar] of [
      ['voice', (given: { held?: HeldRef }) => mount(voice.VoiceRecordBar, { accountUid: 'me', chatId: 'c1', reply: () => ({ status: 'none', selection: null }) as never, ...given, onSaved() {}, onClose() { calls.push('closed') } })],
      ['inquiry voice', (given: { held?: HeldRef }) => mount(inquiry.InquiryVoiceBar, { accountUid: 'me', requestId: 'r1', inquiryId: 'i1', ...given, onSend: spoken as never, onClose() { calls.push('closed') } })]
    ] as const) {
      calls.length = 0; toasts.length = 0; back(); const given = hold(), shown = bar(given); await settle()
      if (away) leave(); await pass(60000); await settle()
      // The button is let go only now: it neither sends nor throws away what has stopped, whichever side it is let go on.
      given.held?.api?.release(true); given.held?.api?.release(false); await settle()
      assert.ok(!calls.includes('send') && !lines.length && !calls.includes('closed'), `${name}, ${where}`); assert.deepEqual(toasts, [said], `${name}, ${where}`); assert.ok(calls.includes('device off'), `${name}, ${where}`)
      assert.ok(shown.labels.includes('음성 메시지 보내기') && shown.labels.includes('녹음 삭제'), `${name}, ${where}: ${String(shown.labels)}`); shown.end(); await settle()
    }
    calls.length = 0; toasts.length = 0; back(); const sent: number[] = [], given = hold(), circle = mount(round.RoundVideoRecorder, { target: surface(sent), ...given, onClose() { calls.push('closed') } }); await settle()
    if (away) leave(); await pass(60000); await settle(); given.held?.api?.release(true); given.held?.api?.release(false); await settle()
    assert.deepEqual(sent, [], where); assert.ok(calls.includes('device off') && calls.includes('rest') && !calls.includes('closed'), where); assert.doesNotMatch(circle.text, /보내지 못했어요/); assert.deepEqual(toasts, ['영상 메시지는 1분까지 찍을 수 있어요. 보고 나서 보내 주세요.'], where)
    back(); (circle.all.find(each => each.props['aria-label'] === '영상 메시지 보내기')!.props.onClick as () => void)(); await settle(); assert.deepEqual(sent, [5]); assert.ok(calls.includes('closed'))
    circle.end(); await settle()
  }
  mock.timers.reset()
})

test('#854 Escape asks before it throws away what is being listened to, and cancels at once what still records', async () => {
  const [voice, round, inquiry, , ui] = await start(), { dispatchShortcut } = await import('../../src/renderer/src/app/shortcuts')
  const controller = ui.controller as unknown as { showLayer: unknown }, before = controller.showLayer, asked: { text: string; press(label: string): void }[] = []
  controller.showLayer = (render: (close: () => void) => unknown, options: { onClose?(): void }) => {
    const box = render(() => options.onClose?.()), all = [...flat(box), ...flat((box as Element).props.buttons)]
    asked.push({ text: wrote(box), press: label => { (all.find(each => each.type === 'button' && wrote(each) === label)!.props.onClick as () => void)() } }); return 'layer'
  }
  for (const [name, question, bar] of [
    ['voice', '녹음한 음성 메시지를 버릴까요?', () => mount(voice.VoiceRecordBar, { accountUid: 'me', chatId: 'c1', reply: () => ({ status: 'none', selection: null }) as never, onSaved() {}, onClose() { calls.push('closed') } })],
    ['inquiry voice', '녹음한 음성 메시지를 버릴까요?', () => mount(inquiry.InquiryVoiceBar, { accountUid: 'me', requestId: 'r1', inquiryId: 'i1', async onSend() {}, onClose() { calls.push('closed') } })],
    ['video', '찍은 영상 메시지를 버릴까요?', () => mount(round.RoundVideoRecorder, { target: surface([]), onClose() { calls.push('closed') } })]
  ] as const) {
    calls.length = 0; asked.length = 0; let shown = bar(); await settle(); await pass(2000)
    assert.equal(dispatchShortcut('back'), true, name); assert.ok(calls.includes('closed') && calls.includes('device off'), name); assert.equal(asked.length, 0, `${name}: still recording, not asked`); shown.end(); await settle()
    calls.length = 0; shown = bar(); await settle(); await pass(60000); await settle()
    assert.equal(dispatchShortcut('back'), true, name); await settle(); assert.deepEqual(asked.map(each => each.text), [question], name); assert.ok(!calls.includes('closed'), `${name}: kept until answered`)
    asked[0]!.press('취소'); await settle(); assert.ok(!calls.includes('closed'), `${name}: kept`)
    dispatchShortcut('back'); asked[1]!.press('버리기'); await settle(); assert.equal(calls.filter(each => each === 'closed').length, 1, name); shown.end(); await settle()
  }
  controller.showLayer = before; mock.timers.reset()
})

test('#754 the app\'s lock, the computer\'s lock and its sleep still end a recording', async () => {
  const [voice] = await start(), begun: { id: string }[] = [], morse = page.morse as Record<string, unknown>, before = morse.beginVoiceCapture
  morse.beginVoiceCapture = async (_uid: string, target: { id: string }) => { begun.push(target) }
  const shown = mount(voice.VoiceRecordBar, { accountUid: 'me', chatId: 'c1', reply: () => ({ status: 'none', selection: null }) as never, onSaved() {}, onClose() { calls.push('closed') } }); await settle(); leave()
  for (const listen of [...events]) listen({ type: 'voice-capture-revoked', id: begun[0]!.id })
  assert.ok(calls.includes('closed')); shown.end(); morse.beginVoiceCapture = before; mock.timers.reset()
})

// Every bar, at every moment its grant may end: the microphone and the camera are off afterwards. The two voice bars closed with the
// microphone still on (told to close, their recording counted as finished, and nothing let the input go).
test('#754 whatever ends the grant lets the microphone and the camera go, whenever it comes', async () => {
  const [voice, round, inquiry] = await start(), morse = page.morse as Record<string, unknown>, devices = navigator.mediaDevices as unknown as { getUserMedia: unknown }
  const before = { voice: morse.beginVoiceCapture, inquiry: morse.beginInquiryVoice, on: morse.activateVoiceCapture, onInquiry: morse.activateInquiryVoice, open: devices.getUserMedia }
  let id = '', inputs: { live: boolean }[] = [], hold: 'open' | 'activate' | null = null, go = (): void => {}
  const wait = (when: 'open' | 'activate') => hold === when ? new Promise<void>(resolve => { go = resolve }) : Promise.resolve()
  devices.getUserMedia = async () => {
    await wait('open'); const made = stream(), own = made.getTracks().map(() => ({ live: true })); inputs.push(...own)
    made.getTracks().forEach((each, index) => { const stop = each.stop; each.stop = () => { own[index]!.live = false; stop() } }); return made
  }
  morse.beginVoiceCapture = async (_uid: string, target: { id: string }) => { id = target.id }; morse.beginInquiryVoice = async (_uid: string, target: { captureId: string }) => { id = target.captureId }
  morse.activateVoiceCapture = morse.activateInquiryVoice = () => wait('activate')
  const circle = { ...surface([]), begin: async (captureId: string) => { id = captureId }, activate: () => wait('activate') }
  for (const [name, bar] of [
    ['voice', () => mount(voice.VoiceRecordBar, { accountUid: 'me', chatId: 'c1', reply: () => ({ status: 'none', selection: null }) as never, onSaved() {}, onClose() { calls.push('closed') } })],
    ['inquiry voice', () => mount(inquiry.InquiryVoiceBar, { accountUid: 'me', requestId: 'r1', inquiryId: 'i1', async onSend() {}, onClose() { calls.push('closed') } })],
    ['video', () => mount(round.RoundVideoRecorder, { target: circle, onClose() { calls.push('closed') } })]
  ] as const) for (const moment of ['open', 'activate', null] as const) {
    const where = `${name}, ${moment ?? 'recording'}`; calls.length = 0; toasts.length = 0; inputs = []; hold = moment; go = () => {}
    const shown = bar(); await settle(); if (!moment) { assert.equal(Recorder.last.state, 'recording', where); leave() }
    for (const listen of [...events]) listen({ type: 'voice-capture-revoked', id })
    shown.end(); await settle(); hold = null; go(); await settle(); back()
    assert.equal(inputs.length, 2, where); assert.deepEqual(inputs.filter(each => each.live), [], `${where}: nothing is left on`)
    if (!moment) assert.equal(Recorder.last.state, 'inactive', where)
    assert.equal(calls.filter(each => each === 'closed').length, 1, where); assert.equal(toasts.length, 1, where)
  }
  // Refused by the system while its question had taken the window's focus: it ends with the reason, as before.
  devices.getUserMedia = async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }) }
  calls.length = 0; toasts.length = 0; const refused = mount(voice.VoiceRecordBar, { accountUid: 'me', chatId: 'c1', reply: () => ({ status: 'none', selection: null }) as never, onSaved() {}, onClose() { calls.push('closed') } }); leave(); await settle()
  assert.ok(calls.includes('closed')); assert.equal(toasts.length, 1); refused.end()
  Object.assign(morse, { beginVoiceCapture: before.voice, beginInquiryVoice: before.inquiry, activateVoiceCapture: before.on, activateInquiryVoice: before.onInquiry }); devices.getUserMedia = before.open; mock.timers.reset()
})

const tell = (type: string, id: string, more: object = {}): void => { for (const listen of [...events]) listen({ type, id, ...more }) }
test('#854 a lock stops a chat\'s voice and keeps it: recorded, listened to, or on its way', async () => {
  const [voice] = await start(), morse = page.morse as Record<string, unknown>, before = { begin: morse.beginVoiceCapture, send: morse.sendVoiceCapture, finish: morse.finishVoiceCapture }; let id = ''
  morse.beginVoiceCapture = async (_uid: string, target: { id: string }) => { id = target.id }
  const saved: unknown[] = [], bar = () => mount(voice.VoiceRecordBar, { accountUid: 'me', chatId: 'c1', reply: () => ({ status: 'none', selection: null }) as never, onSaved: (record: unknown) => { saved.push(record) }, onClose() { calls.push('closed') } })
  const press = (shown: ReturnType<typeof mount>, label: string): void => { (shown.all.find(each => each.props['aria-label'] === label)!.props.onClick as () => void)() }
  const over = (where: string, shown: ReturnType<typeof mount>): void => {
    assert.equal(keptWith.length, 1, where); assert.equal(saved.length, 1, where); assert.equal(calls.filter(each => each === 'closed').length, 1, where); assert.ok(calls.includes('device off') && !calls.includes('release'), `${where}: ${String(calls)}`); assert.deepEqual(toasts, [], where); shown.end()
  }
  const fresh = async (): Promise<ReturnType<typeof mount>> => { calls.length = 0; toasts.length = 0; keptWith.length = 0; saved.length = 0; const shown = bar(); await settle(); await pass(7000); return shown }
  // Still recording: the devices go off, and what was said is handed over with it. The grant's end after it changes nothing.
  let shown = await fresh(); tell('voice-capture-locked', id); tell('voice-capture-locked', id); await settle(); tell('voice-capture-revoked', id); over('recording', shown)
  assert.deepEqual(keptWith[0]!.slice(2), [{ duration: 7 }, new Uint8Array(5)], 'its bytes, wiped once they are kept'); assert.ok(!calls.includes('finish') && !calls.includes('send'))
  // Listened to: only its length goes, the main process has the rest.
  shown = await fresh(); press(shown, '멈추고 들어보기'); await settle(); tell('voice-capture-locked', id); await settle(); over('listened to', shown); assert.deepEqual(keptWith[0]!.slice(2), [{ duration: 60 }, undefined])
  // Being finished to be sent: it does not go by itself under the lock.
  shown = await fresh(); press(shown, '음성 메시지 보내기'); tell('voice-capture-locked', id); await settle(); over('on its way', shown); assert.ok(!calls.includes('send'))
  // Refused by the lock at the last step, and taken before it: the one is kept, the other is sent.
  morse.sendVoiceCapture = async () => { calls.push('send'); tell('voice-capture-locked', id); throw new Error('locked') }
  shown = await fresh(); press(shown, '음성 메시지 보내기'); await settle(); over('refused by the lock', shown)
  morse.sendVoiceCapture = async () => { calls.push('send'); tell('voice-capture-locked', id); return 'queued' }
  shown = await fresh(); press(shown, '음성 메시지 보내기'); await settle(); assert.equal(keptWith.length, 0); assert.ok(calls.includes('closed')); shown.end(); morse.sendVoiceCapture = before.send
  // The app's lock takes the bar away in the same moment: what it was handing over still gets there.
  shown = await fresh(); tell('voice-capture-locked', id); shown.end(); await settle(); assert.equal(keptWith.length, 1); assert.ok(!calls.includes('release') && calls.includes('device off'))
  // Not kept: closed, and said.
  const keep = morse.keepVoiceCapture; morse.keepVoiceCapture = async () => { throw new Error('full') }
  shown = await fresh(); tell('voice-capture-locked', id); await settle(); assert.deepEqual(toasts, ['녹음을 더 이상 사용할 수 없어 닫았습니다.']); assert.ok(calls.includes('closed') && calls.includes('release')); shown.end()
  Object.assign(morse, { keepVoiceCapture: keep, beginVoiceCapture: before.begin }); mock.timers.reset()
})

test('#854 the computer\'s lock leaves an inquiry\'s voice and a video message stopped in their bars', async () => {
  const [, round, inquiry] = await start(), morse = page.morse as Record<string, unknown>, before = morse.beginInquiryVoice; let id = ''
  morse.beginInquiryVoice = async (_uid: string, target: { captureId: string }) => { id = target.captureId }
  calls.length = 0; toasts.length = 0; const sent: string[] = []
  const spoken = mount(inquiry.InquiryVoiceBar, { accountUid: 'me', requestId: 'r1', inquiryId: 'i1', onSend: (async () => { sent.push('voice') }) as never, onClose() { calls.push('closed') } }); await settle(); await pass(5000)
  tell('voice-capture-locked', id); await settle(); assert.ok(calls.includes('device off') && calls.includes('finish') && !calls.includes('closed')); assert.deepEqual(sent, [])
  await pass(3_600_000); assert.ok(!calls.includes('closed'), 'an hour under the lock takes nothing away')
  tell('voice-capture-back', id, { expiresAt: Date.now() + 600000 }); await pass(500000); assert.ok(!calls.includes('closed')); assert.ok(spoken.labels.includes('음성 메시지 보내기'))
  await pass(200000); assert.ok(calls.includes('closed'), 'its time runs again'); spoken.end()
  calls.length = 0; toasts.length = 0; const videos: number[] = [], circle = mount(round.RoundVideoRecorder, { target: { ...surface(videos), begin: async (captureId: string) => { id = captureId } }, onClose() { calls.push('closed') } }); await settle(); await pass(5000)
  tell('voice-capture-locked', id); await settle(); assert.ok(calls.includes('rest') && calls.includes('device off') && !calls.includes('closed')); assert.deepEqual(videos, []); assert.deepEqual(toasts, [])
  ;(circle.all.find(each => each.props['aria-label'] === '영상 메시지 보내기')!.props.onClick as () => void)(); await settle(); assert.deepEqual(videos, [5]); circle.end()
  morse.beginInquiryVoice = before; mock.timers.reset()
})

// #869: the app's own lock draws its screen in place of the room, and took an inquiry's voice and every video message with the bar.
let revision = 0
const desk = async (locked: boolean, uid: string | null = 'me'): Promise<void> => { (await import('../../src/renderer/src/app/store')).desktop.replace({ revision: ++revision, activeAccountUid: uid, appLock: { locked } } as never) }
const pressed = (shown: ReturnType<typeof mount>, label: string): void => { (shown.all.find(each => each.props['aria-label'] === label)!.props.onClick as () => void)() }

test('#869 an inquiry\'s voice waits through the app\'s lock and is there with its room, to be heard and sent as the same message', async () => {
  const [, , inquiry] = await start(), resting = await import('../../src/renderer/src/history/resting-recording'), morse = page.morse as Record<string, unknown>, before = morse.beginInquiryVoice; let id = ''
  morse.beginInquiryVoice = async (_uid: string, target: { captureId: string }) => { id = target.captureId }
  const place = resting.restingPlace('me', 'inquiry', 'i1'), sent: { captureId: string; messageId: string; duration: number; waveform: number[] }[] = []; let refuse = false
  const open = (requestId = 'r1') => { const kept = resting.restingAt(place); return mount(inquiry.InquiryVoiceBar, { accountUid: 'me', requestId, inquiryId: 'i1', resume: kept?.kind === 'voice' ? kept : undefined,
    onSend: (async (request: never) => { sent.push(request); if (refuse) throw new Error('no') }) as never, onClose() { calls.push('closed') } }) }
  // The word of the lock comes before its screen, as the main process sends them, or after it.
  for (const told of [true, false]) {
    const where = told ? 'told first' : 'taken away first'; calls.length = 0; toasts.length = 0; sent.length = 0; await desk(false)
    const first = open(); await settle(); await pass(5000); if (told) tell('voice-capture-locked', id)
    await desk(true); first.end(); if (!told) tell('voice-capture-locked', id); await settle()
    assert.ok(calls.includes('device off') && calls.includes('finish') && !calls.includes('release') && !calls.includes('closed'), where); assert.deepEqual([sent, toasts], [[], []], where)
    const waits = resting.restingAt(place); assert.ok(waits?.kind === 'voice' && waits.id === id && waits.held && Math.abs(waits.duration - 5) < .01, where); assert.equal(resting.restingAt(resting.restingPlace('me', 'inquiry', 'i2')), null)
    await pass(3_600_000); assert.ok(resting.restingAt(place), `${where}: an hour under the lock takes nothing away`)
    tell('voice-capture-back', id, { expiresAt: Date.now() + 600000 }); await desk(false); calls.length = 0
    const second = open('r2'); await settle(); assert.ok(!calls.includes('device on') && !calls.includes('begin'), `${where}: nothing is recorded anew`); assert.match(second.text, /0:05/, where); assert.ok(second.labels.includes('미리 듣기') && second.labels.includes('녹음 삭제'), where)
    // Its sound was asked for before the room was back, and refused: pressed, it is asked for again.
    const sound = Sound.last; pressed(second, '미리 듣기'); await settle(); assert.deepEqual([sound.loads, sound.plays], [0, 1], where); sound.error = {}; pressed(second, '미리 듣기'); await settle(); assert.deepEqual([sound.loads, sound.plays], [1, 2], where)
    // Refused, then locked again: the same message is what goes the next time.
    refuse = true; pressed(second, '음성 메시지 보내기'); await settle(); assert.equal(toasts.length, 1, where); refuse = false
    tell('voice-capture-locked', id); await desk(true); second.end(); await settle(); tell('voice-capture-back', id, { expiresAt: Date.now() + 600000 }); await desk(false)
    const third = open('r3'); await settle(); await pass(500000); assert.ok(!calls.includes('closed'), `${where}: its time started over`); pressed(third, '음성 메시지 보내기'); await settle()
    assert.equal(sent.length, 2, where); assert.equal(sent[0]!.messageId, sent[1]!.messageId, where); assert.equal(sent[1]!.captureId, id, where); assert.ok(calls.includes('closed'), where); assert.equal(resting.restingAt(place), null, where); third.end(); await settle(); assert.equal(resting.restingAt(place), null, where)
  }
  // Being sent when the lock came, and refused by it.
  await desk(false); calls.length = 0; toasts.length = 0; sent.length = 0; let answer = (): void => {}
  const going = mount(inquiry.InquiryVoiceBar, { accountUid: 'me', requestId: 'r1', inquiryId: 'i1', onSend: (async (request: never) => { sent.push(request); await new Promise<void>(resolve => { answer = resolve }); throw new Error('locked') }) as never, onClose() { calls.push('closed') } }); await settle(); await pass(5000)
  pressed(going, '음성 메시지 보내기'); await settle(); tell('voice-capture-locked', id); await desk(true); going.end(); await settle(); assert.equal(resting.restingAt(place), null, 'it is still on its way'); answer(); await settle()
  const refused = resting.restingAt(place); assert.ok(refused?.kind === 'voice' && refused.attempt?.messageId === sent[0]!.messageId); assert.deepEqual(toasts, [], 'nothing is said over the lock screen'); assert.ok(!calls.includes('release'))
  // Thrown away by the person.
  tell('voice-capture-back', id, { expiresAt: Date.now() + 600000 }); await desk(false); const thrown = open('r2'); await settle(); pressed(thrown, '녹음 삭제'); await settle(); assert.equal(resting.restingAt(place), null); assert.ok(calls.includes('release') && calls.includes('closed')); thrown.end()
  // Its time ran out while its room was not opened, the person signed out, or another account is shown.
  for (const end of [async () => { tell('voice-capture-revoked', id) }, () => desk(true, null), () => desk(false, 'other')]) {
    await desk(false); const bar = open(); await settle(); await pass(3000); tell('voice-capture-locked', id); await desk(true); bar.end(); await settle(); assert.ok(resting.restingAt(place)); await end(); assert.equal(resting.restingAt(place), null)
  }
  // Without the lock a bar that goes takes its recording with it, as before; so does the lock on one that had not begun.
  await desk(false); calls.length = 0; const left = open(); await settle(); await pass(3000); left.end(); await settle(); assert.equal(resting.restingAt(place), null); assert.ok(calls.includes('release') && !calls.includes('finish'))
  morse.beginInquiryVoice = () => new Promise(() => {}); calls.length = 0; const early = open(); await settle(); await desk(true); early.end(); await settle(); assert.equal(resting.restingAt(place), null); assert.ok(calls.includes('release'))
  await desk(false); morse.beginInquiryVoice = before; mock.timers.reset()
})

test('#869 so does a video message, in a chat and in an inquiry', async () => {
  const [, round] = await start(), resting = await import('../../src/renderer/src/history/resting-recording'); let id = ''
  for (const kind of ['chat', 'inquiry'] as const) for (const told of [true, false]) {
    const where = `${kind}, ${told ? 'told first' : 'taken away first'}`, place = resting.restingPlace('me', kind, 'c1'), videos: number[] = [], ids: string[] = []; let refuse = false; calls.length = 0; toasts.length = 0; await desk(false)
    const target = { ...surface(videos), surface: kind, place, begin: async (captureId: string) => { id = captureId; calls.push('begin') }, send: async (captureId: string, bytes: Uint8Array) => { ids.push(captureId); videos.push(bytes[0] ? bytes.length : 0); if (refuse) throw new Error('no') } }
    const open = () => { const kept = resting.restingAt(place); return mount(round.RoundVideoRecorder, { target, resume: kept?.kind === 'video' ? kept : undefined, onClose() { calls.push('closed') } }) }
    const first = open(); await settle(); await pass(5000); if (told) { tell('voice-capture-locked', id); if (kind === 'chat') await settle() }
    await desk(true); first.end(); if (!told) tell('voice-capture-locked', id); await settle(); tell('voice-capture-revoked', id)
    assert.ok(calls.includes('rest') && calls.includes('device off') && !calls.includes('closed') && !calls.includes('release'), where); assert.deepEqual([videos, toasts], [[], []], where)
    const waits = resting.restingAt(place); assert.ok(waits?.kind === 'video' && waits.id === id && waits.rested && waits.bytes.length === 5 && waits.bytes[0] !== 0 && waits.thumb, where)
    await pass(3_600_000); await desk(false); calls.length = 0; const second = open(); await settle(); assert.ok(!calls.includes('begin') && !calls.includes('device on'), where); assert.match(second.text, /0:05/, where); assert.doesNotMatch(second.text, /보내지 못했어요/, where)
    refuse = true; pressed(second, '영상 메시지 보내기'); await settle(); assert.match(second.text, /보내지 못했어요/, where); refuse = false
    await desk(true); second.end(); await settle(); await desk(false); const third = open(); await settle(); assert.match(third.text, /보내지 못했어요/, `${where}: it says so still`); pressed(third, '영상 메시지 보내기'); await settle()
    assert.deepEqual([videos, ids], [[5, 5], [id, id]], where); assert.equal(resting.restingAt(place), null, where); assert.ok(calls.includes('closed'), where); third.end(); await settle()
  }
  const place = resting.restingPlace('me', 'chat', 'c1'), open = () => mount(round.RoundVideoRecorder, { target: { ...surface([]), begin: async (captureId: string) => { id = captureId } }, onClose() { calls.push('closed') } })
  // Another account is shown: its bytes go too. Without the lock, and too short to be a message: as before.
  const bar = open(); await settle(); await pass(3000); tell('voice-capture-locked', id); await desk(true); bar.end(); await settle(); const kept = resting.restingAt(place); assert.ok(kept?.kind === 'video'); await desk(false, 'other'); assert.equal(resting.restingAt(place), null); assert.ok(kept.bytes.every(each => each === 0))
  await desk(false); const left = open(); await settle(); await pass(60000); await settle(); left.end(); await settle(); assert.equal(resting.restingAt(place), null)
  toasts.length = 0; const short = open(); await settle(); await pass(200); await desk(true); short.end(); await settle(); assert.equal(resting.restingAt(place), null); assert.deepEqual(toasts, [])
  await desk(false); mock.timers.reset()
})

test('#869 the room asks for what waits in it, and a recording belongs to the room, not to one showing of it', () => {
  const read = (path: string): string => readFileSync(`${process.cwd()}/${path}`, 'utf8')
  for (const [path, kind, room] of [['src/renderer/src/history/compose.tsx', 'chat', 'chatId'], ['src/renderer/src/channels/channel-inquiry-panel.tsx', 'inquiry', 'inquiryId']] as const) {
    const text = read(path); assert.ok(text.includes(`const place = restingPlace(accountUid, '${kind}', ${room}), resting = useResting(place)`), path)
    assert.match(text, /useEffect\(\(\) => \{ if \(resting && !recording\) \{ held\.current = undefined; setRecording\(resting\.kind\) \} \}, \[resting, recording\]\)/, path); assert.match(text, /<RoundVideoRecorder target=\{roundVideo\} resume=\{resting\?\.kind === 'video' \? resting : undefined\}/, path)
  }
  // After the effect that puts the bar away for a chat just opened, or it would be put away again.
  const compose = read('src/renderer/src/history/compose.tsx'); assert.ok(compose.indexOf('setLoaded(false); setRecording(false)') < compose.indexOf('if (resting && !recording)'))
  assert.match(read('src/main/index.ts'), /account\.channelInquiries\.requireOpenRoom\(target\.inquiryId\)/)
  const thread = { request: { requestId: 'r2', inquiryId: 'i1' }, inquiry: {}, value: { status: 'ready' } }, rooms = Object.assign(Object.create(ChannelInquiries.prototype) as { requireOpenRoom(id: string): void }, { thread: thread as unknown, allowed() {} })
  rooms.requireOpenRoom('i1'); assert.throws(() => rooms.requireOpenRoom('i2')); rooms.thread = { ...thread, value: { status: 'loading' } }; assert.throws(() => rooms.requireOpenRoom('i1')); rooms.thread = null; assert.throws(() => rooms.requireOpenRoom('i1'))
})

test('#754 the grant ends with the lock, the sleep, the sign-out, the switch and the quit', () => {
  const target = { id: '0bf88632-7166-4c75-9c45-da9fb406aefa', chatId: 'c1' }, ended: string[] = []
  for (const phase of ['reserved', 'recording'] as const) {
    // Signed out or switched away from: the owner no longer answers, and the next publish looks (index.ts publish).
    let same = true; const captures = new VoiceCaptures(id => { ended.push(id) }); captures.reserve({ validate() { if (!same) throw new Error('changed') } }, target, captures.generationToken()); captures.permissionReady(target)
    if (phase === 'recording') captures.activate(target)
    captures.prune(); assert.deepEqual(ended, []); same = false; captures.prune(); assert.deepEqual(ended.splice(0), [target.id], phase)
    same = true; captures.reserve({ validate() {} }, target, captures.generationToken()); captures.permissionReady(target); if (phase === 'recording') captures.activate(target)
    captures.endRecording(); assert.deepEqual(ended.splice(0), [target.id], `${phase}, quitting`); captures.endRecording(); assert.deepEqual(ended, [])
  }
  const index = readFileSync(`${process.cwd()}/src/main/index.ts`, 'utf8')
  assert.match(index, /if \(screenLocked\) \{ [^\n]*voiceCaptures\.lock\(\)/); assert.match(index, /shutdown = 'closing'; voiceCaptures\.endRecording\(\)/)
  for (const event of ['suspend', 'lock-screen']) assert.match(index, new RegExp(`powerMonitor\\.on\\('${event}', \\(\\) => \\{[^}]*updateScreenProtection\\(\\)`))
  assert.match(index, /async function publish\(\): Promise<void> \{\n  if \(accountsClosing\) return\n  [^\n]*voiceCaptures\.prune\(\)/); assert.match(index, /function windowToAccount[^}]*void publish\(\)/)
})

test('#754 the page is kept drawing only while a video message records, and one that rested may still be sent', () => {
  const drawing: boolean[] = [], owner = { validate() {} }, target = { id: '0bf88632-7166-4c75-9c45-da9fb406aefa', chatId: 'c1' }
  const captures = new VoiceCaptures(() => {}, () => {}, on => { drawing.push(on) })
  captures.reserve(owner, target, captures.generationToken()); captures.permissionReady(target); captures.activate(target); captures.clear(); assert.deepEqual(drawing, [], 'a voice needs no picture')
  captures.reserve(owner, target, captures.generationToken(), 'video'); captures.permissionReady(target); captures.activate(target); assert.deepEqual(drawing, [true])
  captures.complete(target); assert.deepEqual(drawing, [true, false]); assert.equal(captures.completed(target), true)
  captures.reserve(owner, target, captures.generationToken(), 'video'); captures.permissionReady(target); captures.activate(target); captures.clear(); assert.deepEqual(drawing, [true, false, true, false], 'a lock ends it too')
})
