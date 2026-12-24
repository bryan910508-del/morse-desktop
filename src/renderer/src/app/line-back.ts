import { useEffect, useRef } from 'react'
import { LineRounds } from '../history/photo-load'
import { useDesktop } from './store'

// #619 S10 · S22: what a dropped line left as an error on screen is asked for again when the account's line is back (tdesktop keeps the
// loader of a dropped line and goes on, download_manager_mtproto.cpp:944-951), as a chat's photos are (#515) — a line that keeps
// coming and going is not followed without end. Answers whether the line is ready now.
export function useLineBack(waiting: boolean, again: () => void): boolean {
  const ready = useDesktop(snapshot => snapshot?.link === 'ready'), rounds = useRef(new LineRounds()), last = useRef(again), was = useRef(ready)
  last.current = again
  useEffect(() => { if (waiting) rounds.current.dropped(Date.now()) }, [waiting])
  useEffect(() => {
    const back = ready && !was.current
    was.current = ready
    if (back && waiting && rounds.current.mayAsk(Date.now())) last.current()
  }, [ready, waiting])
  return ready
}
