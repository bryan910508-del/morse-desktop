import { useEffect, useRef, useState } from 'react'
import { Fingerprint } from 'lucide-react'
import { useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { confirmBox } from '../ui/layers'
import { tr } from '../../../shared/i18n'
import { onlyHereNote } from '../../../shared/backup-code-text'
import { usePasscodeWait } from '../settings/passcode-wait'

const floodText = tr('시도 횟수가 너무 많습니다. 잠시 후 다시 시도해 주세요.')

// Window::PasscodeLockWidget: passcode, submit and log out. Touch ID is suggested once the
// passcode was entered in this run; a failed prompt waits a second (kSystemUnlockDelay).
export function LockScreen() {
  const state = useDesktop(snapshot => snapshot?.appLock ?? null)
  const [passcode, setPasscode] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  // P2 gaps-18 #3 (window_lock_widgets.cpp:294-296 · :311-328): an empty field is marked; the field waits while the passcode is checked
  // and comes back focused, a wrong one selected.
  const [empty, setEmpty] = useState(false)
  const wait = usePasscodeWait()
  useEffect(() => { void wait.look() }, [])
  const input = useRef<HTMLInputElement>(null), prompting = useRef(false), typed = useRef(false), cooldown = useRef(0), selectAfter = useRef(false)
  const touch = state?.systemUnlock === 'touch-id' && state.systemUnlockEnabled
  const allowed = Boolean(touch && state?.systemUnlockAllowed)
  async function systemUnlock(): Promise<void> {
    if (!allowed || prompting.current || Date.now() < cooldown.current) return
    prompting.current = true
    try { if (await window.morse.appLock.systemUnlock() === 'no') cooldown.current = Date.now() + 1000 }
    catch { cooldown.current = Date.now() + 1000 }
    finally { prompting.current = false; input.current?.focus() }
  }
  useEffect(() => {
    if (busy) return
    input.current?.focus()
    if (selectAfter.current) { selectAfter.current = false; input.current?.select() }
  }, [busy])
  useEffect(() => {
    if (!allowed) return
    if (document.hasFocus()) void systemUnlock()
    // #1233: whoever has begun on the passcode is not asked again each time the window comes to the front; the button still asks.
    const focus = (): void => { if (!typed.current) void systemUnlock() }
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [allowed])
  async function submit(): Promise<void> {
    if (busy) return
    if (!passcode) { setEmpty(true); input.current?.focus(); return }
    setBusy(true)
    try {
      const result = await window.morse.appLock.unlock(passcode)
      // The fifth wrong one starts a wait of its own.
      if (result !== 'correct' && await wait.look()) { setError(''); selectAfter.current = true }
      else if (result === 'flood') setError(floodText)
      else if (result === 'wrong') { setError(tr('암호가 올바르지 않습니다')); selectAfter.current = true }
    } catch (reason) { setError(errorText(reason, tr('잠금을 해제하지 못했습니다.'))) }
    finally { setBusy(false) }
  }
  async function signOut(): Promise<void> {
    if (!await confirmBox({ title: tr('로그아웃'), text: tr('이 컴퓨터에 저장된 모든 계정에서 로그아웃하고 앱 잠금을 꺼요. 이 컴퓨터에 있는 초안과 아직 보내지 못한 메시지는 지워져요. {0} 서버에 있는 대화는 남아요.\n\n다시 로그인하려면 계정마다 그 계정으로 로그인된 휴대폰(QR 코드 스캔용), 복구 코드, 연결해 둔 Apple이나 Google 계정 중 하나가 필요해요.', [onlyHereNote()]), confirm: tr('로그아웃'), danger: true, overLock: true })) return
    try { await window.morse.appLock.signOut() }
    catch (reason) { controller.toast(errorText(reason, tr('로그아웃하지 못했습니다.')), 'error') }
  }
  return <div className="lock-screen" role="dialog" aria-modal="true" aria-label={tr('Morse 잠금')}>
    <form className="lock-screen-form" onSubmit={event => { event.preventDefault(); void submit() }}>
      {/* The sign-in screens' logo (auth.css .intro-logo: the same size and rounded corners), not a square one. */}
      <img src="/morse.png" alt="" className="intro-logo" />
      <h1>{tr('앱 잠금 암호를 입력하세요')}</h1>
      <div className="lock-screen-field">
        <input ref={input} type="password" value={passcode} placeholder={tr('암호')} maxLength={256} aria-label={tr('암호')} autoComplete="off" aria-invalid={Boolean(error) || empty} disabled={busy}
          onChange={event => { typed.current = true; setPasscode(event.target.value); setEmpty(false); if (error) setError('') }} />
        {allowed && <button type="button" className="icon-button" aria-label={tr('Touch ID로 잠금 해제')} onClick={() => { void systemUnlock() }}><Fingerprint size={20} /></button>}
      </div>
      <p className="lock-screen-error" role={wait.words ? 'timer' : 'alert'}>{wait.words || error}</p>
      <button type="submit" className="button primary lock-screen-submit" disabled={busy}>{tr('확인', [], 'check')}</button>
      <button type="button" className="button flat" onClick={() => { void signOut() }}>{tr('로그아웃')}</button>
      {touch && !state?.systemUnlockAllowed && <p className="lock-screen-note">{tr('Touch ID를 사용하려면 먼저 암호를 입력해야 합니다.')}</p>}
    </form>
  </div>
}
