import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import * as React from 'react'
import type { HeldRef } from '../../src/renderer/src/history/record-button'
import { VoiceCaptures } from '../../src/main/platform/voice-captures'

// #754 (the user, 12-24: «권장대로해라»): a recording was thrown away as soon as its window was left, covered or hidden, also one
// locked to go on by itself. tdesktop looks at no window while it records (history_view_voice_record_bar.cpp), and at the longest
// length it stops to be listened to (:2652-2658). The components run here as React would run them, on stand-ins for the devices.
type Element = { type: unknown; props: Record<string, unknown> }
const flat = (node: unknown): Element[] => Array.isArray(node) ? node.flatMap(flat) : node && typeof node === 'object' && 'props' in node ? [node as Element, ...flat((node as Element).props.children)] : []
const wrote = (node: unknown): string => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(wrote).join('') : node && typeof node === 'object' && 'props' in node ? wrote((node as Element).props.children) : ''

let now = 0, focused = true
const toasts: string[] = [], calls: string[] = [], painted = { count: 0 }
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
  sendVoiceCapture: answers('send', () => 'queued')
}
class Sound { duration = 60; paused = true; onloadedmetadata: (() => void) | null = null; set src(_url: string) { queueMicrotask(() => this.onloadedmetadata?.()) } removeAttribute(): void {} load(): void {} pause(): void {} async play(): Promise<void> {} }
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
const surface = (sent: number[]) => ({ surface: 'chat' as const, begin: async () => { calls.push('begin') }, activate: async () => { calls.push('activate') }, rest: async () => { calls.push('rest') }, send: async (_id: string, bytes: Uint8Array) => { sent.push(bytes.length) } })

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

test('#754 at the longest length a recording is sent with the window in front, and waits to be sent with the window left', async () => {
  const [voice, round] = await start()
  for (const away of [false, true]) {
    calls.length = 0; toasts.length = 0; back()
    const shown = mount(voice.VoiceRecordBar, { accountUid: 'me', chatId: 'c1', reply: () => ({ status: 'none', selection: null }) as never, onSaved() {}, onClose() { calls.push('closed') } }); await settle()
    if (away) leave(); await pass(60000); await settle()
    assert.equal(calls.includes('send'), !away); assert.equal(calls.includes('closed'), !away); if (away) assert.ok(shown.labels.includes('음성 메시지 보내기') && shown.labels.includes('녹음 삭제'), String(shown.labels))
    shown.end(); await settle()
    calls.length = 0; back(); const sent: number[] = [], circle = mount(round.RoundVideoRecorder, { target: surface(sent), onClose() { calls.push('closed') } }); await settle()
    if (away) leave(); await pass(60000); await settle()
    assert.deepEqual(sent, away ? [] : [5]); assert.ok(calls.includes('device off'))
    if (away) {
      assert.ok(calls.includes('rest')); assert.ok(!calls.includes('closed')); assert.doesNotMatch(circle.text, /보내지 못했어요/)
      back(); (circle.all.find(each => each.props['aria-label'] === '영상 메시지 보내기')!.props.onClick as () => void)(); await settle(); assert.deepEqual(sent, [5]); assert.ok(calls.includes('closed'))
    }
    circle.end(); await settle()
  }
  assert.deepEqual(toasts, []); mock.timers.reset()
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
  assert.match(index, /if \(screenLocked\) \{ [^\n]*voiceCaptures\.clear\(\)/); assert.match(index, /shutdown = 'closing'; voiceCaptures\.endRecording\(\)/)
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
