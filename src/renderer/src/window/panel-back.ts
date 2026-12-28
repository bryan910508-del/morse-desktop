import { useEffect, useRef } from 'react'

// P2 gaps-66 I2 (info_wrap_widget.cpp:1087-1091 · :1097-1106): Esc in a side panel goes back through its own steps first — the
// shared media page to the info, a person to the panel it opened over — as its back button and a swipe do. The panel on top
// answers; false: no step left, the panel closes.
const steps: (() => boolean)[] = []
export function pushPanelBack(step: () => boolean): () => void {
  steps.push(step)
  return () => { const at = steps.lastIndexOf(step); if (at >= 0) steps.splice(at, 1) }
}
export function panelBack(): boolean { return steps[steps.length - 1]?.() ?? false }
export function usePanelBack(step: () => boolean): void {
  const latest = useRef(step); latest.current = step
  useEffect(() => pushPanelBack(() => latest.current()), [])
}
