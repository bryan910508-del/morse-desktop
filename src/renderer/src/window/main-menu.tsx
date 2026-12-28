// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useState, type ReactNode } from 'react'
import { Archive, ChevronDown, List, Moon } from 'lucide-react'
import { desktop, useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { useShortcut } from '../app/shortcuts'
import { Avatar } from '../ui/avatar'
import { Switch } from '../ui/controls'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { confirmBox } from '../ui/layers'
import { archiveMenuShown, setArchiveInMainMenu, useArchiveInMainMenu, useArchiveLine } from '../dialogs/archive-placement'
import { mainMenuItems } from './main-menu-items'
import { AccountsList } from './accounts-list'
import { showSettingsBox } from '../settings/settings-box'
import { tr } from '../../../shared/i18n'
import { otherAccountsMenuBadge } from '../../../shared/app-badge'
import type { AccountAuthState } from '../../../shared/auth'

export function MainMenuItem({ icon, label, onClick, separatorBefore }: { icon: ReactNode; label: string; onClick(): void; separatorBefore?: boolean }) {
  return <>
    {separatorBefore && <div className="main-menu-separator" role="separator" />}
    <button type="button" className="main-menu-item" onClick={() => { controller.setMainMenu(false); onClick() }}>{icon}<span>{label}</span></button>
  </>
}

// B594: tdesktop MainMenu::setupArchive (window_main_menu.cpp:491-592) — the archive moved here stands below the
// accounts and above the actions with a separator under it, its unread chats counted in grey. A left click opens it;
// a right click (or the menu key) gives «Move to chat list» (:539-552), the one way back (window_peer_menu.cpp:2073).
function ArchiveMenuItem({ accountUid, unread }: { accountUid: string; unread: number }) {
  const openMenu = (point: { x: number; y: number }): void => popupMenu.open(point, [
    { label: tr('채팅 목록으로 옮기기'), icon: <List size={18} />, onSelect: () => {
      if (!setArchiveInMainMenu(accountUid, false)) { controller.toast(tr('설정을 저장하지 못했습니다.'), 'error'); return }
      controller.setMainMenu(false)
    } }
  ])
  return <>
    <button type="button" className="main-menu-item main-menu-archive" onClick={() => controller.openArchive()}
      onContextMenu={event => { event.preventDefault(); openMenu(pointFor(event, event.currentTarget)) }}
      onKeyDown={event => { if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') { event.preventDefault(); openMenu(pointFor(null, event.currentTarget)) } }}>
      <Archive size={20} /><span>{tr('보관함')}</span>{unread > 0 && <span className="dialog-row-badge muted">{unread}</span>}
    </button>
    <div className="main-menu-separator" role="separator" />
  </>
}

// Window::MainMenu: cover with the account and night mode, then actions.
const noAccountStates: AccountAuthState[] = []
export function MainMenu({ accountUid }: { accountUid: string }) {
  const profile = useDesktop(snapshot => snapshot?.selfProfile ?? null)
  const account = useDesktop(snapshot => snapshot?.accounts.find(item => item.uid === snapshot.activeAccountUid) ?? null)
  const theme = useDesktop(snapshot => snapshot?.preferences.theme ?? 'system')
  const systemDark = useDesktop(snapshot => snapshot?.systemDark ?? true)
  const nightTheme = useDesktop(snapshot => snapshot?.preferences.nightTheme ?? 'dark')
  const appVersion = useDesktop(snapshot => snapshot?.appVersion ?? '')
  const archive = useArchiveLine(accountUid), inMainMenu = useArchiveInMainMenu(accountUid)
  // B191: the account list is open unless the person closed it, and stays as they left it (tdesktop
  // Core::Settings::_mainMenuAccountsShown = true, core_settings.h:1146; MainMenu::toggleAccounts saves it,
  // window_main_menu.cpp:596·614). The press shows its result at once; the saved value follows.
  const saved = useDesktop(snapshot => snapshot?.preferences.mainMenuAccountsShown ?? true)
  const [pressed, setPressed] = useState<boolean | null>(null)
  const accounts = pressed ?? saved
  const othersBadge = otherAccountsMenuBadge(useDesktop(snapshot => snapshot?.accountStates ?? noAccountStates), accounts)
  const toggleAccounts = (): void => {
    const next = !accounts
    setPressed(next)
    void window.morse.updatePreferences({ mainMenuAccountsShown: next }).then(value => desktop.replace(value))
      .catch(reason => { setPressed(null); controller.toast(errorText(reason, tr('설정을 저장하지 못했습니다.')), 'error') })
  }
  useShortcut(150, command => { if (command === 'back') { controller.setMainMenu(false); return true } return false })
  const dark = theme === 'dark' || theme === 'black' || (theme === 'system' && systemDark)
  // P2 gaps-20 ★1 · #2 (tdesktop ToggleNightModeWithConfirmation, window_theme.cpp:1513-1531 · readThemeAfterSwitch :1257): a theme
  // following the system stops following only once asked; night on again is the night theme last chosen.
  async function switchNight(value: boolean): Promise<void> {
    if (theme === 'system' && !await confirmBox({ title: tr('야간 모드'), text: tr('지금은 시스템 설정을 따라 바뀌어요. 이제부터 직접 바꿀까요?'), confirm: tr('직접 바꾸기') })) return
    try { desktop.replace(await window.morse.updatePreferences({ theme: value ? nightTheme : 'light' })) }
    catch { controller.toast(tr('테마를 바꾸지 못했습니다.'), 'error') }
  }
  const name = profile?.profile?.displayName || account?.displayName || 'Morse'
  const userId = profile?.profile?.userId || account?.userId || ''
  return <div className="main-menu-layer" onMouseDown={event => { if (event.target === event.currentTarget) controller.setMainMenu(false) }}>
    <nav className="main-menu" aria-label={tr('메인 메뉴')}>
      {/* tdesktop keeps the menu below the macOS title bar, so the window buttons never cover the photo. */}
      <header className="main-menu-cover">
        <button type="button" className="main-menu-userpic" aria-expanded={accounts} aria-label={tr('계정 목록')} onClick={toggleAccounts}>
          <Avatar name={name} url={profile?.photo.status === 'ready' ? profile.photo.url : null} size={48} />
        </button>
        {/* P2 gaps-57 3-1 (window_main_menu.cpp:625-633 · :830-834): the name line opens the accounts list too. */}
        <button type="button" className="main-menu-account" aria-expanded={accounts} onClick={toggleAccounts}><strong className="ellipsis">{name}</strong>{userId && <span className="ellipsis">@{userId}</span>}</button>
        <button type="button" className={`main-menu-accounts-toggle${accounts ? ' open' : ''}`} aria-expanded={accounts} aria-label={tr('계정 목록')} title={tr('계정 목록')} onClick={toggleAccounts}><ChevronDown size={20} /></button>
        {othersBadge && <span className="main-menu-accounts-badge" aria-label={tr('읽지 않은 메시지 {0}개', [othersBadge])}>{othersBadge}</span>}
      </header>
      {accounts && <AccountsList variant="menu" onDone={() => controller.setMainMenu(false)} />}
      <div className="main-menu-items">
        {archiveMenuShown(inMainMenu, archive) && <ArchiveMenuItem accountUid={accountUid} unread={archive!.unread} />}
        {mainMenuItems(accountUid).map(item => <MainMenuItem key={item.label} {...item} />)}
        <label className="main-menu-item main-menu-night-row"><Moon size={20} /><span>{tr('야간 모드')}</span><Switch checked={dark} label={tr('야간 모드')} onChange={value => { void switchNight(value) }} /></label>
      </div>
      {/* P2 gaps-8 #16 (window_main_menu.cpp:390-415): the version line opens the app's information. */}
      <footer className="main-menu-footer"><button type="button" className="main-menu-version" onClick={() => { controller.setMainMenu(false); showSettingsBox(accountUid, 'about') }}>Morse Desktop {appVersion}</button></footer>
    </nav>
  </div>
}
