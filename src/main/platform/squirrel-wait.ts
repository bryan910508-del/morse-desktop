// #506 (review of 0.241.62, 12-21): on macOS an update waits for Squirrel's own word after its archive is here. If neither that word
// nor an error ever came, «내려받는 중 100 %» stood until the app was opened again, and the periodic check gave way to it. After a
// while the update is looked for once more — the archive is kept, so nothing is downloaded again — a few times, and then left to
// the periodic check. tdesktop's updater ends in «failed» the same way and is asked again (UpdateChecker, update_checker.cpp).
export const squirrelWaitMs = 5 * 60 * 1000, squirrelTries = 3
export class SquirrelWait {
  private timer: ReturnType<typeof setTimeout> | null = null
  private tries = 0
  // silent: nothing was heard; again: whether it is to be asked now, or left to the periodic check.
  constructor(private readonly silent: (again: boolean) => void) {}
  archiveHere(): void { this.stop(); this.timer = setTimeout(() => { this.timer = null; this.silent(++this.tries < squirrelTries) }, squirrelWaitMs) }
  // Its word came, or an error: the next silence is counted from the start.
  heard(): void { this.stop(); this.tries = 0 }
  private stop(): void { if (this.timer) clearTimeout(this.timer); this.timer = null }
}
