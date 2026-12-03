// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { errorName, type BadgeDetail } from './badge-diagnostics'

// B513: tdesktop gives no taskbar flash for a new message while Windows is in a presentation or runs a full-screen
// Direct3D app, while the old quiet hours are on, or while Focus Assist keeps this app out
// (platform/win/notifications_manager_win.cpp Manager::doMaybeFlashBounce :967-974 = SkipFlashBounceForCustom :371-373 →
// SkipToastForCustom :383-389, or QuietHoursEnabled, or FocusAssistBlocks). QUNS_BUSY only makes custom notifications
// wait for input (:397-401) and QUNS_NOT_PRESENT only skips the sound (:362-368); neither stops the flash.
export const QUNS_RUNNING_D3D_FULL_SCREEN = 3, QUNS_PRESENTATION_MODE = 4
export interface NotificationStateReading { quns: number | null; quietHours: boolean; focusAssistBlocks: boolean; profile: string }
export function flashSkipped(reading: NotificationStateReading): boolean {
  return reading.quns === QUNS_PRESENTATION_MODE || reading.quns === QUNS_RUNNING_D3D_FULL_SCREEN || reading.quietHours || reading.focusAssistBlocks
}
// tdesktop reads again at most once a second (kQuerySettingsEachMs :56, ShouldQuerySettings :60-67).
const readEveryMs = 1000

// The utility process that reads it (notification-state-worker.ts; Electron's UtilityProcess, a stand-in in tests).
export interface StateWorker {
  postMessage(message: unknown): void
  on(event: 'message', listener: (message: unknown) => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
  kill(): boolean
}
type Answer = { reading: NotificationStateReading | null; why: string }
function readingOf(value: unknown): NotificationStateReading | null {
  if (!value || typeof value !== 'object') return null
  const { quns, quietHours, focusAssistBlocks, profile } = value as Record<string, unknown>
  if (!(quns === null || Number.isSafeInteger(quns)) || typeof quietHours !== 'boolean' || typeof focusAssistBlocks !== 'boolean' || typeof profile !== 'string') return null
  return { quns: quns as number | null, quietHours, focusAssistBlocks, profile: profile.slice(0, 40) }
}

// Whether a flash may go now. Electron cannot read any of this, so a utility process reads it through Windows' own calls:
// a wrong call there ends that process, not the app. Anything that does not answer — the process still starting, an
// answer later than the limit, a failed read, a process that ended — lets the flash go as before B513, with one line in
// badge-check.log. An answer later than the limit is still kept for the next message (Focus Assist's first activation
// can be slow); only a process that gives no answer for 3 s is ended, and after three ends no new one is started.
export class NotificationState {
  private worker: StateWorker | null = null
  private ready = false
  private ends = 0
  private serial = 0
  private readonly waiting = new Map<number, (answer: Answer) => void>()
  private cached: { at: number; skip: boolean } | null = null
  private asking: Promise<boolean> | null = null
  private closed = false
  constructor(private readonly start: () => StateWorker, private readonly appUserModelId: string,
    private readonly record: (step: string, detail: BadgeDetail) => void = () => {},
    private readonly now: () => number = Date.now, private readonly limitMs = 200, private readonly hangMs = 3000) {}

  // Starts the reader ahead of the first message, so that one does not find it still starting.
  prepare(): void {
    if (this.closed) return
    try { this.ensure() } catch (error) { this.record('quiet', { failed: `start:${errorName(error)}`, skip: false }) }
  }
  flashAllowed(): Promise<boolean> {
    if (this.closed) return Promise.resolve(true)
    const cached = this.cached
    if (cached && this.now() <= cached.at + readEveryMs) return Promise.resolve(!cached.skip)
    this.asking ??= this.read().finally(() => { this.asking = null })
    return this.asking
  }
  close(): void {
    if (this.closed) return
    this.closed = true
    for (const done of [...this.waiting.values()]) done({ reading: null, why: 'closed' })
    const worker = this.worker
    this.worker = null
    try { worker?.kill() } catch {}
  }

  private async read(): Promise<boolean> {
    return !this.took(await this.ask(), false)
  }
  // Keeps and writes down what an answer says; true when it leaves the flash out.
  private took({ reading, why }: Answer, late: boolean): boolean {
    const skip = reading ? flashSkipped(reading) : false
    this.cached = { at: this.now(), skip }
    this.record('quiet', reading ? { quns: reading.quns ?? -1, quietHours: reading.quietHours, focusAssist: reading.focusAssistBlocks, profile: reading.profile, skip, ...(late ? { late } : {}) } : { failed: why, skip })
    return skip
  }
  private ask(): Promise<Answer> {
    let worker: StateWorker | null
    try { worker = this.ensure() } catch (error) { return Promise.resolve({ reading: null, why: `start:${errorName(error)}` }) }
    if (!worker) return Promise.resolve({ reading: null, why: 'stopped' })
    if (!this.ready) return Promise.resolve({ reading: null, why: 'starting' })
    return new Promise(resolve => {
      const id = ++this.serial
      let settled = false
      const settle = (answer: Answer): void => { if (!settled) { settled = true; resolve(answer) } }
      // This message goes without the answer; a later one finds it kept.
      const limit = setTimeout(() => settle({ reading: null, why: 'timeout' }), this.limitMs)
      const hang = setTimeout(() => {
        if (!this.waiting.delete(id) || this.worker !== worker) return
        this.worker = null; this.ended()
        try { worker.kill() } catch {}
      }, this.hangMs)
      this.waiting.set(id, answer => {
        if (!this.waiting.delete(id)) return
        clearTimeout(limit); clearTimeout(hang)
        if (!settled) settle(answer)
        else if (answer.reading && !this.closed) this.took(answer, true)
      })
      try { worker.postMessage({ id, appUserModelId: this.appUserModelId }) } catch (error) { this.waiting.get(id)?.({ reading: null, why: `post:${errorName(error)}` }) }
    })
  }
  private ensure(): StateWorker | null {
    if (this.worker) return this.worker
    if (this.ends >= 3) return null
    const worker = this.start()
    this.worker = worker; this.ready = false
    worker.on('message', message => {
      if (this.worker !== worker || !message || typeof message !== 'object') return
      const { id, ready, native, reading, error } = message as Record<string, unknown>
      // Whether koffi and Windows' libraries loaded in the process ('' when they did), once a start.
      if (ready === true) { this.ready = true; this.record('quiet', { ready: true, native: typeof native === 'string' ? native.slice(0, 40) : 'shape' }); return }
      const done = typeof id === 'number' ? this.waiting.get(id) : undefined
      if (!done) return
      const parsed = readingOf(reading)
      done(parsed ? { reading: parsed, why: '' } : { reading: null, why: typeof error === 'string' ? `read:${error.slice(0, 40)}` : 'read:shape' })
    })
    worker.on('exit', () => {
      if (this.worker !== worker) return
      this.worker = null; this.ended()
    })
    return worker
  }
  private ended(): void {
    this.ends++; this.ready = false
    for (const done of [...this.waiting.values()]) done({ reading: null, why: 'exit' })
  }
}
