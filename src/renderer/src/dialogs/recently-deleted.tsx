// #1166 (contracts/1166-recently-deleted-chats.md §1): the 1:1s deleted «for me only» in the last seven days, in the chat list's place. Names, photos and the days
// left; nothing of what was written. #1182: and the 1:1s deleted for everyone, which come back to everyone, and the cleared histories, whose chats are still in
// the list — one row for a chat, saying what was done last. With the app lock on, the passcode is asked for each time the screen opens, and again once the app was left.
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Fingerprint, RotateCcw, Trash2 } from 'lucide-react'
import { tr } from '../../../shared/i18n'
import { daysLeft, nextDayChange, type RecentlyDeletedChat } from '../../../shared/recently-deleted'
import { trackWrite } from '../app/drafts'
import { errorText } from '../app/format'
import { serverTimeNow } from '../app/server-time'
import { useDesktop } from '../app/store'
import { SelfAvatar, SelfName, savedChatId, useOwnFace } from '../app/self-row'
import { controller } from '../app/ui'
import { SwipeBack, useSwipeBack } from '../history/use-swipe'
import { usePasscodeWait } from '../settings/passcode-wait'
import { Spinner } from '../ui/controls'
import { confirmBox } from '../ui/layers'
import { pointFor, popupMenu } from '../ui/popup-menu'
import { UserAvatar } from '../ui/user-avatar'

const none: RecentlyDeletedChat[] = []
export function useRecentlyDeletedOn(accountUid: string): boolean { return useSwitch(accountUid, 'recentlyDeletedOn') }
export function useRecentlyDeletedBothOn(accountUid: string): boolean { return useSwitch(accountUid, 'recentlyDeletedBothOn') }
function useSwitch(accountUid: string, name: 'recentlyDeletedOn' | 'recentlyDeletedBothOn'): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    let alive = true
    setOn(false)
    void window.morse[name](accountUid).then(next => { if (alive) setOn(next === true) }, () => {})
    return () => { alive = false }
  }, [accountUid, name])
  return on
}
// The rows whose days are not over by the server's clock, looked at again when one of them has a day less.
export function useRecentlyDeleted(): { rows: RecentlyDeletedChat[]; now: number } {
  const all = useDesktop(snapshot => snapshot?.recentlyDeleted) ?? none, offset = useDesktop(snapshot => snapshot?.serverClockOffset ?? 0), [, look] = useState(0)
  const now = serverTimeNow(offset), rows = all.filter(row => row.until > now), next = nextDayChange(rows, now)
  useEffect(() => {
    if (next === null) return
    const timer = setTimeout(() => look(count => count + 1), Math.min(2147483647, next + 50))
    return () => clearTimeout(timer)
  })
  return { rows, now }
}

const failed = (): string => tr('하지 못했어요. 다시 시도해 주세요.')
async function restoreDeleted(accountUid: string, row: RecentlyDeletedChat): Promise<void> {
  try {
    const result = await trackWrite(window.morse.restoreChat(accountUid, row.chatId))
    controller.toast(result === 'gone' ? tr('되살릴 메시지가 없어요') : row.cleared ? tr('대화 기록을 되살렸어요') : tr('{0}님과의 대화를 되살렸어요', [row.title]))
  } catch (reason) { controller.toast(errorText(reason, failed()), 'error') }
}
// A chat whose person has no name here is asked about without one, as on the phones.
const nameless = (name: string): boolean => !name || name === tr('알 수 없음') || name === tr('탈퇴한 계정')
const askOne = (accountUid: string, { title: name, chatId, cleared }: RecentlyDeletedChat): string => {
  if (cleared) return nameless(name) || chatId === savedChatId(accountUid) ? tr('지운 대화 기록을 삭제할까요?') : tr('{0}님과의 지운 대화 기록을 삭제할까요?', [name])
  return nameless(name) ? tr('대화를 삭제할까요?') : tr('{0}님과의 대화를 삭제할까요?', [name], 'deleted')
}
// Whom it goes for. Of several, one that comes back to everyone is reason enough to say that none does any more.
function forgetWords(accountUid: string, rows: readonly RecentlyDeletedChat[]): string {
  const own = (row: RecentlyDeletedChat): boolean => row.chatId === savedChatId(accountUid)
  if (rows.length === 1 && own(rows[0]!)) return tr('내 모든 기기에서 영구적으로 삭제돼요.')
  if (rows.some(row => row.both && !own(row))) return rows.length > 1 ? tr('모두 영구적으로 삭제돼요. 되살릴 수 없어요.') : tr('모두에게서 영구적으로 삭제돼요.')
  return rows.length > 1 ? tr('내 모든 기기에서 영구적으로 삭제돼요.\n상대방에게는 남아요.', [], 'many') : tr('내 모든 기기에서 영구적으로 삭제돼요.\n상대방에게는 남아요.')
}
const askForget = (accountUid: string, rows: readonly RecentlyDeletedChat[], all: boolean, signal?: AbortSignal): Promise<boolean> =>
  confirmBox({ title: all ? tr('지운 대화 {0}개를 삭제할까요?', [rows.length]) : askOne(accountUid, rows[0]!), confirm: tr('영구 삭제', [], 'deleted'), danger: true, signal, text: forgetWords(accountUid, rows) })
async function forgetDeleted(accountUid: string, rows: readonly RecentlyDeletedChat[]): Promise<void> {
  try { await trackWrite(window.morse.forgetDeletedChats(accountUid, rows.map(row => row.chatId))) }
  catch (reason) { controller.toast(errorText(reason, failed()), 'error') }
}

// The app lock's own passcode, or Touch ID where the lock screen offers it.
export function DeletedGate({ onOpen }: { onOpen(): void }) {
  const state = useDesktop(snapshot => snapshot?.appLock ?? null), touch = state?.systemUnlock === 'touch-id' && state.systemUnlockEnabled && state.systemUnlockAllowed
  const [passcode, setPasscode] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), input = useRef<HTMLInputElement>(null), wait = usePasscodeWait()
  useEffect(() => { void wait.look() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!busy) { input.current?.focus(); if (error) input.current?.select() } }, [busy]) // eslint-disable-line react-hooks/exhaustive-deps
  async function submit(): Promise<void> {
    if (busy) return
    if (!passcode) { input.current?.focus(); return }
    setBusy(true)
    try {
      const result = await window.morse.appLock.check(passcode)
      if (result === 'correct') { onOpen(); return }
      // The fifth wrong one starts a wait of its own.
      if (await wait.look()) setError('')
      else setError(result === 'flood' ? tr('시도 횟수가 너무 많습니다. 잠시 후 다시 시도해 주세요.') : tr('암호가 올바르지 않습니다'))
    } catch (reason) { setError(errorText(reason, tr('잠금을 해제하지 못했습니다.'))) }
    finally { setBusy(false) }
  }
  // #1233: its Touch ID window goes with it — opened with the passcode, or left.
  const asking = useRef(false)
  useEffect(() => () => { if (asking.current) void window.morse.appLock.endSystemCheck().catch(() => {}) }, [])
  async function byTouch(): Promise<void> {
    if (asking.current) return
    asking.current = true
    const yes = await window.morse.appLock.systemCheck().catch(() => false)
    asking.current = false
    if (yes) onOpen()
  }
  return <form className="deleted-gate" onSubmit={event => { event.preventDefault(); void submit() }}>
    <strong>{tr('앱 잠금을 풀어 주세요')}</strong>
    <p>{tr('다른 사람이 지운 대화를 보지 못하게 해요')}</p>
    <div className="lock-screen-field">
      <input ref={input} type="password" value={passcode} placeholder={tr('암호')} maxLength={256} aria-label={tr('암호')} autoComplete="off" aria-invalid={Boolean(error)} disabled={busy}
        onChange={event => { setPasscode(event.target.value); setError('') }} />
      {touch && <button type="button" className="icon-button" aria-label={tr('Touch ID로 잠금 해제')} onClick={() => { void byTouch() }}><Fingerprint size={20} /></button>}
    </div>
    <p className="lock-screen-error" role={wait.words ? 'timer' : 'alert'}>{wait.words || error}</p>
    <button type="submit" className="button primary lock-screen-submit" disabled={busy}>{tr('확인', [], 'check')}</button>
  </form>
}

export function RecentlyDeletedList({ accountUid }: { accountUid: string }) {
  const { rows, now } = useRecentlyDeleted(), both = useRecentlyDeletedBothOn(accountUid), own = useOwnFace(accountUid), [busy, setBusy] = useState<readonly string[]>([])
  // The menu and the question over the rows name a chat: they go with the rows when the passcode is asked for again.
  const shown = useRef<AbortController | null>(null)
  useEffect(() => { const mine = shown.current = new AbortController(); return () => { mine.abort(); popupMenu.close() } }, [])
  // One at a time for a chat: what is shown changes only once the server has answered.
  const run = (some: readonly RecentlyDeletedChat[], work: () => Promise<void>): void => {
    const ids = some.map(row => row.chatId)
    if (ids.some(id => busy.includes(id))) return
    setBusy(all => [...all, ...ids]); void work().finally(() => setBusy(all => all.filter(id => !ids.includes(id))))
  }
  const forget = async (some: readonly RecentlyDeletedChat[], all: boolean): Promise<void> => { if (await askForget(accountUid, some, all, shown.current?.signal)) run(some, () => forgetDeleted(accountUid, some)) }
  const menu = (row: RecentlyDeletedChat, point: { x: number; y: number }): void => popupMenu.open(point, [
    { label: tr('되살리기'), icon: <RotateCcw size={18} />, onSelect: () => run([row], () => restoreDeleted(accountUid, row)) }, 'separator',
    { label: tr('영구 삭제', [], 'deleted'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void forget([row], false) } }
  ])
  if (!rows.length) return <div className="dialogs-empty"><strong>{tr('최근 삭제한 대화가 없어요')}</strong></div>
  return <div className="dialogs-scroll">
    <p className="deleted-note">{both || rows.some(row => row.both || row.cleared) ? tr('지운 대화는 7일 동안 여기에 있다가 사라져요.') : tr('지운 대화는 7일 동안 여기에 있다가 사라져요. 상대방은 알 수 없어요.')}</p>
    {rows.map(row => <button key={row.chatId} type="button" className="dialog-row deleted-row" disabled={busy.includes(row.chatId)} onClick={event => menu(row, pointFor(event, event.currentTarget))}
      onContextMenu={event => { event.preventDefault(); menu(row, pointFor(event, event.currentTarget)) }}>
      {row.chatId === savedChatId(accountUid) ? <SelfAvatar accountUid={accountUid} size={46} /> : <UserAvatar uid={row.peerUid} name={row.title} size={46} />}
      <span className="deleted-row-text">
        {row.chatId === savedChatId(accountUid) ? <span className="deleted-row-own"><SelfName name={own.name} className="dialog-row-name" /></span> : <span className="dialog-row-name ellipsis">{row.title}</span>}
        {(row.cleared || row.both) && <span className="deleted-row-how ellipsis">{row.cleared ? tr('대화 기록 삭제함') : tr('모두에게 삭제함')}</span>}
      </span>
      {busy.includes(row.chatId) ? <Spinner size={16} /> : <span className="dialog-row-time">{tr('{0}일 남음', [daysLeft(row.until, now)], 'chat')}</span>}
    </button>)}
    <div className="notes-more"><button type="button" className="button flat danger" disabled={busy.length > 0} onClick={() => { void forget(rows, true) }}>{tr('모두 영구 삭제')}</button></div>
  </div>
}

export function RecentlyDeletedScreen({ accountUid }: { accountUid: string }) {
  const lockOn = useDesktop(snapshot => snapshot?.appLock?.enabled ?? false), [open, setOpen] = useState(false)
  useEffect(() => {
    const away = (): void => { if (document.hidden || !document.hasFocus()) setOpen(false) }
    window.addEventListener('blur', away); document.addEventListener('visibilitychange', away)
    return () => { window.removeEventListener('blur', away); document.removeEventListener('visibilitychange', away) }
  }, [])
  // #1183: closed by two fingers to the right, as by its arrow.
  const column = useRef<HTMLDivElement>(null), swipe = useSwipeBack(column, () => controller.closeDeleted())
  return <div ref={column} className="dialogs" aria-label={tr('최근 삭제한 대화')}>
    <SwipeBack frames={swipe} />
    <div className="top-bar deleted-bar">
      <button type="button" className="icon-button" aria-label={tr('뒤로')} onClick={() => controller.closeDeleted()}><ArrowLeft size={20} /></button>
      <strong className="ellipsis">{tr('최근 삭제한 대화')}</strong>
    </div>
    {!lockOn || open ? <RecentlyDeletedList accountUid={accountUid} /> : <DeletedGate onOpen={() => setOpen(true)} />}
  </div>
}
