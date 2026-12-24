// Telegram R-66 (history_widget.cpp:8481-8482, 8532-8533): when the area above the composer gets shorter — the
// composer grows a line, a reply or edit bar opens — a chat that was at its bottom is scrolled to its bottom again; one
// scrolled up keeps its place. Returns the new height, the one the next resize is compared with.
export interface ScrollBox { readonly clientHeight: number; readonly scrollHeight: number; scrollTop: number }
export function keepBottomOnResize(box: ScrollBox, previousHeight: number, atBottom: boolean): number {
  const height = box.clientHeight
  if (atBottom && height < previousHeight) box.scrollTop = box.scrollHeight
  return height
}
// Review 19:5x (O2): a list is at its end only when nothing is left below it — tdesktop's `wasScrollTop >=
// _scroll->scrollTopMax()` (history_widget.cpp:8661-8662 · :8763-8764), the one test its follow (:8712-8713 · :8771-8773),
// a new message read at the bottom (:4659-4671) and the bar dropped on close (:4622) use. Qt scrolls by whole pixels;
// Chromium's scrollTop can be fractional (zoom, HiDPI), so less than one pixel left is the end. The chat's and the inquiry
// room's follow, their bottom reads (visible-read.ts B104, the room's B618) and the room's «end chosen» (R4 · R5) all ask
// this. Only ↓ keeps its own 480 px (historyToDownShownAfter, chat_helpers.style:1213).
export function atEnd(distance: number): boolean {
  return distance < 1
}
// B184: only a window that reaches the newest message follows its bottom. One read down from a jump is at its
// bottom only until the next page comes, and that page is added below with the view kept where it is — tdesktop's
// loadMessagesDown adds rows and scrolls nowhere until the history is loadedAtBottom (history_widget.cpp:4990-5001).
export function followsBottom(distance: number, newerAvailable: boolean): boolean {
  return atEnd(distance) && !newerAvailable
}
// B307 (tdesktop HistoryWidget::updateListSize, history_widget.cpp:8661-8713): when the list changes with nothing asked
// of the scroll — a message grows by a reaction shown at once, shrinks by one taken back — a history followed at its
// bottom is put at its bottom in the same pass; one read away from it keeps its place.
export function keepsBottomOnChange(asked: boolean, atBottom: boolean, settled: boolean): boolean {
  return !asked && atBottom && settled
}
// B372: the end of a list with no paging of its own (the 1:1 inquiry room), by the chat history's rule above. Read at its
// bottom (followsBottom) it follows what is added at its end and what grows; a send from here takes it there (tdesktop
// MessageSent → scrollTopMax, history_widget.cpp:846-847); read further up, a message that arrives keeps the place, and
// «최근 메시지로 이동» stays (historyToDown).
export class EndFollower {
  private atBottom = true
  private sent = 0
  private newerAvailable = false
  // Plan 2026-11-15-inquiry-older-pages S2: a list that does not reach its newest (read around a message) is never at its
  // end — the page read below is added with the view kept where it is (followsBottom, B184).
  // Review 22:4x: whether the list is read at its end, before a change at its end is laid out (an inquiry room's bar).
  get following(): boolean { return this.atBottom }
  reaches(end: boolean): void { this.newerAvailable = !end; if (!end) this.atBottom = false }
  // The reading place after a scroll; returns how far the bottom is.
  scrolled(box: ScrollBox): number {
    const distance = box.scrollHeight - box.scrollTop - box.clientHeight
    this.atBottom = followsBottom(distance, this.newerAvailable)
    return distance
  }
  // The list changed at its end; `sending` counts this device's messages still on their way, so a new one is a send.
  changed(box: ScrollBox, sending: number): void {
    if (sending > this.sent) this.atBottom = true
    this.sent = sending
    this.follow(box)
  }
  // A message grew or a picture was measured.
  follow(box: ScrollBox): void { if (keepsBottomOnChange(false, this.atBottom, true)) box.scrollTop = box.scrollHeight }
  toBottom(box: ScrollBox): void { this.atBottom = true; this.follow(box) }
}
