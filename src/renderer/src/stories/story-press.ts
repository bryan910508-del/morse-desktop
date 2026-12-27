// backlog #191: a story stops while the pointer is held on it and goes on when let go — tdesktop's press on the story is
// Stories::Controller::contentPressed(true) → togglePaused (media_view_overlay_widget.cpp:8013-8015, media_stories_controller.cpp:1478-1486),
// its release contentPressed(false) (:8524-8525). As TI (StoryContainerScreen.swift:478-497 isHoldingTouch) it stops at the press, and
// a short press still steps by its zone; one held for a long press's time (UILongPressGestureRecognizer's 0.5 s) only goes on.
export const storyHoldMs = 500
export class StoryPress {
  private downAt: number | null = null
  constructor(private readonly onHeld: (held: boolean) => void) {}
  press(button: number, now: number): void {
    if (button !== 0) return
    this.cancel()
    this.downAt = now; this.onHeld(true)
  }
  // Whether the release is a tap — the zone's step then goes.
  release(now: number): boolean {
    const at = this.downAt
    if (at === null) return false
    this.downAt = null; this.onHeld(false)
    return now - at < storyHoldMs
  }
  cancel(): void {
    if (this.downAt === null) return
    this.downAt = null; this.onHeld(false)
  }
}
