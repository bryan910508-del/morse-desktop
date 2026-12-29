import { useCallback, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { entryNoteFor, entryNoteKept, type EntryNote } from './entry-note'
import type { SharedMediaFilter } from '../../../shared/search'
import { nextInfoWanted, readInfoWanted, writeInfoWanted } from './info-kept'

// The left column shows chats (with folder tabs), the Morse note list, or the channels.
// Telegram keeps a channel out of the folder strip - «All chats» and the folders a person made are
// the only tabs (ChatListFilterTabContainerNode), and iOS shows channels in their own tab
// (ChannelFeedView), not as a chat list filter.
export type Section = 'chats' | 'notes' | 'channels'
export type Folder = 'all' | 'personal' | 'groups' | 'unread' | `folder:${string}`
// keepOnOutsideClick: Esc still closes it, a click on the shade does not (Ui::BoxContent::setCloseByOutsideClick(false)); a function: asked at the click.
// onBack: what Esc does in a layer that asks something before it goes.
export interface LayerEntry { id: string; render(close: () => void): ReactNode; dismissible: boolean; keepOnOutsideClick?: boolean | (() => boolean); onBack?: () => void; onClose?: () => void }
export interface ToastEntry { id: string; text: string; tone: 'default' | 'error'; action?: { label: string; run(): void } }
export type RightPanel = null | 'info' | 'search' | 'comments' | 'inquiry' | 'person'
// B266: the person the 'person' panel shows, with the name the screen that opened them shows (for when no public profile
// can be read), and the panel it opened over, which its back button returns to. linkId (#1011 §2): the Morse ID in the
// address they were opened by — shown here only, and gone when the same person is opened any other way.
export interface PersonTarget { uid: string; hint: string; back: RightPanel; linkId?: string }
// The 1:1 inquiry the third column holds: one room, or the owner's list of a channel's rooms
// (`thread` null). It is opened from the channel screen and from the chat list, and a chat list row
// opens the room alone — the channel itself is reached from the channels tab and from a profile.
export interface InquiryTarget { channelId: string; thread: string | null; fromList: boolean }

export interface UiState {
  section: Section
  folder: Folder
  archived: boolean
  // #1166: the recently deleted chats stand in the list's place; the list behind is as it was.
  deleted: boolean
  chatId: string | null
  channelId: string | null
  // A post the channel opens at (a post pressed in the channel tab's feed).
  channelPostId: string | null
  // …and the picture of it the card was on (#557), null for the post itself.
  channelPostMedia: number | null
  // The channel tab shows ChannelExplorePane instead of the feed.
  channelExplore: boolean
  noteId: string | null
  right: RightPanel
  person: PersonTarget | null
  inquiry: InquiryTarget | null
  dialogsQuery: string
  mainMenu: boolean
  layers: LayerEntry[]
  toasts: ToastEntry[]
  composerFocus: number
  // P2 gaps-36 2: a notification of the chat on screen, counted — the history goes to its first unread or its end.
  notificationJump: number
  // F-MB-003: a message the chat opens at instead of its first unread (a notice of this account's own message).
  // C2 pair (entry-note.ts): one account's open of one chat; it goes when the window shows anything else.
  entryMessage: EntryNote | null
  searchFocus: number
  dialogsWidth: number
  // #481: the info panel is asked to open on a chat's shared media, on one tab (taken once by the panel).
  sharedMediaAsk: { chatId: string; filter: SharedMediaFilter; n: number } | null
  // P2 gaps-14 #7: the third column's width the person dragged (0 = its widest), kept on this device.
  thirdWidth: number
}

function storedThirdWidth(): number {
  try {
    const value = Number(localStorage.getItem('morse.thirdWidth'))
    return Number.isFinite(value) && value >= 292 && value <= 392 ? value : 0
  } catch { return 0 }
}
function storedWidth(): number {
  try {
    const value = Number(localStorage.getItem('morse.dialogsWidth'))
    return Number.isFinite(value) && value >= 260 && value <= 540 ? value : 0
  } catch { return 0 }
}

// P2 gaps-14 ★4 (mainwidget.cpp:2704 · :3008-3009 · :3044-3047): the info panel kept open comes back with each chat while the window
// has three columns (main-window.tsx tells it); kept on this device (info-kept.ts).
let infoWanted = readInfoWanted()
let threeColumns = false
export function setThreeColumns(value: boolean): void { threeColumns = value }
function keepInfo(value: boolean): void { if (value !== infoWanted) { infoWanted = value; writeInfoWanted(undefined, value) } }
let state: UiState = {
  section: 'chats', folder: 'all', archived: false, deleted: false, chatId: null, channelId: null, channelPostId: null, channelPostMedia: null, channelExplore: false, noteId: null, right: null, person: null, inquiry: null,
  dialogsQuery: '', mainMenu: false, layers: [], toasts: [], composerFocus: 0, notificationJump: 0, entryMessage: null, searchFocus: 0, dialogsWidth: storedWidth(), sharedMediaAsk: null, thirdWidth: storedThirdWidth()
}
const listeners = new Set<() => void>()
// Review 12-03 18:1x ⓐ: whether the app is locked now (main-window.tsx tells it).
let lockedNow = false
// Boxes asked for while locked that must not be lost (afterUnlock) — opened once unlocked, never over the lock screen.
let heldLayers: { render: LayerEntry['render']; options: LayerOptions }[] = []
interface LayerOptions { dismissible?: boolean; keepOnOutsideClick?: boolean | (() => boolean); onBack?: () => void; onClose?: () => void; overLock?: boolean; afterUnlock?: boolean }
// gaps-41 V1 · gaps-62 1-1 (tdesktop preventsClose, history_widget.cpp:7348-7353; preventOrInvoke, main_domain.cpp:557-565): a recording locked or listened to
// holds a move to another room, section, note or account until the person says to throw it away. Closing the window asks nothing, as tdesktop; the app's
// lock keeps the recording (resting-recording.ts).
type LeaveGuard = () => Promise<boolean>
let leaveGuard: LeaveGuard | null = null, asking = false
// The patches of the move being asked about: what comes with it in the same turn waits with it.
let waiting: Partial<UiState>[] | null = null
export function guardLeaving(guard: LeaveGuard): () => void { leaveGuard = guard; return () => { if (leaveGuard === guard) leaveGuard = null } }
export function preventOrInvoke(callback: () => void): Promise<void> {
  const guard = leaveGuard
  if (!guard) { callback(); return Promise.resolve() }
  if (asking) return Promise.resolve()
  asking = true
  return guard().then(yes => { asking = false; if (!yes) return; if (leaveGuard === guard) leaveGuard = null; callback() }, () => { asking = false })
}
const leaves = (patch: Partial<UiState>): boolean =>
  (['section', 'chatId', 'channelId', 'noteId'] as const).some(key => key in patch && patch[key] !== state[key]) || ('inquiry' in patch && patch.inquiry !== state.inquiry) ||
  // An inquiry room beside its channel goes with the column it stands in.
  (state.channelId !== null && state.inquiry !== null && state.right === 'inquiry' && 'right' in patch && patch.right !== 'inquiry')
function set(patch: Partial<UiState>): void {
  if (!('layers' in patch) && !('toasts' in patch)) {
    if (waiting) { waiting.push(patch); return }
    if (leaveGuard && leaves(patch)) {
      if (asking) return
      const move = waiting = [patch]
      queueMicrotask(() => { waiting = null; void preventOrInvoke(() => { for (const one of move) put(one) }) })
      return
    }
  }
  put(patch)
}
function put(patch: Partial<UiState>): void {
  if (state.deleted && !('deleted' in patch) && ('section' in patch || 'folder' in patch || 'archived' in patch)) patch = { ...patch, deleted: false }
  state = { ...state, ...patch }
  const note = entryNoteKept(state.entryMessage, state)
  if (note !== state.entryMessage) state = { ...state, entryMessage: note }
  for (const listener of [...listeners]) listener()
}
export function ui(): UiState { return state }
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export function useUi<T>(select: (state: UiState) => T): T {
  const cache = useRef<{ source: UiState; select: typeof select; value: T } | null>(null)
  const get = useCallback((): T => {
    const cached = cache.current
    if (cached && cached.source === state && cached.select === select) return cached.value
    const value = select(state)
    cache.current = { source: state, select, value: cached && Object.is(cached.value, value) ? cached.value : value }
    return cache.current.value
  }, [select])
  return useSyncExternalStore(subscribe, get)
}

// B493: the room is on screen now — in the main column, or as the third column beside its channel (also under a person
// opened from it).
function inquiryShown(channelId: string, thread: string): boolean {
  const inquiry = state.inquiry
  if (!inquiry || inquiry.channelId !== channelId || inquiry.thread !== thread) return false
  if (state.chatId === null && state.channelId === null) return true
  return state.channelId === channelId && (state.right === 'inquiry' || (state.right === 'person' && state.person?.back === 'inquiry'))
}

// Window::SessionController: navigation is immediate. Editors persist their
// own drafts continuously, so switching chats never waits for a dialog.
let sharedMediaAsks = 0
export const controller = {
  openChat(chatId: string): void {
    // B493 (tdesktop MainWidget::showHistory, mainwidget.cpp:1508-1538, :1578-1631): the chat already shown is not opened
    // again — nothing beside it closes, the composer takes the focus.
    // One lying over the room goes, though: it would hide what the room was opened for (tdesktop hides its layer, mainwidget.cpp:1552).
    if (state.section === 'chats' && state.chatId === chatId && state.inquiry === null) { controller.uncover(); set({ mainMenu: false, composerFocus: state.composerFocus + 1 }); return }
    set({ section: 'chats', chatId, channelId: null, noteId: null, inquiry: null, mainMenu: false, right: threeColumns && (state.right === 'info' || infoWanted) ? 'info' : null, composerFocus: state.composerFocus + 1 })
  },
  // P2 gaps-36 2 (history_widget.cpp:3184-3204 · :3229-3237): a notification's chat — already on screen, its history goes to its
  // first unread below what is seen, else to its end (history-widget.tsx), and its composer takes the focus; otherwise it opens as from the list.
  openChatFromNotification(chatId: string): void {
    if (state.section === 'chats' && state.chatId === chatId && state.inquiry === null) { controller.uncover(); set({ mainMenu: false, notificationJump: state.notificationJump + 1, composerFocus: state.composerFocus + 1 }); return }
    controller.openChat(chatId)
  },
  // #810: a chat with its search open, from the profile of whom it is with. The chat already shown stays as it is; one opened for this leaves the caret
  // to the search field (composerFocus 0: its composer takes none as it loads).
  openChatSearch(chatId: string): void {
    if (state.section !== 'chats' || state.chatId !== chatId || state.inquiry !== null) { controller.openChat(chatId); set({ composerFocus: 0 }) }
    controller.setRight('search')
  },
  // tdesktop Manager::openNotificationMessage: this account's own message opens exactly where it is.
  // The chat opens first, then the note is left for that open (set drops a note whose chat is not the one shown).
  openChatAt(accountUid: string, chatId: string, messageId: string): void { controller.openChat(chatId); set({ entryMessage: { accountUid, chatId, messageId } }) },
  takeEntryMessage(accountUid: string, chatId: string): string | null {
    const entry = state.entryMessage
    if (!entry || !entryNoteFor(entry, accountUid, chatId)) return null
    set({ entryMessage: null }); return entry.messageId
  },
  // `gone`: the room is no longer there, or was just given up — nothing recorded in it can go anywhere, so nothing is asked.
  closeChat(gone = false): void { if (gone) leaveGuard = null; set({ chatId: null, channelId: null, inquiry: null, right: null }) },
  // #481 (tdesktop's «모든 사진 보기», showMediaOverview): the chat's info panel, on its shared media of one kind.
  // Review ⑧: each ask its own number, never one again after the panel took the last (it opens the tab anew).
  openSharedMedia(chatId: string, filter: SharedMediaFilter): void { set({ right: 'info', sharedMediaAsk: { chatId, filter, n: ++sharedMediaAsks } }) },
  takeSharedMediaAsk(n: number): void { if (state.sharedMediaAsk?.n === n) set({ sharedMediaAsk: null }) },
  openChannel(channelId: string, postId: string | null = null, media: number | null = null): void { set({ section: 'channels', channelId, channelPostId: postId, channelPostMedia: postId ? media : null, chatId: null, noteId: null, inquiry: null, mainMenu: false, right: null }) },
  showChannels(): void { set({ section: 'channels', chatId: null, noteId: null, inquiry: null, right: null, mainMenu: false, dialogsQuery: '', channelExplore: false, archived: false }) },
  clearChannelPost(): void { if (state.channelPostId) set({ channelPostId: null, channelPostMedia: null }) },
  setChannelExplore(channelExplore: boolean): void { if (state.channelExplore !== channelExplore) set({ channelExplore }) },
  // A channel opened from a row that is not in the channels tab: ChatListView keeps the list where
  // it is, so the row a person just pressed stays in front of them.
  openChannelPanel(channelId: string): void { set({ section: 'chats', channelId, chatId: null, noteId: null, inquiry: null, mainMenu: false, right: null }) },
  showNotes(): void { set({ section: 'notes', chatId: null, channelId: null, inquiry: null, right: null, mainMenu: false, dialogsQuery: '' }) },
  openNote(noteId: string | null): void { set({ section: 'notes', noteId, chatId: null, channelId: null, inquiry: null, right: null, mainMenu: false }) },
  showChats(folder: Folder = state.folder): void { set({ section: 'chats', folder, channelId: null, noteId: null, inquiry: null, mainMenu: false, archived: false }) },
  // A room opened from the chat list is that conversation alone, and it is where a conversation goes: the
  // main column. The channel screen does not come with it.
  openInquiryRoom(channelId: string, thread: string | null): void {
    // B493: a room already on screen — the main column's, or the third column beside its channel — stays as it is.
    if (thread !== null && inquiryShown(channelId, thread)) { set({ mainMenu: false }); return }
    set({ section: 'chats', inquiry: { channelId, thread, fromList: thread === null }, chatId: null, channelId: null, noteId: null, mainMenu: false, right: null })
  },
  // Its picture and name lead to the channel, as iOS ChannelInquiryChatView.handleProfileTap does for the
  // side that is asking (ChannelInquiryProfileView).
  openChannelInfo(channelId: string): void { set({ section: 'chats', channelId, chatId: null, noteId: null, inquiry: null, mainMenu: false, right: 'info' }) },
  // The channel screen's own inquiries: the third column beside the channel, as its comments are.
  openChannelInquiry(channelId: string, thread: string | null): void {
    set({ inquiry: { channelId, thread, fromList: thread === null }, right: 'inquiry' })
  },
  setInquiryThread(thread: string | null): void { if (state.inquiry) set({ inquiry: { ...state.inquiry, thread } }) },
  // Review 14:4x: a room's own search goes beside it, as a chat's does — so a room in the channel's third column moves to
  // the main column first (the room is the conversation; the search is its third column).
  searchInquiry(channelId: string, thread: string): void {
    if (state.inquiry?.channelId === channelId && state.inquiry.thread === thread && state.channelId === null && state.chatId === null) { set({ right: 'search' }); return }
    set({ section: 'chats', inquiry: { channelId, thread, fromList: false }, chatId: null, channelId: null, noteId: null, mainMenu: false, right: 'search' })
  },
  setRight(right: RightPanel): void { keepInfo(nextInfoWanted(infoWanted, state.right, right, threeColumns)); set({ right }) },
  // With no room for a third column the panel lies over the room or the channel (main-window.tsx third-layer): what is gone to there is seen once it goes.
  uncover(): void { if (!threeColumns && state.right !== null) set({ right: null, person: null }) },
  // B266 — tdesktop showPeerInfo: a person, from wherever they are met (a forward's header, a sender's name, a member,
  // a comment's author…), in the third column beside what is open; back returns to the panel it opened over.
  openPersonInfo(uid: string, hint = '', linkId?: string): void {
    const back = state.right === 'person' ? state.person?.back ?? null : state.right
    set({ right: 'person', person: { uid, hint, back, ...(linkId ? { linkId } : {}) }, mainMenu: false })
  },
  closePerson(back: boolean): void { set({ right: back ? state.person?.back ?? null : null, person: null }) },
  closeInquiry(): void { set({ right: null, inquiry: null }) },
  // B493 (tdesktop Application::closeChatFromWindows, core/application.cpp:1740-1761, and the third column that goes with
  // its chat, mainwidget.cpp:3037-3039): a deleted room closes, and only it — in the main column with the panel beside it,
  // in a channel's third column that column alone, the channel staying. A room opened from the owner's list goes back to
  // that list. Anything else on screen stays.
  closeInquiryRoom(inquiryId: string): void {
    const inquiry = state.inquiry
    if (!inquiry || inquiry.thread !== inquiryId) return
    leaveGuard = null
    const main = state.chatId === null && state.channelId === null
    const roomPanel = main || state.right === 'inquiry' || (state.right === 'person' && state.person?.back === 'inquiry')
    const right: RightPanel = !roomPanel ? state.right : inquiry.fromList && !main ? 'inquiry' : null
    set({ inquiry: inquiry.fromList ? { ...inquiry, thread: null } : null, right, person: right === 'person' ? state.person : null })
  },
  // P2 gaps-14 ★4: through setRight, so the header's info button keeps the choice too.
  toggleRight(panel: Exclude<RightPanel, null>): void { controller.setRight(state.right === panel ? null : panel) },
  setQuery(dialogsQuery: string): void { set({ dialogsQuery }) },
  focusSearch(): void { set({ section: 'chats', mainMenu: false, searchFocus: state.searchFocus + 1 }) },
  setFolder(folder: Folder): void { set({ folder, archived: false, channelExplore: false }) },
  setArchived(archived: boolean): void { set({ archived }) },
  // B594: the main menu's «보관함» opens the archive of «전체», wherever the window was — tdesktop openFolder moves to
  // filter 0 first (window_session_controller.cpp:2097-2098), so «뒤로» comes back to the whole list. A search is
  // cleared, or it would stand in the archive's place.
  openArchive(): void { set({ section: 'chats', folder: 'all', archived: true, channelExplore: false, channelId: null, noteId: null, inquiry: null, mainMenu: false, dialogsQuery: '' }) },
  openDeleted(): void { for (const layer of [...state.layers]) controller.closeLayer(layer.id); set({ section: 'chats', deleted: true, channelId: null, noteId: null, inquiry: null, chatId: null, right: null, mainMenu: false, dialogsQuery: '' }) },
  closeDeleted(): void { set({ deleted: false }) },
  setMainMenu(mainMenu: boolean): void { set({ mainMenu }) },
  focusComposer(): void { set({ composerFocus: state.composerFocus + 1 }) },
  // P2 gaps-14 #7 (mainwidget.cpp:2917-2932): the third column's width, between its narrowest and widest, kept as the list's is.
  setThirdWidth(width: number): void {
    const thirdWidth = Math.round(Math.min(392, Math.max(292, width)))
    set({ thirdWidth })
    try { localStorage.setItem('morse.thirdWidth', String(thirdWidth)) } catch { /* per-viewer convenience only */ }
  },
  setDialogsWidth(width: number): void {
    const dialogsWidth = Math.round(Math.min(540, Math.max(260, width)))
    set({ dialogsWidth })
    try { localStorage.setItem('morse.dialogsWidth', String(dialogsWidth)) } catch { /* per-viewer convenience only */ }
  },
  resetAccount(): void {
    for (const layer of state.layers) layer.onClose?.()
    // A box waiting behind the lock was this account's: it goes with it, told as closed.
    const held = heldLayers; heldLayers = []
    for (const layer of held) layer.options.onClose?.()
    set({ section: 'chats', folder: 'all', archived: false, chatId: null, channelId: null, noteId: null, inquiry: null, right: null, dialogsQuery: '', layers: [], mainMenu: false })
  },
  // Review 12-03 18:1x ⓐ (0.241.55 delta3 P3): while the app is locked no layer opens but the lock screen's own (overLock) —
  // tdesktop's lock hides every layer and shows only its own (core/application.cpp:1350-1359). Locking closes what is open
  // and drops the toasts' buttons: pressed behind the lock, one would open its box over it.
  setLocked(next: boolean): void {
    if (lockedNow === next) return
    lockedNow = next
    if (!next) {
      // Review 12-04 09:1x P2: what waited behind the lock opens now, in the order it was asked for.
      const held = heldLayers; heldLayers = []
      for (const layer of held) controller.showLayer(layer.render, layer.options)
      return
    }
    controller.closeAllLayers()
    set({ toasts: state.toasts.filter(toast => !toast.action) })
  },
  // A layer asked for while locked is refused and told (onClose), so a confirm box answers «no»; '' is no layer. One that
  // must not be lost — an answer the person has to see, as a new recovery code (review 12-04 09:1x P2) — says afterUnlock:
  // it waits behind the lock, not over it, and opens once unlocked.
  showLayer(render: LayerEntry['render'], options: LayerOptions = {}): string {
    if (lockedNow && !options.overLock) {
      if (options.afterUnlock) heldLayers.push({ render, options })
      else options.onClose?.()
      return ''
    }
    const id = crypto.randomUUID()
    set({ layers: [...state.layers, { id, render, dismissible: options.dismissible ?? true, keepOnOutsideClick: options.keepOnOutsideClick, onBack: options.onBack, onClose: options.onClose }], mainMenu: false })
    return id
  },
  closeLayer(id: string): void {
    const layer = state.layers.find(item => item.id === id)
    if (!layer) return
    set({ layers: state.layers.filter(item => item.id !== id) })
    layer.onClose?.()
  },
  closeAllLayers(): void {
    const layers = state.layers
    set({ layers: [] })
    for (const layer of layers) layer.onClose?.()
  },
  closeTopLayer(): boolean {
    const top = state.layers[state.layers.length - 1]
    if (!top) return false
    if (top.onBack) top.onBack()
    else if (top.dismissible) controller.closeLayer(top.id)
    return true
  },
  toast(text: string, tone: ToastEntry['tone'] = 'default', action?: ToastEntry['action']): void {
    if (!text) return
    // Locked, a toast comes without its button (review 12-04 09:1x P3): the lock screen draws toasts, and a button pressed
    // there would act behind the lock — locking drops the buttons already shown (setLocked).
    if (lockedNow) action = undefined
    const id = crypto.randomUUID()
    set({ toasts: [...state.toasts.slice(-2), { id, text, tone, action }] })
    setTimeout(() => set({ toasts: state.toasts.filter(toast => toast.id !== id) }), action ? 5000 : 3500)
  },
  dismissToast(id: string): void { set({ toasts: state.toasts.filter(toast => toast.id !== id) }) }
}
