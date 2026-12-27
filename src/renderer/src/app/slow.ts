import { useEffect, useState } from 'react'

// #1167: whether something has been waited for long enough to say so. What comes at once says nothing meanwhile.
export function useSlow(waiting: boolean, ms = 1000): boolean {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!waiting) { setSlow(false); return }
    const timer = setTimeout(() => setSlow(true), ms)
    return () => clearTimeout(timer)
  }, [waiting, ms])
  return waiting && slow
}
