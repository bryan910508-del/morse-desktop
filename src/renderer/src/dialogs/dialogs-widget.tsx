// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { observeLiveOffset } from '../ui/live-offset'
import { listKeyTarget } from '../../../shared/list-keys'
import { Archive, ArchiveRestore, ArrowLeft, ArrowUpDown, Bell, BellOff, CircleAlert, FolderMinus, FolderPlus, Lock, LogOut, Mail, MailOpen, Megaphone, Menu, Pencil, Pin, PinOff, Search, StickyNote, Trash2, Users, X, CheckCheck, ArrowUp, UserX } from 'lucide-react'
import type { ContactSummary } from '../../../shared/contacts'
import { folderContains, folderTakesKind, folderTitle, type ChatFolder } from '../../../shared/chat-folders'
import type { DialogSummary } from '../../../shared/model'
import { foldOwnedDiscussions, ownDiscussions, ownedChannelDiscussion, ownerRowId, type InquiryRow } from '../../../shared/channel-inquiries'
import { useInquirySendState } from '../channels/inquiry-sends'
import { inquiryRowState, setInquiryRowState, useInquiryRowState, useInquiryRowStates } from './inquiry-row-state'
import { useGoneInquiryRows } from './gone-inquiry-rows'
import { leaveDiscussionRoom } from '../channels/discussion-leave'
import type { PendingDirect } from '../../../shared/delivery'
import { searchFold } from '../../../shared/search'
import { desktop, useDesktop, useDesktopEvent } from '../app/store'
import { useShortcut } from '../app/shortcuts'
import { controller, preventOrInvoke, ui, useUi, type Folder } from '../app/ui'
import { SwipeBack, useSwipe } from '../history/use-swipe'
import { afterHistoryClosed } from '../history/history-closing'
import { dialogTime, errorText, positionTime, rowUnreadText } from '../app/format'
import { PeerAvatar } from '../ui/avatar'
import { UserAvatar } from '../ui/user-avatar'
import { Spinner } from '../ui/controls'
import { SendingClock } from '../ui/sending-clock'
import { confirmBox } from '../ui/layers'
import { useRecentlyDeleted } from './recently-deleted'
import { DirectDeleteBox, groupLeaveText, runChatDelete, showGroupLeaveChoice } from './chat-delete-box'
import { trackWrite } from '../app/drafts'
import { readInquiryRow, readShownInquiryRow } from './inquiry-row-read'
import { deleteInquiryRoom } from '../channels/inquiry-delete'
import { clearsHistory, showClearHistoryBox } from './clear-history-box'
import { popupMenu, pointFor, type MenuEntry } from '../ui/popup-menu'
import { OfficialMark } from '../ui/official-mark'
import { SecretLock } from '../ui/secret-lock'
import { dialogFlags, shownUnreadCount, pinRank, pinUnsettled, reconcileDialogs, reconcilePin, reconcileUnread, setPinned, setPinOrder, setUnread, useDialogOverrides, markAllRead, changeChats } from './dialog-overrides'
import { markAllReadPlan } from '../../../shared/mark-all-read'
import { droppedRanks, moved, usePinnedDrag, type PinnedRange } from './pinned-reorder'
import { learnNotesPreview, notesRowState, refreshNotesPreview, setNotesPinned, setNotesPinnedAt, useNotesRowState } from './notes-row-state'
import { notesListPreview } from '../../../shared/space-notes'
import { chatListDraft, emptyRowLine } from '../../../shared/chat-list-preview'
import { rowSendState, type RowSendState } from '../../../shared/row-send-state'
import { loadChatFolders, receiveChatFolders, saveChatFolder, putChatInFolder, toggleChatPinnedInFolder, useChatFolders } from '../app/chat-folders'
import { askBlock, blockedText } from '../boxes/block-box'
import { removeChatFolder, showFolderEditBox, showFoldersBox } from '../boxes/chat-folder-boxes'
import { StoriesRow, useStoryBar } from '../stories/stories-row'
// gaps-3 #6: the archive folded thin.
import { ChevronsDownUp, ChevronsUpDown, Link2, QrCode, UserPlus } from 'lucide-react'
import { showsStartWays } from '../../../shared/start-ways'
import { showInviteBox } from '../boxes/invite-box'
import { showAddContactBox } from '../boxes/contacts-box'
import { showProfileShareBox } from '../boxes/profile-share-box'
import { Check, CircleCheck, Folder as FolderIcon } from 'lucide-react'
import { between, everyChat, isEveryChat, listActions, type ListRow } from '../../../shared/list-selection'
import { ListSelectBar, ListSelectTop, selectBarRoom } from './list-selection'
import { archiveChats, holdsAll, manyDeleteWords, pinChatsInFolder, putChatsInFolder, removeChats } from './list-select-actions'
import { RoundCheck } from '../ui/controls'
import { archiveRowHeight, setArchiveCollapsed, useArchiveCollapsed } from './archive-placement'
import { archiveLine, archiveNames, publishArchiveLine, setArchiveInMainMenu, useArchiveInMainMenu, type ArchiveNames } from './archive-placement'
import { chatFlagMenu } from './chat-flag-menu'
import { tr } from '../../../shared/i18n'
import { ColumnConnection, connectionBarRoom } from './connection-bar'
import { RowStoryPhoto, useRowStories } from './row-story-ring'
import { useListTyping } from '../app/typing'
import { peerSearchWords, peopleWithoutRows, type NoChatPerson, type UnlistedDirect, wordsMatch } from '../../../shared/dialog-search'
import { openContactChat } from '../app/contacts'
import { recentDialogs } from '../../../shared/recent-search'
import { bumpRecentSearch, clearRecentSearch, removeRecentSearch, useRecentSearch } from './recent-search'
import { typesIntoComposer } from '../../../shared/compose-reach'
import { autoDeleteTinyText, belowPinnedTop, otherAccountsUnread, scrollUpShown, sentNow, tabCountMuted } from './list-reach'
import { loadBlockedUsers, useBlockedUids } from '../app/blocked-users'
import { SelfAvatar, SelfName, savedChatId, savedNames, savedRow, savedRowShown, useOwnFace } from '../app/self-row'

const noDialogs: DialogSummary[] = []
const noPending: PendingDirect[] = []
// dialogs.style defaultDialogRow height; the list places every row on it.
const rowHeight = 62
const noContacts: ContactSummary[] = []
// A text field (or an editable area) has the focus: its own keys come first.
const editableFocused = (): boolean => Boolean(document.activeElement?.closest('input, textarea, [contenteditable="true"]'))
const noInquiryRows: InquiryRow[] = []
const noUnlisted: UnlistedDirect[] = []
// The recent list is short (at most 48) and not virtualized: its rows stand one under another.
const recentRowStyle: CSSProperties = { position: 'relative', height: rowHeight }
export const folders: { id: Folder; label: string }[] = [
  // A channel is not a chat list filter: Telegram's strip is «All chats» plus the folders a person
  // made, and a Morse channel has its own section, reachable from the menu, a post card or a
  // discussion room.
  { id: 'all', label: tr('전체') }, { id: 'personal', label: tr('개인') }, { id: 'groups', label: tr('그룹') }, { id: 'unread', label: tr('읽지 않음') }
]

type Row = { kind: 'dialog'; dialog: DialogSummary } | { kind: 'pending'; pending: PendingDirect } | { kind: 'person'; person: NoChatPerson }
  | { kind: 'inquiry'; inquiry: InquiryRow } | { kind: 'archive'; count: number; unread: number; names: ArchiveNames } | { kind: 'notes' }
function rowKey(row: Row): string {
  return row.kind === 'dialog' ? row.dialog.id : row.kind === 'pending' ? `pending:${row.pending.chatId}` : row.kind === 'person' ? `person:${row.person.uid}`
    : row.kind === 'inquiry' ? row.inquiry.id : row.kind
}

function inFolder(accountUid: string, dialog: DialogSummary, folder: Folder): boolean {
  if (folder === 'personal') return dialog.kind === 'direct' || dialog.kind === 'secret'
  if (folder === 'groups') return dialog.kind === 'group'
  if (folder === 'unread') return shownUnreadCount(accountUid, dialog) > 0
  return true
}

// A subscriber's inquiry room, and an owner's folder of them (which opens that channel's list). The room marks a
// message of mine that did not go and one on its way, as iOS MorseInquiryListRowModel does; a folder is not a room.
function InquiryDialogRow({ accountUid, inquiry, ground, style, index, onMenu, chosen, onPick }: { accountUid: string; inquiry: InquiryRow; ground: string; style: CSSProperties; index: number; onMenu(inquiry: InquiryRow, point: { x: number; y: number }): void } & Picked) {
  const sends = useInquirySendState(accountUid, inquiry.kind === 'ownerFolder' ? null : inquiry.inquiryId)
  const local = useInquiryRowState(accountUid, inquiry.id)
  // MorseChatListUIKitCells.configure: a channel of this account's is marked with the «채널» badge beside its
  // name, and a channel somebody else runs with a megaphone. Each row's line is the message itself, with
  // nothing in front of it: an owner's row holds the discussion room as well as the inquiries, so a count of
  // inquiries would not describe what it is showing.
  const owner = inquiry.kind === 'ownerFolder'
  // The room being read is the row that is marked, as a chat's is.
  const active = useUi(state => state.inquiry?.channelId === inquiry.channelId && state.channelId === null) && chosen === undefined
  // The row opens that conversation and nothing else: a channel is reached from the channels tab and
  // from a profile, so the chat list never puts one in front of the person who pressed a room.
  return <button type="button" className={`dialog-row${ground}${active ? ' active' : ''}${chosen ? ' chosen' : ''}`} style={style} data-row={index} aria-current={active ? 'true' : undefined} aria-pressed={chosen}
    onClick={event => { if (!onPick(inquiry.id, event)) controller.openInquiryRoom(inquiry.channelId, inquiry.inquiryId) }}
    onContextMenu={event => { event.preventDefault(); onMenu(inquiry, pointFor(event, event.currentTarget)) }}
    onKeyDown={event => { if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') { event.preventDefault(); onMenu(inquiry, pointFor(null, event.currentTarget)) } }}>
    {chosen !== undefined && <RoundCheck checked={chosen} />}
    <PeerAvatar id={inquiry.channelId} name={inquiry.title} image={inquiry.photo ?? null} surface="dialogs" kind="channel" />
    <span className="dialog-row-body">
      <span className="dialog-row-line">
        {owner ? <span className="dialog-row-channel">{tr('채널')}</span>
          : <Megaphone size={14} className="dialog-row-kind channel" aria-label={tr('채널')} />}
        <span className="dialog-row-name ellipsis">{inquiry.title}</span>
        {local.muted && <BellOff size={13} className="dialog-row-status" aria-label={tr('알림 꺼짐')} />}
        <span className="dialog-row-end">
          <RowStateMark state={sends.sending ? 'sending' : sends.failed ? 'failed' : 'none'} />
          <span className="dialog-row-time">{inquiry.cleared ? '' : dialogTime(inquiry.lastMessageAt)}</span>
        </span>
      </span>
      <span className="dialog-row-line">
        <span className="dialog-row-preview ellipsis">{inquiry.preview || tr('메시지 없음')}</span>
        {inquiry.unread > 0 ? <span className={`dialog-row-badge${local.muted ? ' muted' : ''}`} aria-label={tr('읽지 않은 메시지 {0}개', [inquiry.unread])}>{rowUnreadText(inquiry.unread)}</span>
          : local.unread ? <span className={`dialog-row-badge mark${local.muted ? ' muted' : ''}`} aria-label={tr('읽지 않음 표시')} />
            : local.pinned ? <Pin size={14} className="dialog-row-status" aria-label={tr('고정됨')} /> : null}
      </span>
    </span>
  </button>
}

// B291/B340 (row-send-state.ts): the one place just left of the row's date — TI ChatListItem.swift:4627-4633, as iOS B300
// put its «!» there — for a message of mine on its way (the clock) or one that did not go (the «!»); B340 took the sent
// check and the read circle off the row. B338: the mark and the date are one group at the row's far end
// (.dialog-row-end), so the room left over sits between the name and the mark, as tdesktop paints the send state at the
// end of the name's rectangle once the date's width is taken off (dialogs_layout.cpp:825-863).
function RowStateMark({ state }: { state: RowSendState }) {
  if (state === 'sending') return <SendingClock size={12} className="dialog-row-sending" label={tr('보내는 중')} />
  if (state === 'failed') return <CircleAlert size={14} className="dialog-row-failed" aria-label={tr('보내지 못한 메시지가 있습니다')} />
  return null
}

// #1167: the row the pointer rests on is likely the room opened next.
let resting: ReturnType<typeof setTimeout> | undefined
function restOn(chatId: string): void {
  clearTimeout(resting)
  resting = setTimeout(() => { const uid = desktop.value?.activeAccountUid; if (uid) void window.morse.nearRoom(uid, chatId).catch(() => {}) }, 60)
}
// #1035: the list is drawn at every roll, a row only when something it shows is another: what it is given is compared by what it says, as the
// list makes the flags and the place anew each time. The time is given in words, so that «오늘» turning into «어제» is one of them.
interface DialogRowProps {
  dialog: DialogSummary; active: boolean; ground?: string; style: CSSProperties; index: number; flags: ReturnType<typeof dialogFlags>; time: string; onMenu(dialog: DialogSummary, point: { x: number; y: number }): void
  onChosen?(dialog: DialogSummary): void
  chosen?: boolean | undefined; onPick?: Picked['onPick'] | undefined
}
// #1189: while chats are being chosen a row has its circle (`chosen`; undefined: they are not), and a press goes to the choice first — true, it was taken.
interface Picked { chosen: boolean | undefined; onPick(id: string, event: ReactMouseEvent): boolean }
function sameFields(a: object, b: object): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => (a as Record<string, unknown>)[key] === (b as Record<string, unknown>)[key])
}
export function sameDialogRow(a: DialogRowProps, b: DialogRowProps): boolean {
  return a.dialog === b.dialog && a.active === b.active && a.ground === b.ground && a.index === b.index && a.time === b.time && a.onMenu === b.onMenu && a.onChosen === b.onChosen && a.chosen === b.chosen && a.onPick === b.onPick
    && sameFields(a.flags, b.flags) && sameFields(a.style, b.style)
}
const rowTime = (dialog: DialogSummary): string => dialog.topCleared ? '' : dialogTime(positionTime(dialog.top))
const DialogRow = memo(function DialogRow({ dialog, active, ground = '', style, index, flags, time, onMenu, onChosen, chosen, onPick }: DialogRowProps) {
  const secret = dialog.kind === 'secret', self = dialog.id.startsWith('memo_')
  const typing = useListTyping(dialog.id, dialog.kind === 'group')
  // RowPainter::Paint: an unsent draft stands in for the last message, while the row has nothing unread.
  const draft = chatListDraft(dialog, flags.unread, flags.marked)
  // P2 gaps-8 ★5 (CornerBadgeTTL, dialogs_row.cpp:176-206 · :462-490): the auto-delete period in the photo's corner, after the online dot.
  const ttl = autoDeleteTinyText(dialog.autoDeleteSeconds)
  // Dialogs::Row online badge (iOS MorseListOnlineIndicator) for a 1:1 peer who is online.
  const online = useDesktop(snapshot => {
    const me = snapshot?.activeAccountUid, peer = dialog.kind === 'direct' && me ? dialog.participantUids.find(uid => uid !== me) : undefined
    return Boolean(peer && snapshot?.presence?.[peer]?.s === 'online')
  })
  return <button type="button" className={`dialog-row${ground}${active ? ' active' : ''}${chosen ? ' chosen' : ''}`} style={style} data-row={index} data-chat-id={dialog.id} aria-current={active ? 'true' : undefined} aria-pressed={chosen}
    onPointerEnter={() => { if (!secret && chosen === undefined) restOn(dialog.id) }} onPointerLeave={() => clearTimeout(resting)}
    onClick={event => { if (onPick?.(dialog.id, event)) return; onChosen?.(dialog); controller.openChat(dialog.id) }}
    onContextMenu={event => { event.preventDefault(); onMenu(dialog, pointFor(event, event.currentTarget)) }}
    onKeyDown={event => { if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') { event.preventDefault(); onMenu(dialog, pointFor(null, event.currentTarget)) } }}>
    {chosen !== undefined && <RoundCheck checked={chosen} />}
    <span className="dialog-row-photo"><RowStoryPhoto dialog={dialog}>{self ? <SelfAvatar accountUid={dialog.id.slice('memo_'.length)} size={46} /> : <PeerAvatar id={dialog.id} name={dialog.title} image={secret ? null : dialog.avatar} surface="dialogs" kind={secret ? 'secret' : undefined} priority={active} />}</RowStoryPhoto>{online && <i className="online-dot" aria-label={tr('온라인')} />}{!online && ttl && <i className="dialog-row-ttl" aria-label={tr('자동 삭제')}>{ttl}</i>}</span>
    <span className="dialog-row-body">
      <span className="dialog-row-line">
        {dialog.kind === 'group' && <Users size={14} className="dialog-row-kind" aria-label={tr('그룹', [], 'kind')} />}
        {self ? <SelfName name={dialog.title} className="dialog-row-name" /> : <span className={`dialog-row-name ellipsis${secret ? ' secret' : ''}`}>{dialog.title}</span>}
        {secret && <SecretLock />}
        {dialog.official && <OfficialMark kind={dialog.official} className="dialog-row-official" />}
        {dialog.muted && <BellOff size={13} className="dialog-row-status" aria-label={tr('알림 꺼짐')} />}
        <span className="dialog-row-end">
          <RowStateMark state={rowSendState({ secret, draft: Boolean(draft), sending: dialog.sends?.sending, failed: dialog.sends?.failed })} />
          {/* B474: an emptied row keeps its place without a date (dialogs_layout.cpp:807). */}
          <span className="dialog-row-time">{time}</span>
        </span>
      </span>
      <span className="dialog-row-line">
        {typing ? <span className="dialog-row-preview typing ellipsis">{typing}</span>
          : draft ? <span className="dialog-row-preview draft ellipsis"><b>{tr('작성 중')}: </b>{draft}</span>
            : <span className="dialog-row-preview ellipsis">{secret ? tr('이 기기에서는 열 수 없는 비밀 대화') : dialog.preview ? <>{dialog.topSender && <span className="dialog-row-from">{dialog.topSender}: </span>}{dialog.preview}</> : emptyRowLine(dialog)}</span>}
        {/* iOS latestReactionEmoji: someone's newest reaction to my message, before the unread count. */}
        {!secret && dialog.unseenReaction && <span className="dialog-row-reaction" aria-label={tr('새 반응 {0}', [dialog.unseenReaction.emoji])}>{dialog.unseenReaction.emoji}</span>}
        {flags.unread > 0 ? <span className={`dialog-row-badge${dialog.muted ? ' muted' : ''}`} aria-label={tr('읽지 않은 메시지 {0}개', [flags.unread])}>{rowUnreadText(flags.unread)}</span>
          : flags.marked ? <span className={`dialog-row-badge mark${dialog.muted ? ' muted' : ''}`} aria-label={tr('읽지 않음 표시')} />
            : flags.pinned ? <Pin size={14} className="dialog-row-status" aria-label={tr('고정됨')} /> : null}
      </span>
    </span>
  </button>
}, sameDialogRow)

// Dialogs::Widget: search, folder tabs, then the virtualized chat list.
// 2-04 release review ①: the last ⌘/Ctrl+F (ui searchFocus, a counter) the list answered. The list mounts again whenever it
// comes back (one column after a chat, the channels tab, another account); only a request not yet answered focuses the
// field, whose focus opens the recent list.
let searchFocusTaken = 0
export function DialogsWidget({ accountUid }: { accountUid: string }) {
  const dialogs = useDesktop(snapshot => snapshot?.dialogs ?? noDialogs)
  const status = useDesktop(snapshot => snapshot?.dialogStatus ?? 'loading')
  const message = useDesktop(snapshot => snapshot?.dialogMessage ?? '')
  // A room whose pair already has a dialog is that dialog (PendingDirect.supersededBy): it is not a row.
  const pendingRooms = useDesktop(snapshot => snapshot?.pendingDirects ?? noPending)
  const pending = useMemo(() => pendingRooms.filter(item => !item.supersededBy), [pendingRooms])
  const unlistedDirects = useDesktop(snapshot => snapshot?.unlistedDirects) ?? noUnlisted
  const pinState = useDesktop(snapshot => snapshot?.dialogPin ?? null)
  const unreadState = useDesktop(snapshot => snapshot?.manualUnread ?? null)
  const query = useUi(state => state.dialogsQuery)
  const folder = useUi(state => state.folder)
  const archived = useUi(state => state.archived)
  const selected = useUi(state => state.chatId)
  const searchFocus = useUi(state => state.searchFocus)
  const overridesVersion = useDialogOverrides()
  const customFolders = useChatFolders(accountUid)
  const lockEnabled = useDesktop(snapshot => snapshot?.appLock?.enabled ?? false)
  const contactItems = useDesktop(snapshot => snapshot?.contacts?.items ?? noContacts)
  const contactSet = useMemo(() => new Set(contactItems.map(item => item.uid)), [contactItems])
  // backlog #192: «사용자 차단» on a 1:1 row with someone not on the contacts — only once the contacts are read.
  const contactsReady = useDesktop(snapshot => snapshot?.contacts?.status === 'ready')
  const blocked = useBlockedUids(accountUid) ?? []
  const custom = folder.startsWith('folder:') ? customFolders.find(item => `folder:${item.id}` === folder) ?? null : null
  useEffect(() => { void loadChatFolders(accountUid).catch(() => {}) }, [accountUid])
  const liveFolders = useDesktop(snapshot => snapshot?.activeAccountUid === accountUid ? snapshot.chatFolders : null)
  useEffect(() => { if (liveFolders) receiveChatFolders(accountUid, liveFolders) }, [accountUid, liveFolders])
  useEffect(() => { if (folder.startsWith('folder:') && !custom) controller.setFolder('all') }, [folder, custom])
  const search = useRef<HTMLInputElement>(null), scroll = useRef<HTMLDivElement>(null)
  // #81 ⓐ: tdesktop's Suggestions show while the search field has the focus and nothing is typed (dialogs_widget.cpp
  // updateSuggestions :2112-2115), the chats chosen from earlier searches first (RecentPeersContent :2163-2166). The list
  // stays while the focus moves among its own rows, and goes when the focus leaves the chat list or a chat is chosen.
  const [recentOpen, setRecentOpen] = useState(false)
  const recentStored = useRecentSearch(accountUid)

  // #1189: the ids of the rows chosen, empty while none is; null: the list as it always is. `anchor`: the row pressed last, where Shift begins.
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null), selecting = chosen !== null, anchor = useRef<string | null>(null)
  // The search takes the field's place back from the choice, which ends.
  useEffect(() => { if (searchFocus > searchFocusTaken) { if (selecting) { setChosen(null); return } searchFocusTaken = searchFocus; search.current?.focus(); search.current?.select() } }, [searchFocus, selecting])
  // P2 gaps-4 #7: tdesktop's FolderNext / FolderPrevious (core/shortcuts.cpp:531-532) — the tab after or before, «전체» and the
  // built-in tabs first, then this account's folders; not past either end. In a text field the keys stay the field's
  // (⌘⇧↑/↓ choose to its start or end there).
  useShortcut(5, command => {
    if ((command !== 'next-folder' && command !== 'previous-folder') || editableFocused()) return false
    const tabs: Folder[] = [...folders.map(tab => tab.id), ...customFolders.map(item => `folder:${item.id}` as Folder)]
    const at = Math.max(0, tabs.indexOf(ui().folder))
    const next = tabs[Math.min(tabs.length - 1, Math.max(0, at + (command === 'next-folder' ? 1 : -1)))]
    if (next && next !== ui().folder) { controller.setArchived(false); controller.setFolder(next) }
    return true
  })
  // Review 12-05 14:34 ⓑ: tdesktop ReadChat (dialogs_inner_widget.cpp:6369-6378) — Ctrl/⌘+R, when no chat took it to record,
  // reads the row the pointer is on (`_selected`), only when it is unread; as the row's «읽음으로 표시».
  useShortcut(5, command => {
    if (command !== 'record-voice') return false
    const row = document.querySelector<HTMLElement>('.dialog-row[data-chat-id]:hover')
    const dialog = row ? listed.find(item => item.id === row.dataset.chatId) : undefined
    if (!dialog || dialog.id === savedId || status !== 'ready') return false
    const flags = dialogFlags(accountUid, dialog), unread = flags.unread > 0 || flags.marked, secret = dialog.kind === 'secret'
    if (unread && !secret) void setUnread(accountUid, dialog, false)
    return true
  })
  // P2 gaps-14 #13 (InnerWidget::showPeerMenu, dialogs_inner_widget.cpp:2010-2023): Ctrl/⌘+\ opens the menu of the row chosen — the
  // one the keyboard is on, else the one under the pointer — at that row; none chosen, nothing.
  useShortcut(5, command => {
    if (command !== 'chat-menu') return false
    const row = document.activeElement?.closest<HTMLElement>('.dialog-row[data-chat-id]') ?? document.querySelector<HTMLElement>('.dialog-row[data-chat-id]:hover')
    const dialog = row ? listed.find(item => item.id === row.dataset.chatId) : undefined
    if (!row || !dialog) return false
    openMenu(dialog, pointFor(null, row)); return true
  })
  useEffect(() => { reconcileDialogs(accountUid, dialogs) }, [accountUid, dialogs])
  useEffect(() => { reconcilePin(accountUid, pinState) }, [accountUid, pinState])
  useEffect(() => { reconcileUnread(accountUid, unreadState) }, [accountUid, unreadState])

  // #1150: the messages kept for oneself stand among the chats as a 1:1 with oneself (self-row.tsx); with none, there is no row.
  const savedId = savedChatId(accountUid), ownName = useOwnFace(accountUid).name
  const listed = useMemo(() => dialogs.flatMap(dialog => dialog.id !== savedId ? [dialog] : savedRowShown(dialog) ? [savedRow(dialog, ownName)] : []), [dialogs, savedId, ownName])
  const recent = useMemo(() => recentDialogs(recentStored, listed), [recentStored, listed])
  const recentShown = recentOpen && !query && recent.length > 0
  // tdesktop bumps the peer of a row chosen while a query is typed (dialogs_widget.cpp chosenRow :986-990).
  const chosenFromSearch = useCallback((dialog: DialogSummary) => { bumpRecentSearch(accountUid, dialog.id) }, [accountUid])
  const rowState = useInquiryRowStates(accountUid)
  // The discussion room of this account's own channel has no row in a folder: the channel's row on «전체» and «읽지 않음» carries it, unless that row is
  // put away. A tab neither counts nor reads what it does not list: «그룹 1» and «읽지 않음 1» stood over lists with nothing unread in them.
  const foldered = useMemo(() => listed.filter(dialog => !ownedChannelDiscussion(dialog, accountUid)), [listed, accountUid])
  const withChannels = useMemo(() => listed.filter(dialog => { const channelId = ownedChannelDiscussion(dialog, accountUid); return !channelId || !rowState(ownerRowId(channelId)).archived }), [listed, accountUid, rowState])
  const tabChats = (tab: Folder): DialogSummary[] => tab === 'all' || tab === 'unread' ? withChannels : foldered
  // Decide-86c X6: a v1 secret chat, which Desktop cannot read, is out of the tabs' counts (its row keeps the server's).
  const folderCounts = useMemo(() => {
    const counts = new Map<Folder, number>()
    for (const tab of folders) counts.set(tab.id, tabChats(tab.id).filter(dialog => !dialog.archived && inFolder(accountUid, dialog, tab.id) && dialog.kind !== 'secret' && shownUnreadCount(accountUid, dialog) > 0).length)
    return counts
  }, [withChannels, foldered, overridesVersion])
  const customCounts = useMemo(() => new Map(customFolders.map(item => [item.id, foldered.filter(dialog => {
    const unread = dialog.kind === 'secret' ? 0 : shownUnreadCount(accountUid, dialog)
    return unread > 0 && folderContains(dialog, item, { uid: accountUid, contacts: contactSet }, unread)
  }).length])), [customFolders, foldered, accountUid, contactSet, overridesVersion])
  // P2 gaps-8 #9: how many of those unread chats are muted — a tab whose unread chats are all muted shows its count grey.
  const folderMuted = useMemo(() => {
    const counts = new Map<Folder, number>()
    for (const tab of folders) counts.set(tab.id, tabChats(tab.id).filter(dialog => !dialog.archived && inFolder(accountUid, dialog, tab.id) && dialog.kind !== 'secret' && shownUnreadCount(accountUid, dialog) > 0 && dialog.muted).length)
    return counts
  }, [withChannels, foldered, overridesVersion])
  const customMuted = useMemo(() => new Map(customFolders.map(item => [item.id, foldered.filter(dialog => {
    const unread = dialog.kind === 'secret' ? 0 : shownUnreadCount(accountUid, dialog)
    return unread > 0 && dialog.muted && folderContains(dialog, item, { uid: accountUid, contacts: contactSet }, unread)
  }).length])), [customFolders, foldered, accountUid, contactSet, overridesVersion])
  // #14: another account's unread on the ☰ button.
  const othersUnread = otherAccountsUnread(useDesktop(snapshot => snapshot?.accountStates) ?? [])
  // #10: the chosen tab brought into view (scrollToIndex) — by a key, the archive or a tab far along the bar.
  const foldersBar = useRef<HTMLDivElement>(null)
  useEffect(() => { foldersBar.current?.querySelector<HTMLElement>('.dialogs-folder[aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' }) }, [folder])

  const inquiryRows = useDesktop(snapshot => snapshot?.inquiryRows) ?? noInquiryRows
  useGoneInquiryRows(accountUid, inquiryRows)
  // iOS shouldHideChannelDiscussionOnMainList: my own channel's discussion room is not a row of its own — the channel's row stands for it, and carries
  // what it has to say: in the list, and in the archive once the row is put away.
  const channelRows = useMemo(() => foldOwnedDiscussions(inquiryRows, ownDiscussions(listed, accountUid, dialog => shownUnreadCount(accountUid, dialog))), [inquiryRows, listed, accountUid, overridesVersion])
  const putAway = (dialog: DialogSummary): boolean => { const channelId = ownedChannelDiscussion(dialog, accountUid); return Boolean(channelId) && rowState(ownerRowId(channelId)).archived }
  // B503 (iOS MorseNotesListPreview): the notes row's line and time are the first note, read when the list shows, when
  // the notes screen closes, and from the notes list itself while it is open; kept on this device.
  const notes = useNotesRowState(accountUid)
  const notesPage = useDesktop(snapshot => snapshot?.activeAccountUid === accountUid && snapshot.spaceNotes?.status === 'ready' ? snapshot.spaceNotes.rows : null)
  useEffect(() => { if (notesPage) learnNotesPreview(accountUid, notesListPreview(notesPage)) }, [accountUid, notesPage])
  const section = useUi(state => state.section)
  // #1149: once the chats are here — the notes' first page is opened ahead by it, and the chats come first.
  const chatsShown = status === 'ready'
  useEffect(() => { if (section !== 'notes' && chatsShown) refreshNotesPreview(accountUid) }, [accountUid, section, chatsShown])
  // B482: the chat list's story row, the archive's row of hidden stories and the archive line read one answer.
  const storyBar = useStoryBar(accountUid)
  // gaps-3 #9: the rows' story rings from this same answer (row-story-ring.tsx).
  useRowStories(accountUid, storyBar)
  const hiddenStories = storyBar.hidden.length
  // B594: the archive's line, for the row here and for the main menu's item once it is moved there.
  const archive = useMemo(() => archiveLine(listed, channelRows, rowState, hiddenStories, dialog => shownUnreadCount(accountUid, dialog)), [listed, channelRows, rowState, hiddenStories, accountUid, overridesVersion])
  const inMainMenu = useArchiveInMainMenu(accountUid)
  // P2 gaps 3 #1: the chats the row names (tdesktop ComposeFolderListEntryText).
  const archiveList = useMemo(() => archiveNames(listed, channelRows, rowState, accountUid), [listed, channelRows, rowState, accountUid])
  const archiveKey = useMemo(() => JSON.stringify(archiveList), [archiveList])
  // gaps-3 #6: the archive row folded thin (archive-placement.ts archiveCollapsed).
  const collapsed = useArchiveCollapsed(accountUid)
  useEffect(() => { publishArchiveLine(accountUid, archive) }, [accountUid, archive?.count, archive?.unread, archive === null]) // eslint-disable-line react-hooks/exhaustive-deps
  const { rows, pinnedRange } = useMemo<{ rows: Row[]; pinnedRange: PinnedRange | null }>(() => {
    const needle = searchFold(query)
    // P2 gaps-66 S3: each word on its own, in any order (dialog-search.ts wordsMatch).
    const matches = (title: string): boolean => wordsMatch(title, query)
    // ⑥: a 1:1 row is found by its person's own name and Morse ID too (peerSearchWords).
    const contactsByUid = new Map(contactItems.map(item => [item.uid, item]))
    const directContact = (dialog: DialogSummary) => dialog.kind === 'direct' && needle ? contactsByUid.get(dialog.participantUids.find(uid => uid !== accountUid) ?? '') : undefined
    const result: Row[] = []
    if (!archived && !needle && folder === 'all') {
      // B482: hidden stories alone keep the archive line, as Telegram's archive shows its stories row (TA :12336-12345).
      // B594: moved to the main menu, it is no row at all — a new archived message changes only the menu's number
      // (tdesktop dialogs_inner_widget.cpp:666-678 skips the archive with no unread condition).
      if (archive && !inMainMenu) result.push({ kind: 'archive', count: archive.count, unread: archive.unread, names: archiveList })
      for (const item of pending) result.push({ kind: 'pending', pending: item })
    // P2 gaps-68 S5 (dialogs_inner_widget.cpp:4372-4379): the archive's search finds the new chats and the people with no row too.
    } else if (needle) for (const item of pending) if (matches(item.displayName)) result.push({ kind: 'pending', pending: item })
    const context = { uid: accountUid, contacts: contactSet }, inCustom = custom && !archived && !needle ? custom : null
    // Decide-67 E3 (dialogs_inner_widget.cpp:4372-4379): a search's archived chats come after the others, as their own list's.
    const pinnedChats: Row[] = [], timedChats: Row[] = [], archivedFound: Row[] = [], listedPeers = new Set<string>()
    for (const dialog of listed) {
      // The channel's row stands for it (channelRows). In the archive the room itself put away is a row, and a search there finds one whose channel is not in it.
      if (ownedChannelDiscussion(dialog, accountUid) && !(archived && (dialog.archived || (needle && !putAway(dialog))))) continue
      if (!(dialog.id === savedId ? savedNames(dialog.title) : peerSearchWords(dialog.title, directContact(dialog), query)).some(matches)) continue
      if (inCustom) { if (!folderContains(dialog, inCustom, context, shownUnreadCount(accountUid, dialog))) continue }
      else if (!needle && (dialog.archived !== archived || !inFolder(accountUid, dialog, folder))) continue
      ;(!inCustom && dialogFlags(accountUid, dialog).pinned ? pinnedChats : needle && dialog.archived ? archivedFound : timedChats).push({ kind: 'dialog', dialog })
    }
    // B503: the notes row (MorseDialogRow.memo) stands with the pinned rows while pinned — its default — and among the
    // chats by its newest note once unpinned (MorseChatListDialogProvider makeMemoItem / sortDialogItems :516-528). It is
    // shown where iOS shows it: the whole list, not a folder, the archive or a search.
    const notesRows: Row[] = []
    if (!archived && !needle && folder === 'all') (notes.pinned ? pinnedChats : notesRows).push({ kind: 'notes' })
    // ChatListView keeps inquiry rooms beside the chats and orders them together by latest message. They
    // belong to no folder, and what this device made of them — pinned, muted, marked unread, put away —
    // is kept here (inquiry-row-state), as iOS keeps it in UserDefaults.
    const inquiries: Row[] = !inCustom ? channelRows.flatMap(row => {
      const local = rowState(row.id)
      if (!matches(row.title) || local.archived !== archived) return []
      if (!needle && folder !== 'all' && !(folder === 'unread' && (row.unread > 0 || local.unread))) return []
      if (local.pinned && !needle) { pinnedChats.push({ kind: 'inquiry' as const, inquiry: row }); return [] }
      return [{ kind: 'inquiry' as const, inquiry: row }]
    }) : []
    const at = (row: Row): number => row.kind === 'inquiry' ? row.inquiry.lastMessageAt ?? -Infinity
      : row.kind === 'dialog' ? positionTime(row.dialog.top) ?? -Infinity : row.kind === 'notes' ? notes.at ?? -Infinity : -Infinity
    // B502: pinned chats and pinned inquiry rows stand in one order, highest rank first — a chat's pin rank and a row's
    // pinnedAt are the same clock (iOS sorts both by pinnedAt; ChatListView+Table.swift:686-699).
    const pinRankOf = (row: Row): number => row.kind === 'dialog' ? pinRank(accountUid, row.dialog) : row.kind === 'inquiry' ? rowState(row.inquiry.id).pinnedAt
      : row.kind === 'notes' ? notes.pinnedAt : 0
    pinnedChats.sort((a, b) => { const x = pinRankOf(a), y = pinRankOf(b); return x === y ? 0 : x > y ? -1 : 1 })
    let pinnedRange: PinnedRange | null = needle ? null : { start: result.length, end: result.length + pinnedChats.length }
    const besideChats = [...inquiries, ...notesRows]
    result.push(...pinnedChats, ...(besideChats.length ? [...timedChats, ...besideChats].sort((a, b) => at(b) - at(a)) : timedChats), ...archivedFound)
    // B49: searching also finds the people with no row — a 1:1 that left the list (contact or not) and a contact with
    // no 1:1 — after the chats, as Telegram's search shows its contactsNoChatsList (shared/dialog-search.ts).
    if (needle && !inCustom) {
      for (const dialog of listed) if (dialog.kind === 'direct') for (const uid of dialog.participantUids) if (uid !== accountUid) listedPeers.add(uid)
      const people = peopleWithoutRows({ matches, query, listedPeers, pendingPeers: new Set(pending.map(item => item.peerUid)), unlisted: unlistedDirects,
        contacts: contactItems.map(item => ({ uid: item.uid, name: item.displayName, originalName: item.originalName, userId: item.userId, idShown: item.idShown, official: item.official })), self: accountUid })
      for (const person of people) result.push({ kind: 'person', person })
    }
    // Chats pinned inside the folder come first, in their pinned order.
    if (inCustom?.pinnedChatIds.length) {
      const rank = new Map(inCustom.pinnedChatIds.map((id, index) => [id, index]))
      const key = (row: Row): number => row.kind === 'dialog' ? rank.get(row.dialog.id) ?? Infinity : Infinity
      result.sort((a, b) => { const x = key(a), y = key(b); return x === y ? 0 : x < y ? -1 : 1 })
      pinnedRange = { start: 0, end: result.filter(row => key(row) !== Infinity).length }
    }
    return { rows: result, pinnedRange }
  }, [listed, pending, channelRows, rowState, query, folder, archived, overridesVersion, custom, contactSet, accountUid, unlistedDirects, contactItems, archive?.count, archive?.unread, archiveKey, inMainMenu, notes])
  // P2 gaps-54 A1 (window_session_controller.cpp:1652-1662): the archive left empty closes back to the list — empty of hidden stories too
  // (its `!folder->storiesCount()`, #662), and what is open beside it stays.
  useEffect(() => { if (archived && status === 'ready' && !query.trim() && !rows.length && !hiddenStories) controller.setArchived(false) }, [archived, status, query, rows.length, hiddenStories])

  // B49: a person found without a row opens as their 1:1 — the room that left the list, else a new chat with the contact.
  async function openPerson(person: NoChatPerson): Promise<void> {
    if (!person.chatId) { await openContactChat(accountUid, person.uid); return }
    try {
      const chatId = await window.morse.openUnlistedDirect(accountUid, person.chatId)
      // P2 gaps-68 S3 (dialogs_widget.cpp:986-990): a chat chosen from a search goes to the recent list.
      if (query) bumpRecentSearch(accountUid, chatId)
      controller.openChat(chatId)
    }
    catch (reason) { controller.toast(errorText(reason, tr('대화를 열지 못했습니다.')), 'error') }
  }
  // B502: the pinned rows are dragged into a new order (pinned-reorder.ts); the order is saved once, when let go — in a
  // folder of mine as its pinned list, elsewhere as the pins' ranks (chats) and pinnedAt (inquiry rows), top first.
  const pinned = pinnedRange && pinnedRange.end - pinnedRange.start >= 2 ? rows.slice(pinnedRange.start, pinnedRange.end) : []
  // A folder's pinned list is the folder's own; elsewhere each chat's pin is written, which a secret chat or a pin not yet
  // settled cannot take.
  const inFolderPins = Boolean(custom && !archived)
  const draggable = !query && !selecting && status === 'ready' && pinned.every(row => row.kind !== 'dialog' || inFolderPins || (row.dialog.kind !== 'secret' && !pinUnsettled(accountUid, row.dialog)))
  function dropPinned(from: number, to: number): void {
    if (!pinnedRange) return
    const next = moved(rows.slice(pinnedRange.start, pinnedRange.end), from - pinnedRange.start, to - pinnedRange.start)
    if (custom && inFolderPins) {
      const ids = next.flatMap(row => row.kind === 'dialog' ? [row.dialog.id] : [])
      void saveChatFolder(accountUid, { ...custom, pinnedChatIds: [...ids, ...custom.pinnedChatIds.filter(id => !ids.includes(id))] }, false)
      return
    }
    const ranks = droppedRanks(next.map(row => row.kind === 'dialog' ? pinRank(accountUid, row.dialog) : row.kind === 'inquiry' ? rowState(row.inquiry.id).pinnedAt
      : row.kind === 'notes' ? notes.pinnedAt : 0))
    const chats: { dialog: DialogSummary; rank: number }[] = []
    next.forEach((row, index) => {
      if (row.kind === 'dialog') chats.push({ dialog: row.dialog, rank: ranks[index]! })
      else if (row.kind === 'inquiry') setInquiryRowState(accountUid, row.inquiry.id, { pinnedAt: ranks[index]! })
      // The notes row's place is this device's, never the account's pin ranks.
      else if (row.kind === 'notes') setNotesPinnedAt(accountUid, ranks[index]!)
    })
    void setPinOrder(accountUid, chats)
  }
  const { drag, onPointerDown, rowStyle } = usePinnedDrag({ scroll, range: pinnedRange, size: rowHeight, enabled: draggable, onDrop: dropPinned })
  const endRoom = connectionBarRoom + (selecting ? selectBarRoom : 0)
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroll.current, observeElementOffset: observeLiveOffset, estimateSize: index => rows[index]?.kind === 'archive' ? archiveRowHeight(collapsed, rowHeight) : rowHeight, overscan: 10, paddingEnd: endRoom, scrollPaddingEnd: endRoom, getItemKey: index => rowKey(rows[index]!) })
  // The archive row's height changed: every row below it moves (the virtualizer keeps measured sizes until told).
  useEffect(() => { virtual.measure() }, [collapsed])

  // #1189 (contracts/1189): choosing several rows. Another folder, the archive, a search, another account or the lock ends it.
  const openFolder = custom && !archived ? custom : null
  const locked = useDesktop(snapshot => snapshot?.appLock?.locked ?? false)
  useEffect(() => { anchor.current = null; setChosen(null) }, [accountUid, folder, archived, Boolean(query), locked]) // eslint-disable-line react-hooks/exhaustive-deps
  const choices = useMemo<ListRow[]>(() => !selecting ? [] : rows.flatMap((row): ListRow[] => {
    if (row.kind === 'notes') return [{ id: 'notes', kind: 'notes', pinned: notes.pinned, unread: false, archived: false }]
    if (row.kind === 'inquiry') { const local = rowState(row.inquiry.id); return [{ id: row.inquiry.id, kind: 'channel', pinned: local.pinned, unread: row.inquiry.unread > 0 || local.unread, archived: local.archived }] }
    if (row.kind !== 'dialog') return []
    const { dialog } = row
    return [{ id: dialog.id, kind: 'chat', pinned: openFolder ? openFolder.pinnedChatIds.includes(dialog.id) : dialogFlags(accountUid, dialog).pinned, unread: shownUnreadCount(accountUid, dialog) > 0, archived: dialog.archived,
      ...(dialog.id === savedId ? { alone: true } : {}), ...(dialog.kind === 'secret' ? { secret: true } : {}), ...(dialog.service ? { service: true } : {}),
      ...(dialog.discussion && dialog.channelId ? { leaves: 'discussion' as const } : dialog.kind === 'group' ? { leaves: 'group' as const } : {}) }]
  }), [selecting, rows, rowState, notes, openFolder, accountUid, savedId, overridesVersion])
  // A chat gone from the list is no longer chosen; the last one gone — deleted here or elsewhere — ends the choice. The last one let go by hand does not.
  useEffect(() => {
    if (!chosen?.size || status !== 'ready') return
    const here = new Set(choices.map(row => row.id)), left = [...chosen].filter(id => here.has(id))
    if (left.length < chosen.size) setChosen(left.length ? new Set(left) : null)
  }, [chosen, choices, status])
  const actions = chosen && listActions(choices, chosen, Boolean(openFolder))
  // Not in a search, whose rows cannot be chosen.
  const chooseEntry = (id: string): MenuEntry => query ? null : { label: tr('선택'), icon: <CircleCheck size={18} />, onSelect: () => { anchor.current = id; setChosen(new Set([id])) } }
  // While choosing, a press chooses or lets go, with Shift all up to it; ⌘ (Ctrl on Windows) and a press begins it.
  function pick(id: string, event: ReactMouseEvent): boolean {
    if (!chosen && (query || recentShown || !(desktop.value?.platform === 'macOS' ? event.metaKey : event.ctrlKey))) return false
    const next = new Set(chosen)
    if (chosen && event.shiftKey && anchor.current && anchor.current !== id) for (const each of between(choices, anchor.current, id)) next.add(each)
    else if (next.delete(id)) anchor.current = null
    else { next.add(id); anchor.current = id }
    setChosen(next); return true
  }
  const pickNow = useRef(pick); pickNow.current = pick
  const pickRow = useCallback((id: string, event: ReactMouseEvent): boolean => pickNow.current(id, event), [])
  // Esc, the phones' «취소»: after what lies over the list, before what the window closes with it. Not for a list out of sight (one column, a chat over it).
  useShortcut(5, command => { if (command !== 'back' || !selecting || column.current?.closest('[inert]')) return false; setChosen(null); return true })
  // What was asked shows at once and the choice ends; the rows it could not change are chosen again, said once, if the list is still the one it was.
  const chosenNow = useRef(chosen); chosenNow.current = chosen
  const place = `${accountUid}\n${folder}\n${archived}\n${Boolean(query)}\n${locked}`, placeNow = useRef(place); placeNow.current = place
  async function change(work: () => Promise<string[]>, said = false): Promise<void> {
    setChosen(null)
    const failed = await work()
    if (!failed.length) return
    if (!said) controller.toast(tr('하지 못한 대화 {0}개는 골라 두었어요. 다시 시도해 주세요.', [failed.length]), 'error')
    if (placeNow.current === place && !chosenNow.current) { anchor.current = null; setChosen(new Set(failed)) }
  }
  const chatsOf = (ids: readonly string[]): DialogSummary[] => ids.flatMap(id => listed.find(dialog => dialog.id === id) ?? [])
  const channelsOf = (ids: readonly string[]): InquiryRow[] => ids.flatMap(id => channelRows.find(row => row.id === id) ?? [])
  function readChosen({ to, ids }: { to: 'read' | 'unread'; ids: string[] }): void {
    const chats = chatsOf(ids), channels = channelsOf(ids), unread = to === 'unread'
    const run = (): void => { void change(async () => {
      for (const row of channels) setInquiryRowState(accountUid, row.id, { unread })
      const failed = await changeChats(accountUid, 'unread', unread, chats)
      if (!unread) for (const row of channels) if (row.unread > 0) await readShownInquiryRow(accountUid, row, inquiryRows, listed)
      return failed
    }) }
    // The chat that is open is closed first, or it would be read again at once (as its row's own «읽지 않음으로 표시»).
    const open = unread ? chats.find(dialog => dialog.id === selected) : undefined
    if (open) void preventOrInvoke(() => { const closed = afterHistoryClosed(accountUid, open.id); controller.closeChat(); void closed.then(run) })
    else run()
  }
  function pinChosen({ pins, ids }: { pins: boolean; ids: string[] }): void {
    if (openFolder) { void change(() => pinChatsInFolder(accountUid, openFolder, ids, pins), true); return }
    void change(() => changeChats(accountUid, 'pinned', pins, ids.map(id => id === 'notes' ? () => setNotesPinned(accountUid, pins)
      : listed.find(dialog => dialog.id === id) ?? (() => setInquiryRowState(accountUid, id, { pinned: pins })))))
  }
  const folderContext = { uid: accountUid, contacts: contactsReady ? contactSet : null }
  function folderChosen(to: ChatFolder, ids: string[], put: boolean): void { void change(() => putChatsInFolder(accountUid, to, chatsOf(ids), put, folderContext), true) }
  function openFolderMenu(ids: string[], at: Element): void {
    const chats = chatsOf(ids), box = at.getBoundingClientRect()
    popupMenu.open({ x: box.left, y: box.top - 8 }, customFolders.map(item => {
      const all = holdsAll(item, chats)
      return { label: folderTitle(item), icon: all ? <Check size={18} /> : <FolderIcon size={18} />, onSelect: () => { if (!all) folderChosen(item, ids, true) } }
    }), { header: <span className="list-select-folders">{tr('고른 대화 {0}개를 넣을 폴더', [chats.length])}</span> })
  }
  function archiveChosen({ archives, ids }: { archives: boolean; ids: string[] }): void {
    void change(async () => {
      for (const row of channelsOf(ids)) setInquiryRowState(accountUid, row.id, { archived: archives })
      return archiveChats(accountUid, chatsOf(ids), archives)
    })
  }
  // One chosen is deleted as from its own row, with all its choices; the choice ends when the row goes.
  async function removeChosen(ids: string[]): Promise<void> {
    const chats = chatsOf(ids)
    if (chats.length === 1) { await deleteChat(chats[0]!); return }
    const { text, confirm } = manyDeleteWords(choices.filter(row => ids.includes(row.id)))
    if (chats.length && await confirmBox({ title: tr('대화 삭제'), text, confirm, danger: true })) await change(() => removeChats(accountUid, chats))
  }

  // iOS gives an inquiry row the same swipe actions a chat row has, all kept on the device that set them
  // (ChatListView+Table.inquirySwipeContext → ChatListLocalStateStore); a desktop keeps them behind the
  // right button. Deleting is the one that is not local: the room is a single document both sides read.
  function openInquiryMenu(inquiry: InquiryRow, point: { x: number; y: number }): void {
    const local = inquiryRowState(accountUid, inquiry.id)
    const unread = inquiry.unread > 0 || local.unread
    const set = (patch: Partial<typeof local>): void => setInquiryRowState(accountUid, inquiry.id, patch)
    if (selecting) return
    popupMenu.open(point, [
      chooseEntry(inquiry.id),
      // B521: with unread messages, «읽음으로 표시» reads them to the newest (TA markAsRead), not only this device's mark.
      { label: unread ? tr('읽음으로 표시') : tr('읽지 않음으로 표시'), icon: unread ? <MailOpen size={18} /> : <Mail size={18} />,
        onSelect: () => { set({ unread: !unread }); if (unread && inquiry.unread > 0) void readShownInquiryRow(accountUid, inquiry, inquiryRows, listed) } },
      { label: local.pinned ? tr('고정 해제') : tr('고정'), icon: local.pinned ? <PinOff size={18} /> : <Pin size={18} />, onSelect: () => set({ pinned: !local.pinned }) },
      { label: local.muted ? tr('알림 켜기') : tr('알림 끄기'), icon: local.muted ? <Bell size={18} /> : <BellOff size={18} />, onSelect: () => set({ muted: !local.muted }) },
      { label: local.archived ? tr('보관 해제') : tr('보관'), icon: local.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />, onSelect: () => set({ archived: !local.archived }) },
      // A folder stands for every room of that channel and for its discussion room; only a room is a room.
      inquiry.inquiryId ? 'separator' : null,
      inquiry.inquiryId ? { label: tr('문의 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void removeInquiry(inquiry) } } : null
    ])
  }
  async function removeInquiry(inquiry: InquiryRow): Promise<void> {
    if (!inquiry.inquiryId) return
    await deleteInquiryRoom(accountUid, inquiry.inquiryId, inquiry.title)
  }

  // B594: the archive row's menu has tdesktop's «Move to main menu» (window_peer_menu.cpp:2059-2076) — the one item of it
  // this build takes; the toast tells the way back, as tdesktop's does (lng_context_archive_to_menu_info).
  function openArchiveMenu(point: { x: number; y: number }): void {
    popupMenu.open(point, [
      // gaps-3 #6: tdesktop's «Collapse» / «Expand» first (window_peer_menu.cpp:2046-2058).
      { label: collapsed ? tr('보관함 펴기') : tr('보관함 접기'), icon: collapsed ? <ChevronsUpDown size={18} /> : <ChevronsDownUp size={18} />, onSelect: () => {
        if (!setArchiveCollapsed(accountUid, !collapsed)) controller.toast(tr('설정을 저장하지 못했습니다.'), 'error')
      } },
      { label: tr('메인 메뉴로 옮기기'), icon: <Menu size={18} />, onSelect: () => {
        if (!setArchiveInMainMenu(accountUid, true)) { controller.toast(tr('설정을 저장하지 못했습니다.'), 'error'); return }
        controller.toast(tr('보관함을 메인 메뉴로 옮겼습니다. 메뉴의 보관함을 오른쪽 클릭하면 채팅 목록으로 되돌릴 수 있습니다.'))
      } },
      // gaps-3 #8: tdesktop's archive menu adds the list's mark-as-read after it (window_peer_menu.cpp:2079).
      markAllReadEntry('archive', listed.filter(dialog => dialog.archived || putAway(dialog)), inquiryRows.filter(row => rowState(row.id).archived))
    ])
  }
  // gaps-3 #8 (MarkAsReadMenu::AddChatListAction, menu_mark_as_read.cpp:199-232): the list's chats and inquiry rows with a
  // count or a mark, none means no item; past 1,000 messages it asks (shared/mark-all-read.ts). An inquiry row's mark is
  // this device's and its count the server's, read as the row's own «읽음으로 표시» reads it.
  function markAllReadEntry(kind: 'archive' | 'folder' | 'all', dialogs: DialogSummary[], inquiries: InquiryRow[]): MenuEntry {
    const chats = dialogs.filter(dialog => dialog.id !== savedId)
    const plan = markAllReadPlan([
      ...chats.map(dialog => { const flags = dialogFlags(accountUid, dialog); return { id: dialog.id, unread: flags.unread, marked: flags.marked, secret: dialog.kind === 'secret' } }),
      ...inquiries.map(row => ({ id: `inquiry:${row.id}`, unread: row.unread, marked: rowState(row.id).unread }))
    ])
    if (!plan.ids.length || status !== 'ready') return null
    const chosen = new Set(plan.ids)
    const run = async (): Promise<void> => {
      if (plan.confirm && !await confirmBox({ title: tr('모두 읽음으로 표시'), confirm: tr('읽음으로 표시'),
        text: kind === 'archive' ? tr('보관함의 모든 대화를 읽음으로 표시할까요?') : kind === 'all' ? tr('모든 대화를 읽음으로 표시할까요?') : tr('이 폴더의 모든 대화를 읽음으로 표시할까요?') })) return
      for (const row of inquiries) if (chosen.has(`inquiry:${row.id}`)) {
        setInquiryRowState(accountUid, row.id, { unread: false })
        if (row.unread > 0) await readInquiryRow(accountUid, row.id)
      }
      await markAllRead(accountUid, chats.filter(dialog => chosen.has(dialog.id)))
    }
    return { label: tr('모두 읽음으로 표시'), icon: <CheckCheck size={18} />, onSelect: () => { void run() } }
  }
  // B503: the notes row's menu, as Telegram's Saved Messages row has one (tdesktop Filler::fillContextMenuActions,
  // window_peer_menu.cpp:1906-; addTogglePin :544-): open it, pin or unpin it — never archive it (CanArchive :4674-4676).
  function openNotesMenu(point: { x: number; y: number }): void {
    if (selecting) return
    const pinnedNow = notesRowState(accountUid).pinned
    popupMenu.open(point, [
      chooseEntry('notes'),
      { label: tr('노트 열기'), icon: <StickyNote size={18} />, onSelect: () => controller.showNotes() },
      { label: pinnedNow ? tr('고정 해제') : tr('고정'), icon: pinnedNow ? <PinOff size={18} /> : <Pin size={18} />, onSelect: () => setNotesPinned(accountUid, !pinnedNow) }
    ])
  }
  // #81 ⓐ: a recent row's menu takes it out of the list or clears them all (dialogs_suggestions.cpp
  // RecentsController::rowContextMenu :866-890 — lng_recent_remove · lng_recent_clear_all · lng_recent_clear_sure). The
  // list stays while the menu is open (tdesktop's _searchSuggestionsLocked), and the focus goes back to the search field.
  function openRecentMenu(dialog: DialogSummary, point: { x: number; y: number }): void {
    popupMenu.open(point, [
      { label: tr('최근 목록에서 지우기'), icon: <X size={18} />, onSelect: () => removeRecentSearch(accountUid, dialog.id) },
      { label: tr('모두 지우기'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void clearRecent() } }
    ], { onClose: () => { requestAnimationFrame(() => { const now = document.activeElement; if (!document.querySelector('.layer') && (!now || now === document.body)) search.current?.focus() }) } })
  }
  async function clearRecent(): Promise<void> {
    const confirmed = await confirmBox({ title: tr('최근 검색'), text: tr('검색 기록을 모두 지울까요?'), confirm: tr('지우기'), danger: true })
    if (confirmed) clearRecentSearch(accountUid)
    search.current?.focus()
  }
  // The focus left the chat list (not for a menu or a box of this list's own): the recent list goes.
  function focusLeft(event: FocusEvent<HTMLDivElement>): void {
    const next = event.relatedTarget instanceof Element ? event.relatedTarget : null
    if (next && (event.currentTarget.contains(next) || next.closest('.popup-menu, .layer'))) return
    setRecentOpen(false)
  }
  async function toggleBlock(dialog: DialogSummary, peer: string, block: boolean): Promise<void> {
    const choice = block ? await askBlock(accountUid, dialog.title) : null
    if (block && !choice) return
    try { const answer = await trackWrite(window.morse.blockChatPeer(accountUid, dialog.id, block, choice === 'wider')); void loadBlockedUsers(accountUid).catch(() => []); controller.toast(block ? blockedText(answer?.limited === true) : tr('차단을 해제했습니다.')) }
    catch (reason) { controller.toast(errorText(reason, tr('차단 상태를 바꾸지 못했습니다.')), 'error') }
    void peer
  }
  // The same function for every row at every drawing; pressed, it is the latest one.
  const menuNow = useRef(openMenu); menuNow.current = openMenu
  const openRowMenu = useCallback((dialog: DialogSummary, point: { x: number; y: number }): void => menuNow.current(dialog, point), [])
  function openMenu(dialog: DialogSummary, point: { x: number; y: number }): void {
    if (selecting) return
    const flags = dialogFlags(accountUid, dialog), secret = dialog.kind === 'secret', self = dialog.id === savedId
    const unread = flags.unread > 0 || flags.marked
    // Mute, archive and «add to folder» are the header menu's too (chat-flag-menu.tsx).
    const flagItems = chatFlagMenu(accountUid, dialog, status === 'ready')
    const blockPeer = (dialog.kind === 'direct' || dialog.kind === 'secret') && contactsReady ? dialog.participantUids.find(uid => uid !== accountUid) : undefined
    popupMenu.open(point, [
      chooseEntry(dialog.id),
      custom ? { label: custom.pinnedChatIds.includes(dialog.id) ? tr('폴더 고정 해제') : tr('폴더에 고정'), icon: custom.pinnedChatIds.includes(dialog.id) ? <PinOff size={18} /> : <Pin size={18} />, onSelect: () => { void toggleChatPinnedInFolder(accountUid, custom, dialog.id) } }
        : { label: flags.pinned ? tr('고정 해제') : tr('고정'), icon: flags.pinned ? <PinOff size={18} /> : <Pin size={18} />, disabled: secret || status !== 'ready', onSelect: () => { void setPinned(accountUid, dialog, !flags.pinned) } },
      self ? null : { label: unread ? tr('읽음으로 표시') : tr('읽지 않음으로 표시'), icon: unread ? <MailOpen size={18} /> : <Mail size={18} />, disabled: secret || status !== 'ready', onSelect: () => { if (!unread && selected === dialog.id) void preventOrInvoke(() => { const closed = afterHistoryClosed(accountUid, dialog.id); controller.closeChat(); void closed.then(() => setUnread(accountUid, dialog, true)) }); else void setUnread(accountUid, dialog, !unread) } },
      self ? null : flagItems.mute,
      flagItems.archive,
      'separator',
      // #1037, as on the phones: in an open folder a chat is taken out of it in one press, also one it holds by its kind.
      custom && !secret && folderContains(dialog, custom, { uid: accountUid, contacts: contactSet }, shownUnreadCount(accountUid, dialog)) ? { label: tr('폴더에서 빼기'), icon: <FolderMinus size={18} />,
        onSelect: () => { void putChatInFolder(accountUid, custom, dialog.id, false, folderTakesKind(dialog, custom, { uid: accountUid, contacts: contactsReady ? contactSet : null })) } } : null,
      flagItems.folder,
      // tdesktop addBlockUser (window_peer_menu.cpp:1924-1928 · :926-976): not for a contact; «차단 해제» once blocked.
      blockPeer && !contactSet.has(blockPeer) ? { label: blocked.includes(blockPeer) ? tr('차단 해제', [], 'unblock') : tr('사용자 차단'), icon: <UserX size={18} />, disabled: status !== 'ready', onSelect: () => { void toggleBlock(dialog, blockPeer, !blocked.includes(blockPeer)) } } : null,
      // Telegram's row menu keeps clearing the history and deleting the chat apart.
      status === 'ready' ? 'separator' : null,
      status === 'ready' && clearsHistory(dialog)
        ? { label: tr('대화 기록 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => clearHistory(dialog) } : null,
      status === 'ready' && !dialog.id.startsWith('memo_')
        ? dialog.discussion && dialog.channelId
          ? { label: tr('토론방 나가기'), icon: <LogOut size={18} />, danger: true, onSelect: () => { void deleteChat(dialog) } }
          : dialog.kind === 'group'
            ? { label: tr('그룹 나가기'), icon: <LogOut size={18} />, danger: true, onSelect: () => { void deleteChat(dialog) } }
            : { label: tr('대화 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void deleteChat(dialog) } } : null
    ])
  }

  // "나에게만 삭제" deletes the history on this device and keeps the room out of the list until a newer
  // message arrives, which brings it back with only that message; "모두에게 삭제" removes it for both
  // sides of a private chat, and a group only for the person who created it.
  async function deleteChat(dialog: DialogSummary): Promise<void> {
    // A channel discussion room is left rather than hidden, as iOS deletes one for me: it keeps
    // bringing itself back with every new comment otherwise.
    if (dialog.discussion && dialog.channelId) {
      try { await leaveDiscussionRoom(accountUid, await window.morse.discussionRowDeparture(accountUid, dialog.id)) }
      catch (reason) { controller.toast(errorText(reason, tr('토론방에서 나가지 못했습니다.')), 'error') }
      return
    }
    // Telegram leaves a group when its chat is removed from the list: the removal sends channels.leaveChannel or
    // messages.deleteChatUser(userId: inputUserSelf) (Telegram-iOS 6ad963e5b62d354da79040f388ae2b9132fb17b8,
    // ManagedCloudChatRemoveMessagesOperations.swift:266, 269, 309) and asks "Are you sure you want to leave %@?".
    // "Delete for all members" stays with the creator, as it does there (ChatListController.swift:5492) and as our
    // server requires (firebase/functions/morse-release-authority.js:432).
    if (dialog.kind === 'group') {
      if (dialog.createdBy === accountUid) {
        showGroupLeaveChoice(dialog.title, forEveryone => { void (forEveryone ? runDelete(dialog, true) : leaveGroupRoom(dialog)) })
        return
      }
      await leaveGroupRoom(dialog)
      return
    }
    // B113: the official notice chat is the server's alone — cleared for this account by the server (session.ts
    // chatDeleteRoute), gone from the list until the next notice, as Telegram's 777000 (A13-5 §6).
    if (dialog.service) {
      if (!await confirmBox({ title: tr('대화 삭제'), confirm: tr('삭제'), danger: true, text: tr('이 대화의 알림을 모두 지웁니다. 새 알림이 오면 대화가 다시 보여요.') })) return
      await runDelete(dialog, false)
      return
    }
    if (dialog.kind === 'direct') {
      controller.showLayer(close => <DirectDeleteBox accountUid={accountUid} close={close} name={dialog.title} onChoose={forEveryone => { void runDelete(dialog, forEveryone) }} />)
      return
    }
    if (!await confirmBox({ title: tr('대화 삭제'), confirm: tr('나에게만 삭제'), danger: true,
      text: tr('이 대화와 기록을 이 기기에서만 지웁니다. 새 메시지가 오면 그 메시지부터 다시 보여요.') })) return
    await runDelete(dialog, false)
  }
  // The group profile's own leave, reached from the list as Telegram's removal reaches it.
  async function leaveGroupRoom(dialog: DialogSummary): Promise<void> {
    const participantCount = dialog.participantUids.length, owner = dialog.createdBy === accountUid
    const text = groupLeaveText(participantCount, owner)
    if (!await confirmBox({ title: tr('{0}에서 나가기', [dialog.title]), text, confirm: tr('나가기'), danger: true })) return
    if (ui().chatId === dialog.id) controller.closeChat(true)
    try {
      const result = await trackWrite(window.morse.leaveGroup(accountUid,
        { id: crypto.randomUUID(), chatId: dialog.id, version: dialog.version, title: dialog.title, owner, participantCount }))
      controller.toast(result === 'done' ? tr('그룹에서 나갔습니다.')
        : tr('나가기 결과를 아직 확인하지 못했습니다. 잠시 후 대화 목록을 확인해 주세요.'))
    } catch (reason) { controller.toast(errorText(reason, tr('그룹에서 나가지 못했습니다.')), 'error') }
  }
  function runDelete(dialog: DialogSummary, forEveryone: boolean): Promise<void> { return runChatDelete(accountUid, dialog, forEveryone) }
  // B327: «나에게만» (every device of this account) or «모두에게» (clear-history-box.tsx).
  function clearHistory(dialog: DialogSummary): void { showClearHistoryBox(accountUid, dialog) }

  // Folder tab menu: edit or delete a Morse folder, add one, or open the folder list.
  function folderMenu(item: ChatFolder | null, point: { x: number; y: number }, tab?: Folder): void {
    popupMenu.open(point, [
      item && { label: tr('폴더 편집'), icon: <Pencil size={18} />, onSelect: () => showFolderEditBox(accountUid, item) },
      // gaps-3 #8: a folder's tab (chat_filters_tabs_strip.cpp:90) and «All chats» (:106) mark their list read; a built-in tab
      // reads the chats it shows, «전체» its inquiry rows too, as it lists them.
      // P2 gaps-80 U4 (menu_mark_as_read.cpp:116-128): a Morse folder reads what its tab counts, archived chats it keeps too.
      item ? markAllReadEntry('folder', foldered.filter(dialog => folderContains(dialog, item, { uid: accountUid, contacts: contactSet }, shownUnreadCount(accountUid, dialog))), [])
        : tab ? markAllReadEntry(tab === 'all' ? 'all' : 'folder', tabChats(tab).filter(dialog => !dialog.archived && inFolder(accountUid, dialog, tab)),
          tab === 'all' || tab === 'unread' ? inquiryRows.filter(row => !rowState(row.id).archived) : []) : null,
      item && { label: tr('폴더 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void removeChatFolder(accountUid, item) } },
      item && 'separator',
      { label: tr('폴더 추가'), icon: <FolderPlus size={18} />, onSelect: () => showFolderEditBox(accountUid, null) },
      { label: tr('폴더 재정렬'), icon: <ArrowUpDown size={18} />, onSelect: () => showFoldersBox(accountUid) }
    ])
  }

  // ★2 + #3: the list's top — the button, and the chosen folder tab pressed again (dialogs_widget.cpp:2061-2066).
  const [toTopShown, setToTopShown] = useState(false)
  // P2 gaps-8 #4 (MessageSent → jumpToTop(true)): a message sent here in a chat that is not pinned brings the list up to just
  // below the pinned rows, where the chat now stands.
  const outgoingSeen = useRef(new Map<string, Set<string>>())
  useDesktopEvent(event => {
    if (event.type !== 'outgoing-changed' || event.accountUid !== accountUid) return
    const ids = event.outgoing.items.map(item => item.id), before = outgoingSeen.current.get(event.chatId)
    outgoingSeen.current.set(event.chatId, new Set(ids))
    if (!sentNow(before, ids)) return
    const dialog = dialogs.find(item => item.id === event.chatId), element = scroll.current
    if (query || !dialog || dialog.archived || dialogFlags(accountUid, dialog).pinned) return
    const to = element ? belowPinnedTop(element.scrollTop, element.clientHeight, rowHeight, pinnedRange?.end ?? 0) : null
    if (to !== null) element!.scrollTo({ top: to })
  })
  // P2 gaps-8 #8 (dialogs_inner_widget.cpp:5025-5055): an empty folder of one's own offers its edit box.
  const openedFolder = folder.startsWith('folder:') ? customFolders.find(item => `folder:${item.id}` === folder) ?? null : null
  function toTop(): void { scroll.current?.scrollTo({ top: 0 }); setToTopShown(false) }
  // P2 gaps-26 ★: ↑↓ a row, PageUp/PageDown a page, Home/End the ends (tdesktop dialogs_inner_widget.cpp:6618-6650).
  function keyboard(event: KeyboardEvent<HTMLDivElement>): void {
    // P2 gaps-8 ★1 (Dialogs::Widget::redirectKeyToSearch, dialogs_widget.cpp:4799-4809 · :4840-4870): a letter typed in the list goes
    // to the search field; Space stays the row's.
    if (!selecting && typesIntoComposer(event.nativeEvent, event.target as Element)) { event.preventDefault(); controller.setQuery(query + event.key); search.current?.focus(); return }
    // 2-04 release review ③: the field's focus opens the list, so it is focused first and the list closed after.
    if (event.key === 'Escape' && recentShown) { event.preventDefault(); search.current?.focus(); setRecentOpen(false); return }
    const current = (event.target as HTMLElement).closest<HTMLElement>('[data-row]')
    const index = current ? Number(current.dataset.row) : -1
    const count = recentShown ? recent.length : rows.length
    const next = listKeyTarget(event.key, index, count, Math.max(1, Math.floor((scroll.current?.clientHeight ?? 0) / rowHeight)))
    if (next === null) return
    event.preventDefault()
    if (!recentShown) virtual.scrollToIndex(next)
    requestAnimationFrame(() => scroll.current?.querySelector<HTMLElement>(`[data-row="${next}"]`)?.focus())
  }

  // #1183: out of the archive, as its arrow; the list of all has nothing to go back to.
  const column = useRef<HTMLDivElement>(null)
  const swipe = useSwipe(column, { enabled: () => selecting || (archived && !query && !recentShown), resolve: direction => direction === 'right-to-left' ? 'back' : null, finish: () => { if (selecting) setChosen(null); else controller.setArchived(false) } })
  return <div ref={column} className={`dialogs${selecting ? ' selecting' : ''}`} aria-label={tr('대화 목록')} onBlur={focusLeft}>
    <SwipeBack frames={swipe} />
    {chosen ? <ListSelectTop count={chosen.size} every={isEveryChat(choices, chosen)} onCancel={() => setChosen(null)}
      onEvery={() => { anchor.current = null; setChosen(isEveryChat(choices, chosen) ? new Set() : new Set(everyChat(choices))) }} /> : <div className="top-bar">
      <button className="icon-button dialogs-menu-button" aria-label={tr('메뉴 열기')} onClick={() => controller.setMainMenu(true)}><Menu size={22} />{othersUnread !== 'none' && <i className={`dialogs-menu-unread${othersUnread === 'muted' ? ' muted' : ''}`} aria-label={tr('다른 계정에 읽지 않은 메시지')} />}</button>
      <label className="search-field">
        <Search size={17} />
        <input ref={search} value={query} placeholder={tr('검색')} aria-label={tr('대화 검색')} maxLength={200} data-region-focus
          onFocus={() => setRecentOpen(true)}
          onChange={event => controller.setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Escape' && recentShown) { event.preventDefault(); setRecentOpen(false) }
            // P2 gaps-66 S2 (dialogs_widget.cpp:4769-4770): words in the field — Esc clears them before anything else closes.
            else if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); controller.setQuery(''); if (ui().chatId) controller.focusComposer() }
            else if (event.key === 'ArrowDown') { event.preventDefault(); scroll.current?.querySelector<HTMLElement>('[data-row="0"]')?.focus() }
            else if (event.key === 'Enter' && recentShown && !query) { setRecentOpen(false); controller.openChat(recent[0]!.id) }
            else if (event.key === 'Enter' && rows[0]) { const row = rows[0]; if (row.kind === 'dialog') { bumpRecentSearch(accountUid, row.dialog.id); controller.openChat(row.dialog.id) } else if (row.kind === 'pending') { bumpRecentSearch(accountUid, row.pending.chatId); controller.openChat(row.pending.chatId) } else if (row.kind === 'person') void openPerson(row.person); else if (row.kind === 'inquiry') controller.openInquiryRoom(row.inquiry.channelId, row.inquiry.inquiryId) }
          }} />
        {query && <button className="icon-button small" aria-label={tr('검색어 지우기')} onClick={() => { controller.setQuery(''); search.current?.focus() }}><X size={16} /></button>}
      </label>
      {lockEnabled && !query && <button className="icon-button" aria-label={tr('앱 잠그기')} title={tr('앱 잠그기')} onClick={() => { void window.morse.appLock.lock() }}><Lock size={20} /></button>}
    </div>}
    {!query && !recentShown && !archived && <StoriesRow bar={storyBar} />}
    {!query && !recentShown && archived && <StoriesRow bar={storyBar} kind="archive" />}
    {!query && !recentShown && !archived && <div ref={foldersBar} className="dialogs-folders" role="tablist" aria-label={tr('대화 폴더')}
      onWheel={event => { if (event.deltaX || !event.deltaY) return; event.currentTarget.scrollLeft += event.deltaY }}>
      {folders.map(tab => <button key={tab.id} role="tab" type="button" className="dialogs-folder" aria-selected={folder === tab.id} onClick={() => { if (folder === tab.id) toTop(); else controller.setFolder(tab.id) }}
        onContextMenu={event => { event.preventDefault(); folderMenu(null, pointFor(event, event.currentTarget), tab.id) }}>
        {tab.label}{(folderCounts.get(tab.id) ?? 0) > 0 && <span className={`count${tabCountMuted(folderCounts.get(tab.id) ?? 0, folderMuted.get(tab.id) ?? 0) ? ' muted' : ''}`}>{folderCounts.get(tab.id)}</span>}
      </button>)}
      {customFolders.map(item => <button key={item.id} role="tab" type="button" className="dialogs-folder" aria-selected={folder === `folder:${item.id}`} onClick={() => { if (folder === `folder:${item.id}`) toTop(); else controller.setFolder(`folder:${item.id}`) }}
        onContextMenu={event => { event.preventDefault(); folderMenu(item, pointFor(event, event.currentTarget)) }}>
        <span className="dialogs-folder-name ellipsis">{folderTitle(item)}</span>{(customCounts.get(item.id) ?? 0) > 0 && <span className={`count${tabCountMuted(customCounts.get(item.id) ?? 0, customMuted.get(item.id) ?? 0) ? ' muted' : ''}`}>{customCounts.get(item.id)}</span>}
      </button>)}
    </div>}
    {archived && !query && !recentShown && <div className="dialogs-subheader"><button className="icon-button small" aria-label={tr('대화 목록으로')} onClick={() => controller.setArchived(false)}><ArrowLeft size={18} /></button>{tr('보관함')}</div>}
    {archived && !query && !recentShown && <RecentlyDeletedRow off={selecting} />}
    {/* P2 gaps-8 ★2 (dialogs_widget.cpp:1206-1210 · :1618-1631): back to the top of the list. */}
    {toTopShown && <button type="button" className="dialogs-to-top" aria-label={tr('맨 위로')} title={tr('맨 위로')} onClick={toTop}><ArrowUp size={20} /></button>}
    <div ref={scroll} className="dialogs-scroll" onKeyDown={keyboard}
      onScroll={event => { const element = event.currentTarget; setToTopShown(scrollUpShown(element.scrollTop, element.scrollHeight - element.clientHeight)) }}
      onPaste={event => { const text = event.clipboardData?.getData('text/plain') ?? ''; if (!text.trim() || (event.target as Element).closest('input, textarea')) return
        event.preventDefault(); controller.setQuery(query + text.replace(/\s+/g, ' ')); search.current?.focus() }}>
      {recentShown ? <div className="dialogs-recent" role="group" aria-label={tr('최근 검색')}>
        <div className="dialogs-recent-header"><span>{tr('최근')}</span>
          <button type="button" onClick={() => { void clearRecent() }}>{tr('지우기')}</button></div>
        {recent.map((dialog, index) => <DialogRow key={dialog.id} dialog={dialog} active={dialog.id === selected} style={recentRowStyle} index={index} flags={dialogFlags(accountUid, dialog)} time={rowTime(dialog)}
          onMenu={openRecentMenu} onChosen={() => setRecentOpen(false)} />)}
      {/* Decide-86c E1 (dialogs_inner_widget.cpp:4999-5003 · :5032): the notes row alone is no list — loading and failure show. */}
      </div> : status !== 'ready' && rows.every(row => row.kind === 'notes') ? <div className="dialogs-empty" role="status">
        {status === 'loading' ? <Spinner size={22} /> : <><p>{message || tr('대화 목록을 불러오지 못했습니다.')}</p><button className="button secondary" onClick={() => { void window.morse.refreshDialogs(accountUid).catch(() => {}) }}>{tr('다시 불러오기')}</button></>}
      </div> : !rows.length ? <div className="dialogs-empty">{query ? <p>{tr('‘{0}’에 맞는 대화가 없습니다.', [query])}</p> : <><strong>{folder === 'all' ? tr('아직 대화가 없습니다') : tr('이 폴더에 대화가 없습니다')}</strong>{openedFolder && <button type="button" className="intro-link" onClick={() => showFolderEditBox(accountUid, openedFolder)}>{tr('폴더 편집')}</button>}</>}</div>
        : <div className={`dialogs-virtual${drag ? ' reordering' : ''}`} style={{ height: virtual.getTotalSize() }} onPointerDown={onPointerDown}>
          {virtual.getVirtualItems().map(item => {
            const row = rows[item.index]!, style: CSSProperties = rowStyle(item.index, item.start)
            // #1152: a row pinned in the list shown, whatever it is, lies on a ground of its own.
            const pinnedHere = pinnedRange !== null && item.index >= pinnedRange.start && item.index < pinnedRange.end, ground = pinnedHere ? ' pinned' : ''
            if (row.kind === 'dialog') return <DialogRow key={item.key} dialog={row.dialog} active={row.dialog.id === selected && !selecting} ground={ground} style={style} index={item.index} flags={dialogFlags(accountUid, row.dialog)} time={rowTime(row.dialog)} onMenu={openRowMenu}
              onChosen={query ? chosenFromSearch : undefined} chosen={chosen?.has(row.dialog.id)} onPick={pickRow} />
            // A subscriber row opens its room; an owner row opens that channel's inquiry list.
            if (row.kind === 'inquiry') return <InquiryDialogRow key={item.key} accountUid={accountUid} inquiry={row.inquiry} ground={ground} style={style} index={item.index} onMenu={openInquiryMenu} chosen={chosen?.has(row.inquiry.id)} onPick={pickRow} />
            if (row.kind === 'pending') return <button key={item.key} type="button" className={`dialog-row${row.pending.chatId === selected ? ' active' : ''}`} style={style} data-row={item.index} onClick={() => { if (query) bumpRecentSearch(accountUid, row.pending.chatId); controller.openChat(row.pending.chatId) }}>
              <PeerAvatar id={row.pending.chatId} name={row.pending.displayName} image={row.pending.avatar ?? null} surface="dialogs" />
              <span className="dialog-row-body">
                <span className="dialog-row-line"><span className="dialog-row-name ellipsis">{row.pending.displayName}</span>{row.pending.official && <OfficialMark kind={row.pending.official} className="dialog-row-official" />}</span>
                <span className="dialog-row-line"><span className="dialog-row-preview ellipsis">{tr('새 대화 · 첫 메시지를 보내면 시작됩니다')}</span></span>
              </span>
            </button>
            if (row.kind === 'person') return <button key={item.key} type="button" className="dialog-row" style={style} data-row={item.index} onClick={() => { void openPerson(row.person) }}>
              {/* P2 gaps-68 S1 (dialogs_inner_widget.cpp:1479-1494): the person's photo, by the photo rule, as every row. */}
              <UserAvatar uid={row.person.uid} name={row.person.title || '?'} size={46} />
              <span className="dialog-row-body">
                <span className="dialog-row-line"><span className="dialog-row-name ellipsis">{row.person.title}</span>{row.person.official && <OfficialMark kind={row.person.official} className="dialog-row-official" />}</span>
                <span className="dialog-row-line"><span className="dialog-row-preview ellipsis">{row.person.chatId ? tr('지난 대화 · 다시 열기') : tr('연락처 · 대화 없음')}</span></span>
              </span>
            </button>
            if (row.kind === 'notes') return <button key={item.key} type="button" className={`dialog-row${ground}${chosen?.has('notes') ? ' chosen' : ''}`} style={style} data-row={item.index} aria-pressed={chosen?.has('notes')} onClick={event => { if (!pickRow('notes', event)) controller.showNotes() }}
              onContextMenu={event => { event.preventDefault(); openNotesMenu(pointFor(event, event.currentTarget)) }}
              onKeyDown={event => { if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') { event.preventDefault(); openNotesMenu(pointFor(null, event.currentTarget)) } }}>
              {chosen && <RoundCheck checked={chosen.has('notes')} />}
              <span className="avatar avatar-notes" style={{ width: 46, height: 46 }}><StickyNote size={22} /></span>
              <span className="dialog-row-body">
                <span className="dialog-row-line"><span className="dialog-row-name ellipsis">{tr('노트')}</span>{notes.at !== null && <span className="dialog-row-time">{dialogTime(notes.at)}</span>}</span>
                <span className="dialog-row-line"><span className="dialog-row-preview ellipsis">{notes.line || tr('나만 볼 수 있어요')}</span>
                  {notes.pinned && <Pin size={14} className="dialog-row-status" aria-label={tr('고정됨')} />}</span>
              </span>
            </button>
            return <button key={item.key} type="button" className={`dialog-row${collapsed ? ' archive-collapsed' : ''}`} style={style} data-row={item.index} disabled={selecting} onClick={() => controller.setArchived(true)}
              onContextMenu={event => { event.preventDefault(); openArchiveMenu(pointFor(event, event.currentTarget)) }}
              onKeyDown={event => { if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') { event.preventDefault(); openArchiveMenu(pointFor(null, event.currentTarget)) } }}>
              {/* gaps-3 #6: folded, the name and the unread counter only (tdesktop paintCollapsedRow, dialogs_inner_widget.cpp:1823-1839). */}
              {collapsed ? <><Archive size={16} className="archive-collapsed-icon" /><span className="dialog-row-name archive-collapsed-name ellipsis">{tr('보관함')}</span>
                {row.unread > 0 && <span className="dialog-row-badge muted">{rowUnreadText(row.unread)}</span>}</> : <>
              <span className="avatar avatar-archive" style={{ width: 46, height: 46 }}><Archive size={22} /></span>
              <span className="dialog-row-body">
                <span className="dialog-row-line"><span className="dialog-row-name ellipsis">{tr('보관함')}</span></span>
                <span className="dialog-row-line"><span className="dialog-row-preview ellipsis"><ArchiveNamesLine names={row.names} fallback={tr('대화 {0}개', [row.count])} /></span>{row.unread > 0 && <span className="dialog-row-badge muted">{rowUnreadText(row.unread)}</span>}</span>
              </span></>}
            </button>
          })}
        </div>}
      {!recentShown && showsStartWays({ folder, archived, query, ready: status === 'ready', rows: rows.map(row => row.kind) }) && <StartWays accountUid={accountUid} />}
    </div>
    {actions && <ListSelectBar actions={actions} folder={!customFolders.length ? 'none' : openFolder ? 'take' : 'put'} onRead={() => readChosen(actions.read)} onPin={() => pinChosen(actions.pin)}
      onFolder={at => { if (openFolder) folderChosen(openFolder, actions.folder.ids, false); else openFolderMenu(actions.folder.ids, at) }}
      onArchive={() => archiveChosen(actions.archive)} onRemove={() => { void removeChosen(actions.remove.ids) }} />}
    <ColumnConnection accountUid={accountUid} />
  </div>
}

// #1166: over the archive's list, only while there is a chat to have back.
function RecentlyDeletedRow({ off }: { off: boolean }) {
  const { rows } = useRecentlyDeleted()
  return rows.length > 0 && <button type="button" className="dialog-row deleted-row" disabled={off} onClick={() => controller.openDeleted()}>
    <span className="avatar avatar-archive" style={{ width: 46, height: 46 }}><Trash2 size={22} /></span>
    <span className="dialog-row-name ellipsis">{tr('최근 삭제한 대화')}</span><span className="dialog-row-time">{rows.length}</span>
  </button>
}

// Backlog #108: below a new account's notes row, the three ways to a first chat (plan 2026-11-29-empty-dialogs-ways.md;
// tdesktop dialogs_inner_widget.cpp:5087-5098 «New Message», :5034 «New contact»). «내 QR» as the profile page has it.
function StartWays({ accountUid }: { accountUid: string }) {
  const state = useDesktop(value => value?.selfProfile ?? null)
  const self = state?.status === 'ready' ? state.profile : null
  return <div className="dialogs-empty start-ways">
    <strong>{tr('아직 대화가 없습니다')}</strong>
    <p>{tr('친구를 초대하거나 Morse ID로 찾아 대화를 시작해 보세요.')}</p>
    <div className="start-ways-buttons">
      <button type="button" className="button secondary" onClick={() => showInviteBox(accountUid)}><Link2 size={16} />{tr('친구 초대')}</button>
      <button type="button" className="button secondary" onClick={() => showAddContactBox(accountUid)}><UserPlus size={16} />{tr('아이디로 찾기')}</button>
      {self?.userId && <button type="button" className="button secondary" onClick={() => showProfileShareBox(self.displayName, self.userId, state?.photo.status === 'ready' ? state.photo.url : null)}><QrCode size={16} />{tr('내 QR')}</button>}
    </div>
  </div>
}


// P2 gaps 3 #1: «민수, 지영, 문의방 외 3개», an unread chat's name in the accent colour (tdesktop data_folder.cpp:72-80, :99-107).
function ArchiveNamesLine({ names, fallback }: { names: ArchiveNames; fallback: string }) {
  if (!names.names.length) return <>{fallback}</>
  const parts = names.names.flatMap((item, index) => [index ? ', ' : '', item.unread ? <b key={index} className="archive-unread">{item.name}</b> : item.name])
  const list = '\u0000'
  const text = names.more > 0 ? tr('{1} 외 {0}개', [names.more, list]) : list
  const [before, after] = text.split(list)
  return <>{before}{parts}{after}</>
}
