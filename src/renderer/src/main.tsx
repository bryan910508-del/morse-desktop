import { Component, useEffect, useLayoutEffect, useRef, useState, type PropsWithChildren } from 'react'
import { accountShown, notificationArrived, type NotificationTarget, type PendingNotification } from './app/notification-open'
import { createRoot } from 'react-dom/client'
import { chatThemeVariableNames, chatThemeVariables } from '../../shared/chat-themes'
import './styles/tokens.css'
import './styles/base.css'
import './styles/ui.css'
import './styles/window.css'
import './styles/dialogs.css'
import './styles/history.css'
import './styles/info.css'
import './styles/auth.css'
import './styles/chat-themes.css'
import { desktop, useDesktop } from './app/store'
import { installShortcuts } from './app/shortcuts'
import { pageFailed, putAwayForClose } from './app/page-close'
import { showWaitingCodes } from './boxes/shown-codes'
import { controller, preventOrInvoke } from './app/ui'
import { errorText } from './app/format'
import { preventFileDropNavigation } from './app/drop'
import { MainWindow } from './window/main-window'
import { InstallingUpdate } from './window/installing-update'
import { tellUpdateNotInstalled } from './window/update-bar'
import { openLink } from './app/links'
import { language, tr } from '../../shared/i18n'
import { useChannelOperationNotices } from './channels/channel-operations'
import { installTapRecorder } from './app/tap-recorder'
import { drawAppBadge } from './app/app-badge-image'
import { showProblemReportBox } from './settings/problem-report-box'
import { accountSettled, CrashNotice, crashNoticeWait } from './app/crash-notice'
import { takeForgottenAccounts } from './app/account-window-values'
import { listenReadingInput, readingResumed, setReadingIdle } from './app/reading-window'
import { shownTheme } from '../../shared/shown-theme'

function takeOpenLink(): void {
  void window.morse.takeOpenLink().then(url => {
    const uid = desktop.value?.activeAccountUid
    if (url && uid) void openLink(uid, url)
  }).catch(() => {})
}

// A notification of another account opens its chat or inquiry room after the window switches to that account.
let pendingNotification: PendingNotification | null = null
function openNotificationTarget(target: NotificationTarget | null, accountUid: string | null): void {
  if (target?.kind === 'chat') { if (target.messageId && accountUid) controller.openChatAt(accountUid, target.chatId, target.messageId); else controller.openChatFromNotification(target.chatId) }
  else if (target?.kind === 'inquiry') controller.openInquiryRoom(target.channelId, target.inquiryId)
  else if (target?.kind === 'channel') controller.openChannel(target.channelId)
}

class ErrorBoundary extends Component<PropsWithChildren, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true } }
  componentDidCatch(): void { pageFailed() }
  render() {
    return this.state.failed ? <div className="boot"><img src="/morse.png" alt="" /><h1>{tr('화면을 불러오지 못했습니다')}</h1><p>{tr('앱을 다시 열어 주세요.')}</p>
      <button className="button primary" onClick={() => { window.location.reload() }}>{tr('다시 불러오기')}</button></div> : this.props.children
  }
}

function useAppearance(): void {
  const theme = useDesktop(snapshot => snapshot?.preferences.theme ?? 'system')
  const systemDark = useDesktop(snapshot => snapshot?.systemDark ?? true)
  const nightTheme = useDesktop(snapshot => snapshot?.preferences.nightTheme ?? 'dark')
  const fontSize = useDesktop(snapshot => snapshot?.preferences.messageFontSize ?? 14)
  const platform = useDesktop(snapshot => snapshot?.platform ?? 'unsupported')
  const glass = useDesktop(snapshot => snapshot?.windowGlass === true)
  const chatTheme = useDesktop(snapshot => snapshot?.preferences.chatTheme ?? 'classic')
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = shownTheme(theme, nightTheme, systemDark)
    // Chat themes ④ (user 12-06 21:4x): a picture theme's colours and picture for the mode in force («블랙» takes the dark
    // picture), read inside the chat column only (styles/chat-themes.css); «클래식» takes them off.
    const variables = chatThemeVariables(chatTheme, root.dataset.theme !== 'light')
    if (variables) root.dataset.chatPicture = chatTheme; else delete root.dataset.chatPicture
    for (const name of chatThemeVariableNames) { if (variables) root.style.setProperty(name, variables[name]!); else root.style.removeProperty(name) }
    root.dataset.platform = platform
    root.dataset.glass = String(glass)
    root.style.setProperty('--message-font-size', `${fontSize}px`)
  }, [theme, nightTheme, systemDark, fontSize, platform, glass, chatTheme])
}

function App() {
  const ready = useDesktop(snapshot => snapshot !== null)
  const failure = useDesktop(() => desktop.failure)
  const platform = useDesktop(snapshot => snapshot?.platform ?? 'unsupported')
  const account = useDesktop(snapshot => snapshot?.activeAccountUid ?? null)
  useAppearance()
  // A change to a channel post or comment the server refused is told once, wherever the person is.
  useChannelOperationNotices(account)
  useEffect(() => installShortcuts(platform), [platform])
  useEffect(() => {
    controller.resetAccount()
    const next = accountShown(pendingNotification, account, Date.now())
    pendingNotification = next.pending; openNotificationTarget(next.open, account)
  }, [account])
  // A morse:// or talky:// link opens like the same link pressed in a message, once an account is open — and not while the
  // local passcode lock is up: main keeps it, and it opens once the lock goes (review 11:4x, tdesktop checkStartUrls).
  const locked = useDesktop(snapshot => snapshot?.appLock.locked ?? false)
  useEffect(() => { if (ready && account && !locked) takeOpenLink() }, [ready, account, locked])
  // #579: a recovery code whose box a lock, another account or a quit took before it was written down (after resetAccount above).
  useEffect(() => { if (ready && !locked) void showWaitingCodes() }, [ready, account, locked])
  // B594 덧: accounts that left for good while this window was not listening (a fresh window, a reload).
  useEffect(() => { if (ready) takeForgottenAccounts() }, [ready])
  // 0.241.36: the last run ended without quitting — said once, with the logs folder for an inquiry (tdesktop asks at
  // the next launch too, core/crash_report_window.cpp; nothing is sent from here).
  // F-ST-004 B (contract §7-1 2): the notice offers «문제 보고» (R12); the box opens only when pressed. Signed out,
  // there is no support chat to send to, so the logs folder stays the action. Shown once the account state is known,
  // or after crashNoticeWait at most (crash-notice.ts).
  const settled = useDesktop(snapshot => accountSettled(snapshot))
  const [expired, setExpired] = useState(false)
  useEffect(() => { if (!ready) return; const timer = setTimeout(() => setExpired(true), crashNoticeWait); return () => clearTimeout(timer) }, [ready])
  // #865: after the account is known, or its boxes' closing (resetAccount above) would take this one too, and not over the lock.
  const started = ready && (settled || expired) && !locked
  useEffect(() => { if (started) void tellUpdateNotInstalled() }, [started])
  const [installing, setInstalling] = useState(false)
  const crashNotice = useRef<CrashNotice | null>(null)
  crashNotice.current ??= new CrashNotice(() => window.morse.takeCrashNotice(), () => desktop.value?.activeAccountUid ?? null, action => {
    controller.toast(tr('지난번에 Morse가 예기치 않게 종료됐어요.'), 'default', action === 'report'
      ? { label: tr('문제 보고'), run: () => { const now = desktop.value?.activeAccountUid; if (now) showProblemReportBox(now) } }
      : { label: tr('기록 폴더 열기'), run: () => { void window.morse.openLogsFolder().catch(() => {}) } })
  })
  useEffect(() => { crashNotice.current?.update({ ready, settled, expired }) }, [ready, settled, expired])
  useEffect(() => desktop.on(event => {
    if (event.type === 'error') controller.toast(event.message, 'error')
    // Of an account that is not the one shown nothing is said: its profile shows it when it is opened.
    else if (event.type === 'profile-answered') { if (event.accountUid === desktop.value?.activeAccountUid) controller.toast(event.message, event.saved ? 'default' : 'error') }
    else if (event.type === 'attachment-preparing' && event.active) controller.toast(tr('동영상을 압축하고 있어요…'))
    else if (event.type === 'installing-update') setInstalling(true)
    else if (event.type === 'reading-idle') setReadingIdle(event.idle)
    else if (event.type === 'reading-resumed') readingResumed()
    else if (event.type === 'open-link' && desktop.value?.activeAccountUid && !desktop.value.appLock.locked) takeOpenLink()
    else if (event.type === 'accounts-forgotten') takeForgottenAccounts()
    else if (event.type === 'full-screen') document.documentElement.dataset.fullScreen = String(event.value)
    // B348: the Windows taskbar overlay is drawn here and handed back to the main process.
    // B348: a picture that could not be drawn is told by its error's name (badge-check.log), not dropped here.
    else if (event.type === 'draw-app-badge') void drawAppBadge(event.count, event.muted, event.pixels, event.target).then(url => window.morse.appBadgeDrawn(event.key, url),
      reason => window.morse.appBadgeFailed(event.key, reason instanceof Error ? reason.name : typeof reason)).catch(() => {})
    else if (event.type === 'open-notification-chat' || event.type === 'open-notification-inquiry' || event.type === 'open-notification-channel') {
      // A 1:1 inquiry room opens the way its row in the list opens it; an approved join request opens its channel (B515).
      const target: NotificationTarget = event.type === 'open-notification-chat' ? { kind: 'chat', chatId: event.chatId, ...event.messageId ? { messageId: event.messageId } : {} }
        : event.type === 'open-notification-channel' ? { kind: 'channel', channelId: event.channelId } : { kind: 'inquiry', channelId: event.channelId, inquiryId: event.inquiryId }
      // P2 gaps-63 (main_domain.cpp:557-565): another account's notification switches as the accounts list does — a recording is asked about first; the
      // open waits for that account, from the moment the switch goes.
      const open = (): void => {
        const shown = desktop.value?.activeAccountUid ?? null, next = notificationArrived(shown, event.accountUid, target, Date.now())
        if (!next.pending) { openNotificationTarget(next.open, shown); return }
        pendingNotification = next.pending
        void window.morse.authentication.switchAccount(event.accountUid).catch(reason => { pendingNotification = null; controller.toast(errorText(reason, tr('계정을 전환하지 못했습니다.')), 'error') })
      }
      if (event.accountUid !== (desktop.value?.activeAccountUid ?? null)) void preventOrInvoke(open)
      else open()
    }
  }), [])
  if (!ready) return <div className="boot"><img src="/morse.png" alt="" />{failure ? <p>{failure}</p> : <span className="spinner" style={{ width: 22, height: 22 }} />}</div>
  return <><MainWindow />{installing && <InstallingUpdate />}</>
}

preventFileDropNavigation()
installTapRecorder(lost => { void window.morse.recordLostTap(lost).catch(() => {}) })
desktop.on(event => {
  if (event.type === 'prepare-close') void putAwayForClose().then(ok => window.morse.completeClose(event.requestId, ok)).catch(() => {})
})
desktop.start()
document.documentElement.lang = language()
listenReadingInput(window)
createRoot(document.getElementById('root')!).render(<ErrorBoundary><App /></ErrorBoundary>)
