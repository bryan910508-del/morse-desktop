import { useState, type CSSProperties } from 'react'

// #457 (user 12-21): the clock of what is on its way, its hands turning as on the phones (iOS MorseOutgoingSendingClockView: the frame with its long hand
// once in 6 s, the other hand once a second) — tdesktop's stands still. CSS turns it (ui.css), so nothing is drawn again for it and a hidden window rests;
// every clock goes by the same time, so one drawn anew does not start over.
// Eight moves a second, not every frame: twenty turning smoothly took 2.4 % of a core, so moved 0.8 % (the limit set is 1 %).
const turn = 6000
export function SendingClock({ size, label, className = '' }: { size: number; label: string; className?: string }) {
  const [at] = useState(() => Math.round(performance.now() % turn))
  return <span className={`sending-clock ${className}`.trimEnd()} role="img" aria-label={label} style={{ width: size, height: size, '--clock-at': at ? `-${at}ms` : '0ms' } as CSSProperties} />
}
