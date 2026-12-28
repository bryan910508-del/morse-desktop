import { useEffect, useRef, useState, type ReactNode } from 'react'
import { barHold, barSlide, linkLabel, useShownConnection } from '../app/connection'
import { useDesktop } from '../app/store'
import { retrySeconds } from '../../../shared/link-shown'
import { tr } from '../../../shared/i18n'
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

// P2 gaps-20 #12: «N초 뒤 다시 연결…» and one try now (tdesktop lng_reconnecting · lng_reconnecting_try_now).
function RetryLine({ accountUid, retryAt, now }: { accountUid: string; retryAt: number; now: number }) {
  return <>{tr('{0}초 뒤 다시 연결…', [retrySeconds(retryAt, now)])}
    <button type="button" className="dialogs-connection-retry" onClick={() => { void window.morse.retryLinkNow(accountUid).catch(() => {}) }}>{tr('지금 시도')}</button></>
}

// The foot of the window's left column, whichever list is there: the chats, the channels or the notes (#371 — Telegram's phones say it in every screen's title).
export function ColumnConnection({ accountUid }: { accountUid: string }) {
  const shownConnection = useShownConnection()
  // P2 gaps-20 #12 (tdesktop lng_reconnecting · «Try now», window_connecting_widget.cpp:456-476 · :636-644): while a stopped list waits
  // to listen again, the line counts down to it and offers one try now.
  const retryAt = useDesktop(snapshot => snapshot?.linkRetryAt ?? null)
  const [retryNow, setRetryNow] = useState(() => Date.now())
  useEffect(() => {
    if (retryAt === null) return
    setRetryNow(Date.now())
    const timer = setInterval(() => setRetryNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [retryAt])
  return <ConnectionBar label={linkLabel(shownConnection)} still={shownConnection === 'waiting-network'}
    line={shownConnection === 'connecting' && retryAt !== null && retryAt > retryNow ? <RetryLine accountUid={accountUid} retryAt={retryAt} now={retryNow} /> : undefined} />
}
