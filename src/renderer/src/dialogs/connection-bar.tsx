import { useEffect, useRef, useState } from 'react'
import { barHold, barSlide } from '../app/connection'
import { Spinner } from '../ui/controls'

// The room the list keeps at its end, so that its last chat is never under the bar (12 below it, 38 high, 8 above).
export const connectionBarRoom = 58

// #455 (user 12-21): what the connection is doing floats over the foot of the list, as wide as the list (tdesktop's connecting widget is a small pill in
// the corner) — neither the list, the folders nor the search field moves for it.
export function ConnectionBar({ label }: { label: string }) {
  const [shown, setShown] = useState(''), [leaving, setLeaving] = useState(false), since = useRef(0)
  useEffect(() => {
    if (label) { if (!shown || leaving) since.current = performance.now(); setShown(label); setLeaving(false); return }
    if (!shown) return
    const hold = barHold(since.current, performance.now())
    const leave = setTimeout(() => setLeaving(true), hold), end = setTimeout(() => { setShown(''); setLeaving(false) }, hold + barSlide)
    return () => { clearTimeout(leave); clearTimeout(end) }
  }, [label])
  return shown ? <div className={`dialogs-connection${leaving ? ' leaving' : ''}`} role="status"><Spinner size={16} /><span className="ellipsis">{shown}</span></div> : null
}
