import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { desktop, dialogById, useDesktop, useDesktopEvent } from '../app/store'
import { usePowerSavingReport, useReducedMotion } from '../app/power-saving'
import { useContentProtection } from '../app/content-protection'
import { controller, setThreeColumns, ui, useUi } from '../app/ui'
import { useShortcut } from '../app/shortcuts'
import { LayerHost, ToastHost } from '../ui/layers'
import { MenuHost, popupMenu } from '../ui/popup-menu'
import { AvatarScope } from '../ui/avatar'
import { Intro, IntroUpdate } from '../auth/intro'
import { DialogsWidget } from '../dialogs/dialogs-widget'
import { shownArchiveLine } from '../dialogs/archive-placement'
import { useNamePrompt } from '../auth/name-prompt'
import { HistoryWidget } from '../history/history-widget'
import { ChatSearchPanel, InquirySearchPanel } from '../history/chat-search'
import { InfoPanel } from '../info/info-panel'
import { PersonPanel } from '../info/person-panel'
import { ChannelSection } from '../channels/channel-section'
import { ChannelsWidget } from '../channels/channels-widget'
import { ChannelSidePanel } from '../channels/channel-info-panel'
import { RecentlyDeletedScreen } from '../dialogs/recently-deleted'
import { ChannelInquiryPanel, InquiryPeerPanel } from '../channels/channel-inquiry-panel'
import { NotesWidget } from '../notes/notes-widget'
import { useNotesSession } from '../notes/notes-state'
import { NoteEditor } from '../notes/note-editor'
import { isNewNote, NewNote } from '../notes/new-note'
import { MainMenu } from './main-menu'
import { LockScreen } from './lock-screen'
import { forgetKeptViews } from '../history/kept-views'
import { forgetKeptPanels } from '../info/kept-panels'
import { forgetDrawnPictures } from '../media/drawn-pictures'
import { forgetKeptChannels } from '../channels/kept-channels'
import { UpdateRequiredScreen } from './update-required'
import { chatGone } from './chat-gone'
import { markArrived } from './chat-marked'
import { clearsUnreadMark } from '../../../shared/manual-unread'
import { UpdateBar } from './update-bar'
import { tr } from '../../../shared/i18n'
import { showShortcutsBox } from '../boxes/shortcuts-box'
import { savedChatId, savedRowShown } from '../app/self-row'
import { showContactsBox } from '../boxes/contacts-box'
import { showSettingsBox } from '../settings/settings-box'
import { panelBack } from './panel-back'
import { useInquiryMuteSync } from '../dialogs/inquiry-row-state'

// window.style: columnMinimalWidthLeft/MaximalWidthLeft/MinimalWidthMain/MinimalWidthThird/MaximalWidthThird.
const leftMin = 260, leftMax = 540, mainMin = 380, thirdMin = 292, thirdMax = 392
// core_settings: kDefaultDialogsWidthRatio.
const defaultRatio = 5 / 14

function useWindowWidth(): number {
  const [width, setWidth] = useState(window.innerWidth)
  useEffect(() => {
    const resize = (): void => setWidth(window.innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  return width
}

export function MainWindow() {
  useReducedMotion()
  usePowerSavingReport()
  useContentProtection()
  useInquiryMuteSync()
  const locked = useDesktop(snapshot => snapshot?.appLock?.locked ?? false)
  const blocked = useDesktop(snapshot => snapshot?.versionGate?.blocked ?? false)
  const accountUid = useDesktop(snapshot => snapshot?.activeAccountUid ?? null)
  const adding = useDesktop(snapshot => snapshot?.addingAccount ?? false)
  // #294 (가)-1: the rooms this window kept to draw again at once (kept-views.ts) are forgotten when it locks and when the
  // account changes, as main forgets its kept pages.
  useEffect(() => { if (locked) { forgetKeptViews(); forgetKeptChannels(); forgetKeptPanels(); forgetDrawnPictures() } }, [locked])
  useEffect(() => () => { forgetKeptViews(); forgetKeptChannels(); forgetKeptPanels(); forgetDrawnPictures() }, [accountUid])
  // 1-07 release review P1: the layers open when the app locks (a media or story viewer, a forward box, the photo box) close
  // before the lock screen is drawn, as tdesktop's lockByPasscode hides every layer and closes the media viewer
  // (core/application.cpp:1350-1359, mainwindow.cpp:182-188). The lock screen's own boxes open after it and stay.
  // Review 12-03 18:1x ⓐ: and none opens while locked but the lock screen's own (ui.ts setLocked · showLayer).
  useLayoutEffect(() => { controller.setLocked(locked) }, [locked])
  // The menu too: it was only out of sight, and stood over the chat again once unlocked. Nor does one account's menu stay over another.
  useLayoutEffect(() => { if (locked) popupMenu.close() }, [locked])
  useEffect(() => () => popupMenu.close(), [accountUid])
  if (blocked) return <><UpdateRequiredScreen /><ToastHost /></>
  if (locked) return <><LockScreen /><LayerHost /><ToastHost /></>
  if (!accountUid || adding) return <><Intro /><IntroUpdate /><LayerHost /><MenuHost /><ToastHost /></>
  return <SessionWindow key={accountUid} accountUid={accountUid} />
}

// A column's edge to drag: `grows` 1 for a column left of it (the list), -1 for one right of it (the third, P2 gaps-14 #7).
function ColumnResizer({ width, grows, label, onWidth }: { width: number; grows: 1 | -1; label: string; onWidth(width: number): void }) {
  const start = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.preventDefault()
    const target = event.currentTarget, origin = event.clientX, base = width
    target.setPointerCapture(event.pointerId)
    const move = (next: PointerEvent): void => onWidth(base + grows * (next.clientX - origin))
    const end = (): void => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', end); target.removeEventListener('pointercancel', end) }
    target.addEventListener('pointermove', move); target.addEventListener('pointerup', end); target.addEventListener('pointercancel', end)
  }
  return <div className="column-resizer" role="separator" aria-orientation="vertical" aria-label={label} onPointerDown={start} />
}

function focusRegion(step: 1 | -1): void {
  const regions = [...document.querySelectorAll<HTMLElement>('[data-region]')].filter(region => region.getClientRects().length && !region.closest('[inert]'))
  if (!regions.length) return
  const index = regions.findIndex(region => region.contains(document.activeElement))
  const next = regions[(index + step + regions.length) % regions.length]!
  const target = next.querySelector<HTMLElement>('[data-region-focus]') ?? next
  target.focus({ preventScroll: true })
}

function SessionWindow({ accountUid }: { accountUid: string }) {
  const width = useWindowWidth()
  const stored = useUi(state => state.dialogsWidth), storedThird = useUi(state => state.thirdWidth)
  const section = useUi(state => state.section)
  const chatId = useUi(state => state.chatId)
  const channelId = useUi(state => state.channelId)
  const noteId = useUi(state => state.noteId)
  const inquiry = useUi(state => state.inquiry)
  const right = useUi(state => state.right)
  const person = useUi(state => state.person)
  const mainMenu = useUi(state => state.mainMenu), deleted = useUi(state => state.deleted)
  const notes = section === 'notes', channels = section === 'channels'
  // The open room became the pair's dialog under another id: show that dialog (a dialog is its peer).
  const movedTo = useDesktop(snapshot => chatId ? snapshot?.pendingDirects.find(item => item.chatId === chatId)?.supersededBy ?? null : null)
  useEffect(() => { if (movedTo) controller.openChat(movedTo) }, [movedTo])
  // B76: the open chat left this account (group deleted, or this account removed) — close it and its panel (chat-gone.ts).
  const chatPresent = useDesktop(snapshot => Boolean(chatId && dialogById(snapshot, chatId)))
  const chatPending = useDesktop(snapshot => Boolean(chatId && snapshot?.pendingDirects.some(item => item.chatId === chatId)))
  const listReady = useDesktop(snapshot => snapshot?.dialogStatus === 'ready' && !snapshot.appLock.locked && snapshot.activeAccountUid === accountUid)
  // backlog #66: an account still named by its ID is asked once for a name, after its chat list is drawn.
  useNamePrompt(accountUid, listReady)
  const seenChat = useRef<{ chatId: string | null; present: boolean }>({ chatId: null, present: false })
  useEffect(() => {
    if (seenChat.current.chatId !== chatId) seenChat.current = { chatId, present: false }
    if (chatGone(seenChat.current.present, { listReady, present: chatPresent, pending: chatPending })) { seenChat.current.present = false; controller.closeChat(true); return }
    if (chatPresent) seenChat.current.present = true
  }, [chatId, chatPresent, chatPending, listReady])
  // The open chat marked unread from another device closes and keeps the mark (chat-marked.ts).
  const chatMarked = useDesktop(snapshot => { const dialog = chatId ? dialogById(snapshot, chatId) : null; return dialog ? clearsUnreadMark(dialog, accountUid) : null })
  const seenMark = useRef<{ chatId: string | null; marked: boolean | null }>({ chatId: null, marked: null })
  useEffect(() => {
    if (seenMark.current.chatId !== chatId) seenMark.current = { chatId, marked: null }
    if (chatMarked === null || !listReady) return
    if (markArrived(seenMark.current.marked, { listReady, marked: chatMarked })) { seenMark.current = { chatId: null, marked: null }; controller.closeChat(); return }
    seenMark.current.marked = chatMarked
  }, [chatId, chatMarked, listReady])
  const oneColumn = width < leftMin + mainMin
  // A room opened from the chat list has no channel screen behind it: it is the conversation, so it takes
  // the main column, as a chat does. Beside an open channel it stays that channel's third column.
  const inquiryMain = inquiry !== null && channelId === null && chatId === null
  const hasMain = chatId !== null || channelId !== null || inquiryMain || (notes && noteId !== null)
  const left = oneColumn ? width : Math.round(Math.max(leftMin, Math.min(leftMax, width - mainMin, stored || width * defaultRatio)))
  const thirdSpace = width - left - mainMin
  // B266: a person opened from anywhere takes the third column over what is open there (tdesktop showPeerInfo).
  const panel = right === 'person' && person ? <PersonPanel key={person.uid} accountUid={accountUid} person={person} />
    : chatId ? right === 'search' ? <ChatSearchPanel key={chatId} accountUid={accountUid} chatId={chatId} /> : <InfoPanel key={chatId} accountUid={accountUid} chatId={chatId} />
    : channelId ? <ChannelSidePanel key={channelId} accountUid={accountUid} channelId={channelId} right={right} />
      // The person on the other side of a room, beside the room itself, as a chat's peer is.
      : inquiryMain && inquiry.thread ? right === 'search' ? <InquirySearchPanel key={inquiry.thread} accountUid={accountUid} inquiryId={inquiry.thread} />
        : <InquiryPeerPanel key={inquiry.thread} accountUid={accountUid} inquiryId={inquiry.thread} /> : null
  const third = !oneColumn && hasMain && right !== null && panel && thirdSpace >= thirdMin ? Math.max(thirdMin, Math.min(thirdMax, thirdSpace, storedThird || thirdMax)) : 0
  // #1195: laid over the room by the window's own width, not opened there: it does not slide in.
  const beside = useRef(false), shownPanel = right !== null && Boolean(panel)
  if (!shownPanel) beside.current = false; else if (third > 0) beside.current = true
  const moved = beside.current && third === 0
  // P2 gaps-14 ★4: the info panel kept open comes back with a chat only while there is room for it beside the chat (ui.ts).
  useEffect(() => { setThreeColumns(!oneColumn && thirdSpace >= thirdMin) }, [oneColumn, thirdSpace])
  const showLeft = !oneColumn || !hasMain, showMain = !oneColumn || hasMain
  // #294 (나): in one column a room hides the list rather than unmounting it, as tdesktop's MainWidget hides its dialogs
  // widget and shows the same one again (mainwidget.cpp:1700-1718) — its rows, photos and scroll stay, so coming back
  // draws it at once. Held, it is out of sight and reach (inert); its shortcuts still answer, as tdesktop's hidden list's
  // do (dialogs_inner_widget.cpp:6234-6242).
  const holdLeft = oneColumn && hasMain
  const dialogs = useDesktop(snapshot => snapshot?.dialogs)
  const lockEnabled = useDesktop(snapshot => snapshot?.appLock?.enabled ?? false)

  // P2 gaps-17 #10: the app menu's «Morse 정보» — Settings › about (index.ts showAbout).
  useDesktopEvent(event => { if (event.type === 'show-about') showSettingsBox(accountUid, 'about') })
  useShortcut(0, command => {
    const state = ui()
    switch (command) {
      case 'back':
        // P2 gaps-66 I2: the panel's own step back first (panel-back.ts), else it closes; gaps-85 Q5 (history_widget.cpp:7128-7133): the search closed
        // gives the field its focus back.
        if (state.right) { if (!panelBack()) { controller.setRight(null); if (state.right === 'search') controller.focusComposer() } return true }
        if (state.dialogsQuery) { controller.setQuery(''); return true }
        // P2 gaps-68 D13 (dialogs_widget.cpp:3013-3045 → mainwidget.cpp:1203-1209): from the chat list the archive closes first, and an
        // open chat stays — it takes the focus. One with no message field to take it (a notice, «차단 해제», a kept recording) closes.
        const inList = Boolean(document.activeElement?.closest('.dialogs'))
        if (state.deleted && (inList || !(state.chatId || state.channelId || state.inquiry))) { controller.closeDeleted(); return true }
        if (inList && state.archived) { controller.setArchived(false); return true }
        if (inList && state.chatId && document.querySelector('textarea[data-composer]:not(:disabled)')) { controller.focusComposer(); return true }
        if (state.chatId || state.channelId) { controller.closeChat(); return true }
        if (state.section === 'notes') { if (state.noteId || state.chatId) controller.showNotes(); else controller.showChats(); return true }
        if (state.section === 'channels') { controller.showChats(); return true }
        // P2 gaps-8 #7 (Dialogs::Widget::escape, dialogs_widget.cpp:3030-3039): with nothing else open, back to the first tab.
        if (state.archived) { controller.setArchived(false); return true }
        if (state.section === 'chats' && state.folder !== 'all') { controller.setFolder('all'); return true }
        return false
      case 'find-dialog': if (oneColumn && (state.chatId || state.channelId)) controller.closeChat(); controller.focusSearch(); return true
      // tdesktop Command::Search (core/shortcuts.cpp:496, ctrl+f): in a chat its own search (history_widget.cpp:2708-2711);
      // with none open the chat list's search field (dialogs_widget.cpp:1874-1895, _search->setFocus()).
      // Review 14:4x: an inquiry room in the main column has its own search too; one beside its channel opens there first.
      case 'find-message': if (state.chatId) controller.setRight('search'); else if (state.inquiry?.thread && (state.channelId === null || state.right === 'inquiry')) controller.searchInquiry(state.inquiry.channelId, state.inquiry.thread); else { if (oneColumn && state.channelId) controller.closeChat(); controller.focusSearch() } return true
      case 'focus-composer': controller.focusComposer(); return true
      // tdesktop Command::Lock (core/application.cpp:2049-2055): with a local passcode; without one the key is not taken.
      case 'lock-app': if (!lockEnabled) return false; void window.morse.appLock.lock().catch(() => {}); return true
      case 'show-chats': controller.showChats('all'); return true
      case 'show-channels': controller.showChannels(); return true
      // P2 gaps-17 ★1 (global_menu_mac.mm:364-376 · dialogs_inner_widget.cpp:6398-6401): ⌘, and «설정», ⌘2 · ⌘J and «연락처», F1 and
      // «키보드 단축키 보기» open what they name — the menu and the keys sent these, but nothing took them.
      case 'show-settings': showSettingsBox(accountUid); return true
      case 'show-contacts': showContactsBox(accountUid); return true
      case 'show-shortcuts': showShortcutsBox(desktop.value?.platform ?? 'unsupported'); return true
      // P2 gaps-4 #7: tdesktop Command::ShowArchive (core/shortcuts.cpp:536), taken only when the archive holds a chat
      // (dialogs_inner_widget.cpp:6294-6305).
      case 'show-archive': if (!(dialogs ?? []).some(dialog => dialog.archived) && !shownArchiveLine(accountUid)) return false; controller.openArchive(); return true
      case 'next-region': focusRegion(1); return true
      case 'previous-region': focusRegion(-1); return true
      case 'previous-dialog': case 'next-dialog': {
        const list = (dialogs ?? []).filter(dialog => dialog.archived === state.archived && (dialog.id !== savedChatId(accountUid) || savedRowShown(dialog)))
        if (!list.length) return true
        const index = list.findIndex(dialog => dialog.id === state.chatId)
        // P2 gaps-68 K4 (dialogs_inner_widget.cpp:6267-6280): no chat open, «previous» is not taken; «next» opens the first.
        if (index < 0 && command === 'previous-dialog') return false
        const next = command === 'next-dialog' ? Math.min(list.length - 1, index + 1) : Math.max(0, index < 0 ? 0 : index - 1)
        controller.openChat(list[next]!.id)
        return true
      }
      // Review 12-05 14:03: tdesktop ChatFirst / ChatLast (core/shortcuts.cpp:516-517) — the list's first and last chat.
      case 'first-dialog': case 'last-dialog': {
        const list = (dialogs ?? []).filter(dialog => dialog.archived === state.archived && (dialog.id !== savedChatId(accountUid) || savedRowShown(dialog)))
        if (!list.length) return true
        controller.openChat(list[command === 'first-dialog' ? 0 : list.length - 1]!.id)
        return true
      }
      default: return false
    }
  })

  useNotesSession(accountUid, notes)

  return <AvatarScope accountUid={accountUid} enabled surface="dialogs"><AvatarScope accountUid={accountUid} enabled surface="contacts">
    <div className={`window${oneColumn ? ' one-column' : ''}`}>
      {(showLeft || holdLeft) && <aside className={`column-left${holdLeft ? ' held' : ''}`} data-region inert={holdLeft} aria-hidden={holdLeft || undefined} style={oneColumn ? undefined : { width: left }}>
        {notes ? <NotesWidget accountUid={accountUid} /> : channels ? <ChannelsWidget accountUid={accountUid} /> : deleted ? <RecentlyDeletedScreen accountUid={accountUid} /> : <DialogsWidget accountUid={accountUid} />}
        <UpdateBar />
      </aside>}
      {showLeft && showMain && <ColumnResizer width={left} grows={1} label={tr('대화 목록 너비 조절')} onWidth={width => controller.setDialogsWidth(width)} />}
      {showMain && <main className="column-main" data-region>
        {chatId ? <HistoryWidget key={chatId} accountUid={accountUid} chatId={chatId} oneColumn={oneColumn} leftmost={!showLeft} />
          : inquiryMain ? <ChannelInquiryPanel key={inquiry.channelId} accountUid={accountUid} channelId={inquiry.channelId} thread={inquiry.thread} fromList={inquiry.fromList} oneColumn={oneColumn} />
          : channelId ? <ChannelSection key={channelId} accountUid={accountUid} channelId={channelId} oneColumn={oneColumn} leftmost={!showLeft} />
            : notes && noteId && isNewNote(noteId) ? <NewNote key={noteId} accountUid={accountUid} pageId={noteId} oneColumn={oneColumn} leftmost={!showLeft} />
            : notes && noteId ? <NoteEditor key={noteId} accountUid={accountUid} noteId={noteId} oneColumn={oneColumn} leftmost={!showLeft} />
              : <div className="empty-main"><span className="service-pill">{notes ? tr('노트를 선택해 주세요') : deleted ? tr('되살린 대화는 채팅 목록에서 열 수 있어요') : tr('대화를 선택해 주세요')}</span></div>}
      </main>}
      {third > 0 && panel && <ColumnResizer width={third} grows={-1} label={tr('정보 칸 너비 조절')} onWidth={width => controller.setThirdWidth(width)} />}
      {/* #1195: one place for the panel, whose look alone changes as the window does — a column of its own, or over the room. In two places it was made anew
          each time the width passed the line between them, with all it had read (tdesktop moves one Info::WrapWidget, window_session_controller.cpp). */}
      {right && panel && showMain && <div className={third > 0 ? 'third-place' : `third-layer${oneColumn ? ' one-column' : ''}`} data-moved={moved || undefined}
        onMouseDown={third > 0 ? undefined : event => { if (event.target === event.currentTarget) controller.setRight(null) }}>
        <aside className={third > 0 ? 'column-third' : 'third-layer-panel'} data-region style={third > 0 ? { width: third } : undefined}>{panel}</aside>
      </div>}
    </div>
    {mainMenu && <MainMenu accountUid={accountUid} />}
    <LayerHost /><MenuHost /><ToastHost />
  </AvatarScope></AvatarScope>
}
