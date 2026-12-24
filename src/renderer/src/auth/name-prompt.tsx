import { useEffect } from 'react'
import { useDesktop } from '../app/store'
import { controller, useUi } from '../app/ui'
import { TextEditBox } from '../boxes/text-edit-box'
import type { SelfProfile } from '../../../shared/profile'
import { maxProfileNameLength } from '../../../shared/profile-name'
import { namePromptDue, signupNameMessage, signupNameProblem } from '../../../shared/signup-name'
import { tr } from '../../../shared/i18n'

// backlog #66 §6 (contract reports/desktop/2026-11-27-signup-name-contract.md): an account whose name is still its ID —
// made before «새 계정» asked for a name, or by Apple or Google from the connect screen — is asked once to choose
// one. Telegram has nothing like it (its sign-up never ends without a name, intro_signup.cpp:160-187), so this is a
// Morse-only step: once the chat list is drawn, with no other box or the main menu up; «나중에», Esc or a click outside
// leave it, and it is not asked again on this device (kept per account here, nothing on the server).

const key = (accountUid: string): string => `morse.namePromptShown.${accountUid}`
const held = new Set<string>()
export function namePromptShown(accountUid: string): boolean {
  if (held.has(accountUid)) return true
  try { if (localStorage.getItem(key(accountUid)) === '1') { held.add(accountUid); return true } } catch { /* asked at most once while this window lives */ }
  return false
}
export function markNamePromptShown(accountUid: string): void {
  held.add(accountUid)
  try { localStorage.setItem(key(accountUid), '1') } catch { /* this window still asks only once */ }
}
// The account left this Desktop for good (account-window-values.ts): signed in again, it may be asked again.
export function forgetNamePrompt(accountUid: string): void {
  held.delete(accountUid)
  try { localStorage.removeItem(key(accountUid)) } catch { /* nothing kept, nothing to forget */ }
}

function NamePromptBox({ accountUid, profile, close }: { accountUid: string; profile: SelfProfile; close(): void }) {
  return <TextEditBox title={tr('이름을 정해 주세요')} label={tr('이름')} initial="" maxLength={maxProfileNameLength} cancel={tr('나중에')}
    lead={tr('지금은 다른 사람에게 아이디 @{0}(으)로 보여요. 이름을 정하면 대화와 알림에 이름이 보여요.', [profile.userId])}
    problem={name => { const problem = signupNameProblem(name); return problem && problem !== 'empty' ? signupNameMessage(problem) : null }}
    close={close}
    save={name => window.morse.saveProfileName(accountUid, { version: profile.version, displayName: name.trim() }).then(result => ({ outcome: result.status, message: result.message }))} />
}

export function useNamePrompt(accountUid: string, ready: boolean): void {
  const profile = useDesktop(snapshot => snapshot?.selfProfile?.status === 'ready' ? snapshot.selfProfile.profile : null)
  // The official mark as this window already knows it (B178); an official account carries an operator's name, never its ID.
  const official = useDesktop(snapshot => Boolean(snapshot?.contacts?.marks?.[accountUid]))
  const layers = useUi(state => state.layers.length)
  const menuOpen = useUi(state => state.mainMenu)
  useEffect(() => {
    if (!ready || layers > 0 || menuOpen || !profile || profile.uid !== accountUid) return
    if (!namePromptDue({ userId: profile.userId, displayName: profile.displayName, official, shown: namePromptShown(accountUid) })) return
    markNamePromptShown(accountUid)
    controller.showLayer(close => <NamePromptBox accountUid={accountUid} profile={profile} close={close} />)
  }, [accountUid, ready, layers, menuOpen, profile, official])
}
