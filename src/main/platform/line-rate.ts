// How many lines of a step a diagnostics file takes: so many a minute, the rest counted instead of written. A step's flood
// (a tunnel refusing every connection) neither fills the file nor ends it, and leaves every other step its own lines.
export class LineRate {
  private readonly steps = new Map<string, { since: number; taken: number; left: number }>()
  constructor(readonly perMinute = 60, private readonly now: () => number = Date.now) {}
  // The lines of this step left out since its last written one, or null when this one is left out too.
  take(step: string): number | null {
    const now = this.now(), entry = this.steps.get(step) ?? { since: now, taken: 0, left: 0 }
    this.steps.set(step, entry)
    // A clock set back begins the minute again rather than holding the step until it catches up.
    if (now - entry.since >= 60000 || now < entry.since) { entry.since = now; entry.taken = 0 }
    if (entry.taken >= this.perMinute) { entry.left++; return null }
    const left = entry.left
    entry.taken++; entry.left = 0
    return left
  }
}
