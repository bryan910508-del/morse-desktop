import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import koffi from 'koffi'
import { DesktopShell } from '../../src/main/platform/desktop-shell'
import { flashSkipped, NotificationState, type NotificationStateReading, type StateWorker } from '../../src/main/platform/notification-state'
import { comProtos, comSlots, focusAssistFromSettings, quietHoursApply, readWindowsNotificationState } from '../../src/main/platform/notification-state-read'

// B513: tdesktop Manager::doMaybeFlashBounce (notifications_manager_win.cpp:967-974) — no taskbar flash in a presentation,
// with a full-screen Direct3D app, in the old quiet hours or while Focus Assist keeps the app out. QUNS values: shellapi.h.
const reading = (patch: Partial<NotificationStateReading> = {}): NotificationStateReading => ({ quns: 5, quietHours: false, focusAssistBlocks: false, profile: 'Unrestricted', ...patch })
const flush = () => new Promise(resolve => setImmediate(resolve))
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

test('which states leave the flash out', () => {
  const rows: [Partial<NotificationStateReading>, boolean, string][] = [
    [{ quns: 1 }, false, 'QUNS_NOT_PRESENT: the sound only (:362-368)'],
    [{ quns: 2 }, false, 'QUNS_BUSY: waits for input only (:397-401)'],
    [{ quns: 3 }, true, 'QUNS_RUNNING_D3D_FULL_SCREEN'],
    [{ quns: 4 }, true, 'QUNS_PRESENTATION_MODE'],
    [{ quns: 5 }, false, 'QUNS_ACCEPTS_NOTIFICATIONS'],
    [{ quns: 6 }, false, 'QUNS_QUIET_TIME is not read by tdesktop'],
    [{ quns: 7 }, false, 'QUNS_APP'],
    [{ quns: null }, false, 'no answer'],
    [{ quietHours: true }, true, 'quiet hours'],
    [{ focusAssistBlocks: true }, true, 'Focus Assist']
  ]
  for (const [patch, skip, why] of rows) assert.equal(flashSkipped(reading(patch)), skip, why)
})

test('the registry\'s quiet hours count only before Windows 10 build 17134 (:230-241)', () => {
  assert.equal(quietHoursApply('10.0.17133'), true)
  assert.equal(quietHoursApply('10.0.17134'), false)
  assert.equal(quietHoursApply('10.0.22631'), false)
  assert.equal(quietHoursApply('6.3.9600'), false)
  assert.equal(quietHoursApply('24.1.0'), false)
})

class FakeWorker extends EventEmitter implements StateWorker {
  sent: unknown[] = []; killed = 0
  constructor(private readonly answer: ((message: { id: number }) => unknown) | null, private readonly delayMs = 0) { super() }
  postMessage(message: unknown): void {
    this.sent.push(message)
    const reply = this.answer?.(message as { id: number })
    if (reply !== undefined) setTimeout(() => this.emit('message', reply), this.delayMs)
  }
  kill(): boolean { this.killed++; setImmediate(() => this.emit('exit', 1)); return true }
  ready(native = ''): void { this.emit('message', { ready: true, native }) }
}

test('one read a second; still starting, a late answer or a failed read lets the flash go and writes one line', async () => {
  let now = 10_000, state: NotificationStateReading = reading({ quns: 4 })
  const lines: Record<string, unknown>[] = [], workers: FakeWorker[] = []
  const quiet = new NotificationState(() => { const worker = new FakeWorker(message => ({ id: message.id, reading: state })); workers.push(worker); return worker },
    'com.morse.messenger.desktop', (_, detail) => lines.push(detail), () => now, 50)
  assert.equal(await quiet.flashAllowed(), true, 'the process is still starting')
  assert.deepEqual(lines.pop(), { failed: 'starting', skip: false })
  now += 1001; workers[0]!.ready()
  assert.deepEqual(lines.pop(), { ready: true, native: '' }, 'koffi and the libraries loaded')
  assert.equal(await quiet.flashAllowed(), false, 'presentation')
  assert.deepEqual(workers[0]!.sent.at(-1), { id: 1, appUserModelId: 'com.morse.messenger.desktop' })
  assert.deepEqual(lines.pop(), { quns: 4, quietHours: false, focusAssist: false, profile: 'Unrestricted', skip: true })
  state = reading()
  now += 1000
  assert.equal(await quiet.flashAllowed(), false, 'within the second: the last answer (kQuerySettingsEachMs)')
  assert.equal(workers[0]!.sent.length, 1)
  now += 1
  assert.equal(await quiet.flashAllowed(), true, 'read again')
  assert.equal(workers[0]!.sent.length, 2)
  const both = [quiet.flashAllowed(), quiet.flashAllowed()]
  assert.equal(workers[0]!.sent.length, 2, 'cached, no third question')
  assert.deepEqual(await Promise.all(both), [true, true])
  quiet.close()
  assert.equal(await quiet.flashAllowed(), true, 'closed')
})

test('an error or a wrong answer lets the flash go; only a process silent for the hang limit is ended, and after three none starts', async () => {
  let now = 0, mode: 'error' | 'shape' | 'silent' = 'error'
  const lines: Record<string, unknown>[] = [], workers: FakeWorker[] = []
  const quiet = new NotificationState(() => {
    const worker = new FakeWorker(message => mode === 'error' ? { id: message.id, error: 'TypeError' } : mode === 'shape' ? { id: message.id, reading: { quns: 'x' } } : undefined)
    workers.push(worker); setImmediate(() => worker.ready()); return worker
  }, 'id', (_, detail) => lines.push(detail), () => now, 20, 60)
  quiet.prepare(); await flush(); lines.pop()
  assert.equal(await quiet.flashAllowed(), true)
  assert.deepEqual(lines.pop(), { failed: 'read:TypeError', skip: false })
  now += 2000; mode = 'shape'
  assert.equal(await quiet.flashAllowed(), true)
  assert.deepEqual(lines.pop(), { failed: 'read:shape', skip: false })
  mode = 'silent'
  for (let round = 1; round <= 3; round++) {
    now += 2000
    assert.equal(await quiet.flashAllowed(), true)
    assert.deepEqual(lines.pop(), { failed: 'timeout', skip: false })
    assert.equal(workers.at(-1)!.killed, 0, 'past the limit only: kept')
    await sleep(80)
    assert.equal(workers.at(-1)!.killed, 1, 'silent past the hang limit: ended')
    await flush()
    if (round < 3) { now += 2000; await quiet.flashAllowed(); assert.deepEqual(lines.pop(), { failed: 'starting', skip: false }); await flush(); lines.pop() }
  }
  const started = workers.length
  now += 2000
  assert.equal(await quiet.flashAllowed(), true)
  assert.deepEqual(lines.pop(), { failed: 'stopped', skip: false })
  assert.equal(workers.length, started, 'no new process after three ends')
})

test('a first read slower than the limit lets that message flash, is kept for the next one, and is not an end', async () => {
  let now = 0
  const lines: Record<string, unknown>[] = [], workers: FakeWorker[] = []
  const quiet = new NotificationState(() => {
    const worker = new FakeWorker(message => ({ id: message.id, reading: reading({ quns: 4 }) }), 50)
    workers.push(worker); return worker
  }, 'id', (_, detail) => lines.push(detail), () => now, 20, 1000)
  quiet.prepare(); workers[0]!.ready(); lines.pop()
  assert.equal(await quiet.flashAllowed(), true, 'this message: no answer within 20 ms')
  assert.deepEqual(lines.pop(), { failed: 'timeout', skip: false })
  await sleep(70)
  assert.deepEqual(lines.pop(), { quns: 4, quietHours: false, focusAssist: false, profile: 'Unrestricted', skip: true, late: true })
  now += 500
  assert.equal(await quiet.flashAllowed(), false, 'the next message: the late answer, within the second')
  assert.equal(workers[0]!.killed, 0)
  assert.equal(workers.length, 1, 'the same process, no end counted')
  quiet.close()
})

test('a process that ends while asked answers at once', async () => {
  const workers: FakeWorker[] = [], lines: Record<string, unknown>[] = []
  const quiet = new NotificationState(() => { const worker = new FakeWorker(null); workers.push(worker); return worker }, 'id', (_, detail) => lines.push(detail), () => 0, 10_000)
  quiet.prepare(); workers[0]!.ready()
  const asked = quiet.flashAllowed()
  workers[0]!.emit('exit', 3)
  assert.equal(await asked, true)
  assert.deepEqual(lines.pop(), { failed: 'exit', skip: false })
})

test('Windows flashes only when the state lets it, and not for a window brought in front meanwhile', async () => {
  const flashes: boolean[] = []
  let focused = false, allowed = true
  const window = { setOverlayIcon: () => {}, scaleFactor: () => 1, setTitle: () => {}, focused: () => focused, flash: (on: boolean) => { flashes.push(on) } }
  let closed = 0
  const quiet = { flashAllowed: async () => allowed, close: () => { closed++ } }
  const shell = new DesktopShell(() => {}, () => {}, () => window, () => {}, 'win32', Date.now, undefined, undefined, () => {}, () => {}, quiet)
  shell.alert(); await flush()
  assert.deepEqual(flashes, [true])
  allowed = false; shell.alert(); await flush()
  assert.deepEqual(flashes, [true], 'presentation, full screen or Focus Assist')
  allowed = true; shell.alert(); focused = true; await flush()
  assert.deepEqual(flashes, [true], 'in front by the time the answer came')
  const rejecting = new DesktopShell(() => {}, () => {}, () => window, () => {}, 'win32', Date.now, undefined, undefined, () => {}, () => {}, { flashAllowed: async () => { throw new Error('record failed') }, close: () => {} })
  focused = false; rejecting.alert(); await flush()
  assert.deepEqual(flashes, [true, true], 'a failed answer flashes, as before B513')
  rejecting.alert(); focused = true; await flush()
  assert.deepEqual(flashes, [true, true], 'but not a window brought in front meanwhile')
  focused = false
  shell.close()
  assert.equal(closed, 1)
  const mac = new DesktopShell(() => {}, () => {}, () => window, () => {}, 'darwin', Date.now, undefined, undefined, () => {}, () => {}, { flashAllowed: async () => { throw new Error('a Mac never asks') }, close: () => {} })
  focused = false; mac.alert(); await flush()
})

// The COM part, against an object made here with the same table layout (windows_quiethours.idl): profile, list, frees.
function fakeQuietHours(profileId: string, allowed: string[] | null, getProfileResult = 0) {
  const protos = comProtos(koffi), freed: unknown[] = [], released: string[] = [], keep: unknown[] = []
  const wide = (text: string) => { const buffer = koffi.alloc('uint16_t', text.length + 1); koffi.encode(buffer, 'uint16_t', [...text].map(c => c.charCodeAt(0)).concat(0), text.length + 1); keep.push(buffer); return buffer }
  const table = (slots: Record<number, unknown>) => {
    const filler = koffi.register(() => 0x80004001, koffi.pointer(protos.release))
    const vtable = koffi.alloc('void *', 16)
    for (let slot = 0; slot < 16; slot++) koffi.encode(vtable, slot * 8, 'void *', slots[slot] ?? filler)
    const object = koffi.alloc('void *', 1); koffi.encode(object, 0, 'void *', vtable); keep.push(vtable, object, filler)
    return object
  }
  const profile = table({
    [comSlots.release]: koffi.register(() => { released.push('profile'); return 0 }, koffi.pointer(protos.release)),
    [comSlots.getAllowedApps]: koffi.register((_self: unknown, count: unknown, apps: unknown) => {
      if (!allowed) return 0x80004005
      const list = koffi.alloc('void *', Math.max(1, allowed.length)); keep.push(list)
      allowed.forEach((app, index) => koffi.encode(list, index * 8, 'void *', wide(app)))
      koffi.encode(count, 'uint32_t', allowed.length); koffi.encode(apps, 'void *', list); return 0
    }, koffi.pointer(protos.getAllowedApps))
  })
  const settings = table({
    [comSlots.userSelectedProfile]: koffi.register((_self: unknown, out: unknown) => { koffi.encode(out, 'void *', wide(profileId)); return 0 }, koffi.pointer(protos.userSelectedProfile)),
    [comSlots.getProfile]: koffi.register((_self: unknown, id: unknown, out: unknown) => {
      assert.equal(koffi.decode.string16(id), profileId)
      if (getProfileResult) return getProfileResult
      koffi.encode(out, 'void *', profile); return 0
    }, koffi.pointer(protos.getProfile))
  })
  return { settings, freed, released, free: (pointer: unknown) => { freed.push(pointer) } }
}

test('Focus Assist: alarms only blocks, off does not, priority only blocks unless this app is on its list', () => {
  const id = 'com.morse.messenger.desktop'
  const run = (profileId: string, allowed: string[] | null, getProfileResult = 0) => {
    const fake = fakeQuietHours(profileId, allowed, getProfileResult)
    return { result: focusAssistFromSettings(koffi, fake.settings, id, fake.free), freed: fake.freed.length, released: fake.released }
  }
  assert.deepEqual(run('Microsoft.QuietHoursProfile.AlarmsOnly', null), { result: { blocks: true, profile: 'AlarmsOnly' }, freed: 1, released: [] })
  assert.deepEqual(run('Microsoft.QuietHoursProfile.Unrestricted', null), { result: { blocks: false, profile: 'Unrestricted' }, freed: 1, released: [] })
  assert.deepEqual(run('Microsoft.QuietHoursProfile.Something', null).result, { blocks: false, profile: 'Something' })
  assert.deepEqual(run('Microsoft.QuietHoursProfile.PriorityOnly', ['Microsoft.Windows.Photos', id]), { result: { blocks: false, profile: 'PriorityOnly' }, freed: 4, released: ['profile'] },
    'on the list: two strings, the list and the profile id freed, the profile released')
  assert.deepEqual(run('Microsoft.QuietHoursProfile.PriorityOnly', ['Microsoft.Windows.Photos']).result, { blocks: true, profile: 'PriorityOnly' })
  assert.deepEqual(run('Microsoft.QuietHoursProfile.PriorityOnly', []).result, { blocks: true, profile: 'PriorityOnly' })
  assert.deepEqual(run('Microsoft.QuietHoursProfile.PriorityOnly', null), { result: { blocks: true, profile: 'PriorityOnly' }, freed: 1, released: ['profile'] }, 'no list: blocked (:310-338)')
  assert.deepEqual(run('Microsoft.QuietHoursProfile.PriorityOnly', null, 0x80004005), { result: { blocks: true, profile: 'PriorityOnly' }, freed: 1, released: [] }, 'no profile: blocked')
})

// On Windows (windows-check.yml runs the unit tests there) the real calls: they answer without throwing, in known values.
test('the real read on Windows', { skip: process.platform !== 'win32' }, () => {
  const read = readWindowsNotificationState('com.morse.messenger.desktop')
  console.log(`windows notification state: ${JSON.stringify(read)}`)
  assert.ok(read.quns === null || (read.quns >= 1 && read.quns <= 7), String(read.quns))
  assert.equal(typeof read.quietHours, 'boolean')
  assert.equal(typeof read.focusAssistBlocks, 'boolean')
  assert.equal(typeof read.profile, 'string')
})
