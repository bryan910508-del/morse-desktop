import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'

// P2 gaps-14 #3 (tdesktop StickersListWidget, chat_helpers/stickers_list_widget.cpp): a sticker held for the system's drag time shows
// large (mousePressEvent → _previewTimer.callOnce(startDragTime) → showPreview, :2515-2517 · :3866-3876); moved onto another while it
// shows, that one shows (:3849-3860); let go, it closes and the press sends nothing (mouseReleaseEvent, :2903-2916). The right button
// is the sticker's menu, never a preview. 500 ms is Qt's default startDragTime.
export const stickerHoldMs = 500
export class StickerHold {
  private timer: unknown = null
  private pressed: string | null = null
  private shown: string | null = null
  constructor(private readonly onPreview: (key: string | null) => void,
    private readonly schedule: (run: () => void, ms: number) => unknown = (run, ms) => setTimeout(run, ms),
    private readonly cancelTimer: (handle: unknown) => void = handle => clearTimeout(handle as ReturnType<typeof setTimeout>)) {}
  press(key: string | null, button: number): void {
    this.release()
    if (!key || button !== 0) return
    this.pressed = key
    this.timer = this.schedule(() => { this.timer = null; if (this.pressed) { this.shown = this.pressed; this.onPreview(this.shown) } }, stickerHoldMs)
  }
  move(key: string | null): void { if (this.shown && key && key !== this.shown) { this.shown = key; this.onPreview(key) } }
  // Whether a preview was shown — then the click the release makes sends nothing.
  release(): boolean {
    if (this.timer !== null) { this.cancelTimer(this.timer); this.timer = null }
    this.pressed = null
    if (this.shown === null) return false
    this.shown = null; this.onPreview(null)
    return true
  }
  cancel(): void { this.release() }
}
// The panel's side: the sticker under the pointer is the one its `data-hold` names; a release anywhere ends the hold, and the click
// a shown preview's release makes is swallowed before the sticker's own onClick.
const keyOf = (target: EventTarget): string | null => (target instanceof Element ? target.closest<HTMLElement>('[data-hold]')?.dataset.hold : undefined) ?? null
export function useStickerHold(): { preview: string | null; handlers: { onPointerDown(event: ReactPointerEvent): void; onPointerMove(event: ReactPointerEvent): void; onClickCapture(event: ReactMouseEvent): void } } {
  const [preview, setPreview] = useState<string | null>(null)
  const hold = useMemo(() => new StickerHold(setPreview), [])
  const swallow = useRef(false)
  useEffect(() => {
    const up = (): void => { swallow.current = hold.release() }
    const stop = (): void => { hold.cancel() }
    window.addEventListener('pointerup', up); window.addEventListener('pointercancel', stop); window.addEventListener('blur', stop)
    return () => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', stop); window.removeEventListener('blur', stop); hold.cancel() }
  }, [hold])
  const handlers = useMemo(() => ({
    onPointerDown: (event: ReactPointerEvent): void => { swallow.current = false; hold.press(keyOf(event.target), event.button) },
    onPointerMove: (event: ReactPointerEvent): void => { hold.move(keyOf(event.target)) },
    onClickCapture: (event: ReactMouseEvent): void => { if (swallow.current) { swallow.current = false; event.preventDefault(); event.stopPropagation() } }
  }), [hold])
  return { preview, handlers }
}
