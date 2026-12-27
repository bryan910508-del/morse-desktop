import { useEffect, useRef, useState, type ReactNode } from 'react'
import { barHold, barSlide } from '../app/connection'
import { Spinner } from '../ui/controls'

// The room the list keeps at its end, so that its last chat is never under the bar (12 below it, 38 high, 8 above).
export const connectionBarRoom = 58

// #455 (user 12-21): what the connection is doing floats over the foot of the list, as wide as the list (tdesktop's connecting widget is a small pill in
// the corner) — neither the list, the folders nor the search field moves for it.
// line (P2 gaps-20 #12): what is drawn in the label's place while it lasts — the seconds left and «지금 시도»; still: no ring
// while there is no network to try (tdesktop's connecting widget).
export function ConnectionBar({ label, line, still }: { label: string; line?: ReactNode; still?: boolean }) {
  const [shown, setShown] = useState(''), [leaving, setLeaving] = useState(false), since = useRef(0)
  useEffect(() => {
    if (label) { if (!shown || leaving) since.current = performance.now(); setShown(label); setLeaving(false); return }
    if (!shown) return
    const hold = barHold(since.current, performance.now())
    const leave = setTimeout(() => setLeaving(true), hold), end = setTimeout(() => { setShown(''); setLeaving(false) }, hold + barSlide)
    return () => { clearTimeout(leave); clearTimeout(end) }
  }, [label])
  return shown ? <div className={`dialogs-connection${leaving ? ' leaving' : ''}`} role="status">{!still && <Spinner size={16} />}<span className="ellipsis">{label && line ? line : shown}</span></div> : null
}
