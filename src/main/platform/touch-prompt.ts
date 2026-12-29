import type { SystemUnlockResult } from '../../shared/app-lock'

// What raises the Mac's Touch ID window (native/morse-touch): answered once, with whether it was the user.
export interface TouchWindow { ask(reason: string, answered: (yes: number) => void): void; cancel(): void }

// #1233: one Touch ID window at a time, taken away when what it was asked for is over (unlocked with the passcode, signed out, locked again, the
// app quitting) — it used to stand until pressed. An answer to one taken away is nobody's: neither a yes, nor a failure that makes the next wait.
// Without the native part Electron's own window is used: it cannot be closed, but its late answer still counts for nothing.
export class TouchPrompt {
  private finish: ((result: SystemUnlockResult) => void) | null = null
  constructor(private readonly native: () => TouchWindow | null, private readonly electron: (reason: string) => Promise<unknown>) {}
  ask(reason: string): Promise<SystemUnlockResult> {
    this.cancel()
    return new Promise(resolve => {
      const finish = this.finish = (result: SystemUnlockResult): void => { if (this.finish === finish) this.finish = null; resolve(result) }
      const answered = (yes: boolean): void => { if (this.finish === finish) finish(yes ? 'yes' : 'no') }
      const native = this.native()
      if (native) { try { native.ask(reason, yes => answered(yes === 1)) } catch { answered(false) } }
      else void this.electron(reason).then(() => answered(true), () => answered(false))
    })
  }
  cancel(): void {
    const finish = this.finish
    if (!finish) return
    finish('taken')
    try { this.native()?.cancel() } catch { /* its answer counts for nothing by now */ }
  }
}
