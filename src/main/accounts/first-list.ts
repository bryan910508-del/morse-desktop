// #811: what the chat list is made of comes in two answers — the chats, and the inquiry rooms that stand among them. A list shown from
// nothing is shown with both, so that no row comes in later and moves the ones below it; the chats wait for the rest this long at most.
// tdesktop has them in one answer: messages.getDialogs has every kind of chat (apiwrap.cpp:936-978 requestMoreDialogs → applyDialogs).
export const firstListWait = 500

export class FirstList {
  private state: 'none' | 'held' | 'shown' = 'none'
  private timer: ReturnType<typeof setTimeout> | undefined
  constructor(private readonly whole: () => boolean, private readonly changed: () => void) {}
  // The chats are there and are not shown yet.
  get held(): boolean { return this.state === 'held' }
  // The chats were read. A list already on screen is never taken off it.
  listed(): void {
    if (this.state !== 'none') return
    if (this.whole()) { this.state = 'shown'; return }
    this.state = 'held'
    this.timer = setTimeout(() => this.show(), firstListWait)
  }
  // Something the list waits for answered.
  answered(): void { if (this.state === 'held' && this.whole()) this.show() }
  // Nothing is shown any more (the list is read again from nothing, or the account closed).
  cleared(): void { clearTimeout(this.timer); this.timer = undefined; this.state = 'none' }
  private show(): void { clearTimeout(this.timer); this.timer = undefined; this.state = 'shown'; this.changed() }
}
