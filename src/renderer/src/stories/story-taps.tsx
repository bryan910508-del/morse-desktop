import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { tr } from '../../../shared/i18n'
import { StoryPress } from './story-press'

// The story's two zones (the left third back, the rest on, as on the phones) for the person's, one's own and a channel's viewer alike: a press holds the story
// (onHeld) until it is let go, a short one steps (story-press.ts, backlog #191). A click from the keyboard (detail 0) steps at once.
// While a reply is being written in `field` a press only leaves it, as on the phones (StoryViewerUi.kt:594); the next one steps.
export function StoryTaps({ previous, next, onHeld, field }: { previous(): void; next(): void; onHeld(held: boolean): void; field?: RefObject<HTMLInputElement | null> }) {
  const held = useRef(onHeld), leaves = useRef(false)
  held.current = onHeld
  const press = useMemo(() => new StoryPress(value => held.current(value)), [])
  useEffect(() => () => press.cancel(), [press])
  const zone = (side: 'previous' | 'next', step: () => void, label: string) => <button type="button" className={`story-tap ${side}`} aria-label={label} tabIndex={-1}
    onPointerDown={event => { leaves.current = Boolean(field?.current && field.current === document.activeElement); if (leaves.current) field!.current!.blur(); press.press(event.button, event.timeStamp); if (event.button === 0) event.currentTarget.setPointerCapture?.(event.pointerId) }}
    onPointerUp={event => { if (press.release(event.timeStamp) && !leaves.current) step() }}
    onPointerCancel={() => press.cancel()} onLostPointerCapture={() => press.cancel()}
    onClick={event => { if (event.detail === 0) step() }} />
  return <>{zone('previous', previous, tr('이전'))}{zone('next', next, tr('다음'))}</>
}
