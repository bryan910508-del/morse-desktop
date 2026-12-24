// P2 gaps 11-27 #8: the ways back after a reply's quote took the history to its original — tdesktop CornerButtons'
// _replyReturns (history/view/history_view_corner_buttons.cpp @42f8a36d4). The newest is the one ↓ goes to.
export class ReplyReturns {
  private stack: string[] = []
  current(): string | null { return this.stack[this.stack.length - 1] ?? null }
  // doneJumpFrom (:719-735): the jump's target is no longer a way back (skipReplyReturn :377-385), its origin is.
  push(origin: string, target?: string): void {
    if (target) while (this.current() === target) this.stack.pop()
    this.stack.push(origin)
  }
  // calculateNextReplyReturn (:387-397).
  pop(): void { this.stack.pop() }
  // A chat of its own (setReplyReturns per history).
  clear(): void { this.stack = [] }
  // HistoryWidget::updateReplyReturns-ish (history_widget.cpp:5431-5459): a way back drawn in the history goes once the
  // history is at its end, or shows it above its middle. `top` is where a message is drawn, or null when it is not.
  // Whether any went.
  passed(top: (id: string) => number | null, scrollTop: number, height: number, atEnd: boolean): boolean {
    let went = false
    for (let id = this.current(); id !== null; id = this.current()) {
      const at = top(id)
      if (at === null || !(atEnd || at < scrollTop + height / 2)) break
      this.stack.pop(); went = true
    }
    return went
  }
}
