import { useEffect, useState } from 'react'
import { spokenTime } from '../../../shared/call-line'
import { tr } from '../../../shared/i18n'

// #865: after every fifth wrong passcode none is taken for a while, the right one either (app-lock.ts passcodeWait). What is left of that is said and counted
// down, as the phones do (iOS applock.lockedForFormat), not «in a moment».
export function usePasscodeWait(): { words: string; look(): Promise<boolean> } {
  const [until, setUntil] = useState(0), [, turn] = useState(0)
  useEffect(() => {
    if (!until) return
    const timer = setInterval(() => { if (performance.now() >= until) setUntil(0); else turn(count => count + 1) }, 250)
    return () => clearInterval(timer)
  }, [until])
  const left = until ? until - performance.now() : 0
  return {
    words: left > 0 ? tr('{0} 후 다시 시도하세요', [spokenTime(Math.ceil(left / 1000))]) : '',
    look: async () => { const wait = await window.morse.appLock.wait().catch(() => 0); setUntil(wait > 0 ? performance.now() + wait : 0); return wait > 0 }
  }
}
