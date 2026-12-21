// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { memo, useEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Archive, ArchiveRestore, ArrowLeft, ArrowUpDown, Bell, BellOff, CircleAlert, FolderPlus, Lock, LogOut, Mail, MailOpen, Megaphone, Menu, Pencil, Pin, PinOff, Search, StickyNote, Trash2, Users, X } from 'lucide-react'
import type { ContactSummary } from '../../../shared/contacts'
import { folderContains, folderTitle, type ChatFolder } from '../../../shared/chat-folders'
import type { DialogSummary } from '../../../shared/model'
import { foldOwnedDiscussions, ownedChannelDiscussion, type DiscussionFold, type InquiryRow } from '../../../shared/channel-inquiries'
import { useInquirySendState } from '../channels/inquiry-sends'
import { inquiryRowState, setInquiryRowState, useInquiryRowState, useInquiryRowStates } from './inquiry-row-state'
import { useGoneInquiryRows } from './gone-inquiry-rows'
import { leaveDiscussionRoom } from '../channels/discussion-leave'
import type { PendingDirect } from '../../../shared/delivery'
import { effectiveUnreadCount } from '../../../shared/manual-unread'
import { searchFold } from '../../../shared/search'
import { useDesktop } from '../app/store'
import { useShortcut } from '../app/shortcuts'
import { controller, ui, useUi, type Folder } from '../app/ui'
import { dialogTime, errorText, positionTime, unreadCounterText } from '../app/format'
import { setChatFlag } from '../app/chat-flags'
import { Avatar, PeerAvatar } from '../ui/avatar'
import { Spinner } from '../ui/controls'
import { SendingClock } from '../ui/sending-clock'
import { Box, confirmBox } from '../ui/layers'
import { DeleteChoice } from '../ui/delete-choice'
import { trackWrite } from '../app/drafts'
import { deleteInquiryRoom } from '../channels/inquiry-delete'
import { showClearHistoryBox } from './clear-history-box'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { OfficialMark } from '../ui/official-mark'
import { dialogFlags, pinRank, pinUnsettled, reconcileDialogs, reconcilePin, reconcileUnread, setPinned, setPinOrder, setUnread, useDialogOverrides } from './dialog-overrides'
import { droppedRanks, moved, usePinnedDrag, type PinnedRange } from './pinned-reorder'
import { learnNotesPreview, notesRowState, refreshNotesPreview, setNotesPinned, setNotesPinnedAt, useNotesRowState } from './notes-row-state'
import { notesListPreview } from '../../../shared/space-notes'
import { chatListDraft, emptyRowLine } from '../../../shared/chat-list-preview'
import { rowSendState, type RowSendState } from '../../../shared/row-send-state'
import { loadChatFolders, receiveChatFolders, saveChatFolder, toggleChatPinnedInFolder, useChatFolders } from '../app/chat-folders'
import { removeChatFolder, showFolderEditBox, showFolderPickerBox, showFoldersBox } from '../boxes/chat-folder-boxes'
import { StoriesRow, useStoryBar } from '../stories/stories-row'
import { archiveLine, publishArchiveLine, setArchiveInMainMenu, useArchiveInMainMenu } from './archive-placement'
import { tr } from '../../../shared/i18n'
import { linkLabel, useShownConnection } from '../app/connection'
import { ConnectionBar, connectionBarRoom } from './connection-bar'
import { useListTyping } from '../app/typing'
import { peerSearchWords, peopleWithoutRows, type NoChatPerson, type UnlistedDirect } from '../../../shared/dialog-search'
import { openContactChat } from '../app/contacts'

const noDialogs: DialogSummary[] = []
const noPending: PendingDirect[] = []
// dialogs.style defaultDialogRow height; the list places every row on it.
const rowHeight = 62
const noContacts: ContactSummary[] = []
// A text field (or an editable area) has the focus: its own keys come first.
const editableFocused = (): boolean => Boolean(document.activeElement?.closest('input, textarea, [contenteditable="true"]'))
const noInquiryRows: InquiryRow[] = []
const noUnlisted: UnlistedDirect[] = []
export const folders: { id: Folder; label: string }[] = [
  // A channel is not a chat list filter: Telegram's strip is «All chats» plus the folders a person
  // made, and a Morse channel has its own section, reachable from the menu, a post card or a
  // discussion room.
  { id: 'all', label: tr('전체') }, { id: 'personal', label: tr('개인') }, { id: 'groups', label: tr('그룹') }, { id: 'unread', label: tr('읽지 않음') }
]

type Row = { kind: 'dialog'; dialog: DialogSummary } | { kind: 'pending'; pending: PendingDirect } | { kind: 'person'; person: NoChatPerson }
  | { kind: 'inquiry'; inquiry: InquiryRow } | { kind: 'archive'; count: number; unread: number } | { kind: 'notes' }
function rowKey(row: Row): string {
  return row.kind === 'dialog' ? row.dialog.id : row.kind === 'pending' ? `pending:${row.pending.chatId}` : row.kind === 'person' ? `person:${row.person.uid}`
    : row.kind === 'inquiry' ? row.inquiry.id : row.kind
}

function inFolder(dialog: DialogSummary, folder: Folder): boolean {
  if (folder === 'personal') return dialog.kind === 'direct' || dialog.kind === 'secret'
  if (folder === 'groups') return dialog.kind === 'group'
  if (folder === 'unread') return effectiveUnreadCount(dialog) > 0
  return true
}

// Telegram's "Delete chat" asks a private room's owner which side to clear; the message pin box
// sets the pattern for a choice like this one.
function ChatDeleteBox({ close, onChoose, title, text, selfLabel }: {
  close(): void; onChoose(forEveryone: boolean): void; title?: string; text?: string; selfLabel?: string
}) {
  const choose = (forEveryone: boolean): void => { close(); onChoose(forEveryone) }
  return <Box title={title ?? tr('대화 삭제')} width={360} onClose={close} buttons={<button className="button flat" onClick={close}>{tr('취소')}</button>}>
    <p className="box-text">{text ?? tr('나에게만 지우면 내 모든 기기에서 기록이 지워지고, 새 메시지가 오면 그 메시지부터 다시 보여요. 모두에게서 지우면 상대방 목록과 기록에서도 사라져요. 어느 쪽이든 되돌릴 수 없어요.')}</p>
    <DeleteChoice rows={[
      { label: selfLabel ?? tr('나에게만 삭제'), choose: () => choose(false) },
      { label: tr('모두에게 삭제'), detail: selfLabel ? tr('모든 참여자의 화면에서 삭제돼요') : tr('상대방 화면에서도 삭제돼요'), danger: true, choose: () => choose(true) }
    ]} />
  </Box>
}

// A subscriber's inquiry room, and an owner's folder of them (which opens that channel's list). The room marks a
// message of mine that did not go and one on its way, as iOS MorseInquiryListRowModel does; a folder is not a room.
function InquiryDialogRow({ accountUid, inquiry, style, index, onMenu }: { accountUid: string; inquiry: InquiryRow; style: CSSProperties; index: number; onMenu(inquiry: InquiryRow, point: { x: number; y: number }): void }) {
  const sends = useInquirySendState(accountUid, inquiry.kind === 'ownerFolder' ? null : inquiry.inquiryId)
  const local = useInquiryRowState(accountUid, inquiry.id)
  // MorseChatListUIKitCells.configure: a channel of this account's is marked with the «채널» badge beside its
  // name, and a channel somebody else runs with a megaphone. Each row's line is the message itself, with
  // nothing in front of it: an owner's row holds the discussion room as well as the inquiries, so a count of
  // inquiries would not describe what it is showing.
  const owner = inquiry.kind === 'ownerFolder'
  // The room being read is the row that is marked, as a chat's is.
  const active = useUi(state => state.inquiry?.channelId === inquiry.channelId && state.channelId === null)
  // The row opens that conversation and nothing else: a channel is reached from the channels tab and
  // from a profile, so the chat list never puts one in front of the person who pressed a room.
  return <button type="button" className={`dialog-row${active ? ' active' : ''}`} style={style} data-row={index} aria-current={active ? 'true' : undefined}
    onClick={() => controller.openInquiryRoom(inquiry.channelId, inquiry.inquiryId)}
    onContextMenu={event => { event.preventDefault(); onMenu(inquiry, pointFor(event, event.currentTarget)) }}
    onKeyDown={event => { if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') { event.preventDefault(); onMenu(inquiry, pointFor(null, event.currentTarget)) } }}>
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
        {inquiry.unread > 0 ? <span className={`dialog-row-badge${local.muted ? ' muted' : ''}`} aria-label={tr('읽지 않은 메시지 {0}개', [inquiry.unread])}>{unreadCounterText(inquiry.unread)}</span>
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

const DialogRow = memo(function DialogRow({ dialog, active, style, index, flags, onMenu }: {
  dialog: DialogSummary; active: boolean; style: CSSProperties; index: number; flags: ReturnType<typeof dialogFlags>; onMenu(dialog: DialogSummary, point: { x: number; y: number }): void
}) {
  const secret = dialog.kind === 'secret'
  const typing = useListTyping(dialog.id, dialog.kind === 'group')
  // RowPainter::Paint: an unsent draft stands in for the last message, while the row has nothing unread.
  const draft = chatListDraft(dialog, flags.unread, flags.marked)
  // Dialogs::Row online badge (iOS MorseListOnlineIndicator) for a 1:1 peer who is online.
  const online = useDesktop(snapshot => {
    const me = snapshot?.activeAccountUid, peer = dialog.kind === 'direct' && me ? dialog.participantUids.find(uid => uid !== me) : undefined
    return Boolean(peer && snapshot?.presence?.[peer]?.s === 'online')
  })
  return <button type="button" className={`dialog-row${active ? ' active' : ''}`} style={style} data-row={index} aria-current={active ? 'true' : undefined}
    onClick={() => controller.openChat(dialog.id)}
    onContextMenu={event => { event.preventDefault(); onMenu(dialog, pointFor(event, event.currentTarget)) }}
    onKeyDown={event => { if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') { event.preventDefault(); onMenu(dialog, pointFor(null, event.currentTarget)) } }}>
    <span className="dialog-row-photo"><PeerAvatar id={dialog.id} name={dialog.title} image={secret ? null : dialog.avatar} surface="dialogs" kind={secret ? 'secret' : undefined} priority={active} />{online && <i className="online-dot" aria-label={tr('온라인')} />}</span>
    <span className="dialog-row-body">
      <span className="dialog-row-line">
        {dialog.kind === 'group' && <Users size={14} className="dialog-row-kind" aria-label={tr('그룹', [], 'kind')} />}
        {secret && <Lock size={13} className="dialog-row-kind secret" aria-label={tr('비밀 대화')} />}
        <span className="dialog-row-name ellipsis">{dialog.title}</span>
        {dialog.official && <OfficialMark kind={dialog.official} className="dialog-row-official" />}
        {dialog.muted && <BellOff size={13} className="dialog-row-status" aria-label={tr('알림 꺼짐')} />}
        <span className="dialog-row-end">
          <RowStateMark state={rowSendState({ secret, draft: Boolean(draft), sending: dialog.sends?.sending, failed: dialog.sends?.failed })} />
          {/* B474: an emptied row keeps its place without a date (dialogs_layout.cpp:807). */}
          <span className="dialog-row-time">{dialog.topCleared ? '' : dialogTime(positionTime(dialog.top))}</span>
        </span>
      </span>
      <span className="dialog-row-line">
        {typing ? <span className="dialog-row-preview typing ellipsis">{typing}</span>
          : draft ? <span className="dialog-row-preview draft ellipsis"><b>{tr('작성 중')}: </b>{draft}</span>
            : <span className="dialog-row-preview ellipsis">{secret ? tr('이 기기에서는 열 수 없는 비밀 대화') : dialog.preview ? <>{dialog.topSender && <span className="dialog-row-from">{dialog.topSender}: </span>}{dialog.preview}</> : emptyRowLine(dialog)}</span>}
        {/* iOS latestReactionEmoji: someone's newest reaction to my message, before the unread count. */}
        {!secret && dialog.unseenReaction && <span className="dialog-row-reaction" aria-label={tr('새 반응 {0}', [dialog.unseenReaction.emoji])}>{dialog.unseenReaction.emoji}</span>}
        {flags.unread > 0 ? <span className={`dialog-row-badge${dialog.muted ? ' muted' : ''}`} aria-label={tr('읽지 않은 메시지 {0}개', [flags.unread])}>{unreadCounterText(flags.unread)}</span>
          : flags.marked ? <span className={`dialog-row-badge mark${dialog.muted ? ' muted' : ''}`} aria-label={tr('읽지 않음 표시')} />
            : flags.pinned ? <Pin size={14} className="dialog-row-status" aria-label={tr('고정됨')} /> : null}
      </span>
    </span>
  </button>
})

// Dialogs::Widget: search, folder tabs, then the virtualized chat list.
export function DialogsWidget({ accountUid }: { accountUid: string }) {
  const dialogs = useDesktop(snapshot => snapshot?.dialogs ?? noDialogs)
  const status = useDesktop(snapshot => snapshot?.dialogStatus ?? 'loading')
  const message = useDesktop(snapshot => snapshot?.dialogMessage ?? '')
  const shownConnection = useShownConnection('ready')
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
  const custom = folder.startsWith('folder:') ? customFolders.find(item => `folder:${item.id}` === folder) ?? null : null
  useEffect(() => { void loadChatFolders(accountUid).catch(() => {}) }, [accountUid])
  const liveFolders = useDesktop(snapshot => snapshot?.activeAccountUid === accountUid ? snapshot.chatFolders : null)
  useEffect(() => { if (liveFolders) receiveChatFolders(accountUid, liveFolders) }, [accountUid, liveFolders])
  useEffect(() => { if (folder.startsWith('folder:') && !custom) controller.setFolder('all') }, [folder, custom])
  const search = useRef<HTMLInputElement>(null), scroll = useRef<HTMLDivElement>(null)

  useEffect(() => { if (searchFocus) { search.current?.focus(); search.current?.select() } }, [searchFocus])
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
  useEffect(() => { reconcileDialogs(dialogs) }, [dialogs])
  useEffect(() => { reconcilePin(accountUid, pinState) }, [accountUid, pinState])
  useEffect(() => { reconcileUnread(accountUid, unreadState) }, [accountUid, unreadState])

  // «저장한 메시지» is not a chat in this list: it lives in the notes screen, where iOS keeps it
  // (ChatListView+Table: the `.memo` row opens the notes hub, never a chat room).
  const savedId = `memo_${accountUid}`
  const listed = useMemo(() => dialogs.filter(dialog => dialog.id !== savedId), [dialogs, savedId])
  const folderCounts = useMemo(() => {
    const counts = new Map<Folder, number>()
    for (const tab of folders) counts.set(tab.id, listed.filter(dialog => !dialog.archived && inFolder(dialog, tab.id) && effectiveUnreadCount(dialog) > 0).length)
    return counts
  }, [listed])
  const customCounts = useMemo(() => new Map(customFolders.map(item => [item.id, listed.filter(dialog => {
    const unread = effectiveUnreadCount(dialog)
    return unread > 0 && folderContains(dialog, item, { uid: accountUid, contacts: contactSet }, unread)
  }).length])), [customFolders, listed, accountUid, contactSet])

  const inquiryRows = useDesktop(snapshot => snapshot?.inquiryRows) ?? noInquiryRows
  useGoneInquiryRows(accountUid, inquiryRows)
  // B503 (iOS MorseNotesListPreview): the notes row's line and time are the first note, read when the list shows, when
  // the notes screen closes, and from the notes list itself while it is open on its first page; kept on this device.
  const notes = useNotesRowState(accountUid)
  const notesPage = useDesktop(snapshot => snapshot?.activeAccountUid === accountUid && snapshot.spaceNotes?.status === 'ready' && snapshot.spaceNotes.page.number === 1 ? snapshot.spaceNotes.rows : null)
  useEffect(() => { if (notesPage) learnNotesPreview(accountUid, notesListPreview(notesPage)) }, [accountUid, notesPage])
  const section = useUi(state => state.section)
  useEffect(() => { if (section !== 'notes') refreshNotesPreview(accountUid) }, [accountUid, section])
  const rowState = useInquiryRowStates(accountUid)
  // B482: the chat list's story row, the archive's row of hidden stories and the archive line read one answer.
  const storyBar = useStoryBar(accountUid)
  const hiddenStories = storyBar.hidden.length
  // B594: the archive's line, for the row here and for the main menu's item once it is moved there.
  const archive = archiveLine(listed, inquiryRows, rowState, hiddenStories)
  const inMainMenu = useArchiveInMainMenu(accountUid)
  useEffect(() => { publishArchiveLine(accountUid, archive) }, [accountUid, archive?.count, archive?.unread, archive === null]) // eslint-disable-line react-hooks/exhaustive-deps
  const { rows, pinnedRange } = useMemo<{ rows: Row[]; pinnedRange: PinnedRange | null }>(() => {
    const needle = searchFold(query)
    const matches = (title: string): boolean => !needle || searchFold(title).includes(needle)
    // ⑥: a 1:1 row is found by its person's own name and Morse ID too (peerSearchWords).
    const contactsByUid = new Map(contactItems.map(item => [item.uid, item]))
    const directContact = (dialog: DialogSummary) => dialog.kind === 'direct' && needle ? contactsByUid.get(dialog.participantUids.find(uid => uid !== accountUid) ?? '') : undefined
    const result: Row[] = []
    if (!archived && !needle && folder === 'all') {
      // B482: hidden stories alone keep the archive line, as Telegram's archive shows its stories row (TA :12336-12345).
      // B594: moved to the main menu, it is no row at all — a new archived message changes only the menu's number
      // (tdesktop dialogs_inner_widget.cpp:666-678 skips the archive with no unread condition).
      if (archive && !inMainMenu) result.push({ kind: 'archive', count: archive.count, unread: archive.unread })
      for (const item of pending) result.push({ kind: 'pending', pending: item })
    } else if (needle && !archived) for (const item of pending) if (matches(item.displayName)) result.push({ kind: 'pending', pending: item })
    const context = { uid: accountUid, contacts: contactSet }, inCustom = custom && !archived && !needle ? custom : null
    const pinnedChats: Row[] = [], timedChats: Row[] = [], listedPeers = new Set<string>()
    // iOS shouldHideChannelDiscussionOnMainList: my own channel's discussion room is not a row of its own —
    // the channel's row stands for it, and carries what it has to say.
    const discussions: DiscussionFold[] = []
    for (const dialog of listed) {
      const owned = archived ? '' : ownedChannelDiscussion(dialog, accountUid)
      if (owned) {
        if (!dialog.archived) discussions.push({ channelId: owned, title: dialog.title, preview: dialog.preview,
          at: positionTime(dialog.top), ...(dialog.topCleared ? { cleared: true as const } : {}), unread: effectiveUnreadCount(dialog) })
        continue
      }
      if (!peerSearchWords(dialog.title, directContact(dialog)).some(matches)) continue
      if (inCustom) { if (!folderContains(dialog, inCustom, context, effectiveUnreadCount(dialog))) continue }
      else if (!needle && (dialog.archived !== archived || !inFolder(dialog, folder))) continue
      ;(!inCustom && dialogFlags(dialog).pinned ? pinnedChats : timedChats).push({ kind: 'dialog', dialog })
    }
    // B503: the notes row (MorseDialogRow.memo) stands with the pinned rows while pinned — its default — and among the
    // chats by its newest note once unpinned (MorseChatListDialogProvider makeMemoItem / sortDialogItems :516-528). It is
    // shown where iOS shows it: the whole list, not a folder, the archive or a search.
    const notesRows: Row[] = []
    if (!archived && !needle && folder === 'all') (notes.pinned ? pinnedChats : notesRows).push({ kind: 'notes' })
    // ChatListView keeps inquiry rooms beside the chats and orders them together by latest message. They
    // belong to no folder, and what this device made of them — pinned, muted, marked unread, put away —
    // is kept here (inquiry-row-state), as iOS keeps it in UserDefaults.
    const inquiries: Row[] = !inCustom ? foldOwnedDiscussions(inquiryRows, discussions).flatMap(row => {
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
    const pinRankOf = (row: Row): number => row.kind === 'dialog' ? pinRank(row.dialog) : row.kind === 'inquiry' ? rowState(row.inquiry.id).pinnedAt
      : row.kind === 'notes' ? notes.pinnedAt : 0
    pinnedChats.sort((a, b) => { const x = pinRankOf(a), y = pinRankOf(b); return x === y ? 0 : x > y ? -1 : 1 })
    let pinnedRange: PinnedRange | null = needle ? null : { start: result.length, end: result.length + pinnedChats.length }
    const besideChats = [...inquiries, ...notesRows]
    result.push(...pinnedChats, ...(besideChats.length ? [...timedChats, ...besideChats].sort((a, b) => at(b) - at(a)) : timedChats))
    // B49: searching also finds the people with no row — a 1:1 that left the list (contact or not) and a contact with
    // no 1:1 — after the chats, as Telegram's search shows its contactsNoChatsList (shared/dialog-search.ts).
    if (needle && !archived && !inCustom) {
      for (const dialog of listed) if (dialog.kind === 'direct') for (const uid of dialog.participantUids) if (uid !== accountUid) listedPeers.add(uid)
      const people = peopleWithoutRows({ matches, listedPeers, pendingPeers: new Set(pending.map(item => item.peerUid)), unlisted: unlistedDirects,
        contacts: contactItems.map(item => ({ uid: item.uid, name: item.displayName, originalName: item.originalName, userId: item.userId, official: item.official })), self: accountUid })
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
  }, [listed, pending, inquiryRows, rowState, query, folder, archived, overridesVersion, custom, contactSet, accountUid, unlistedDirects, contactItems, archive?.count, archive?.unread, inMainMenu, notes])

  // B49: a person found without a row opens as their 1:1 — the room that left the list, else a new chat with the contact.
  async function openPerson(person: NoChatPerson): Promise<void> {
    if (!person.chatId) { await openContactChat(accountUid, person.uid); return }
    try { controller.openChat(await window.morse.openUnlistedDirect(accountUid, person.chatId)) }
    catch (reason) { controller.toast(errorText(reason, tr('대화를 열지 못했습니다.')), 'error') }
  }
  // B502: the pinned rows are dragged into a new order (pinned-reorder.ts); the order is saved once, when let go — in a
  // folder of mine as its pinned list, elsewhere as the pins' ranks (chats) and pinnedAt (inquiry rows), top first.
  const pinned = pinnedRange && pinnedRange.end - pinnedRange.start >= 2 ? rows.slice(pinnedRange.start, pinnedRange.end) : []
  // A folder's pinned list is the folder's own; elsewhere each chat's pin is written, which a secret chat or a pin not yet
  // settled cannot take.
  const inFolderPins = Boolean(custom && !archived)
  const draggable = !query && status === 'ready' && pinned.every(row => row.kind !== 'dialog' || inFolderPins || (row.dialog.kind !== 'secret' && !pinUnsettled(row.dialog)))
  function dropPinned(from: number, to: number): void {
    if (!pinnedRange) return
    const next = moved(rows.slice(pinnedRange.start, pinnedRange.end), from - pinnedRange.start, to - pinnedRange.start)
    if (custom && inFolderPins) {
      const ids = next.flatMap(row => row.kind === 'dialog' ? [row.dialog.id] : [])
      void saveChatFolder(accountUid, { ...custom, pinnedChatIds: [...ids, ...custom.pinnedChatIds.filter(id => !ids.includes(id))] }, false)
      return
    }
    const ranks = droppedRanks(next.map(row => row.kind === 'dialog' ? pinRank(row.dialog) : row.kind === 'inquiry' ? rowState(row.inquiry.id).pinnedAt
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
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroll.current, estimateSize: () => rowHeight, overscan: 10, paddingEnd: connectionBarRoom, scrollPaddingEnd: connectionBarRoom, getItemKey: index => rowKey(rows[index]!) })

  // iOS gives an inquiry row the same swipe actions a chat row has, all kept on the device that set them
  // (ChatListView+Table.inquirySwipeContext → ChatListLocalStateStore); a desktop keeps them behind the
  // right button. Deleting is the one that is not local: the room is a single document both sides read.
  function openInquiryMenu(inquiry: InquiryRow, point: { x: number; y: number }): void {
    const local = inquiryRowState(accountUid, inquiry.id)
    const unread = inquiry.unread > 0 || local.unread
    const set = (patch: Partial<typeof local>): void => setInquiryRowState(accountUid, inquiry.id, patch)
    popupMenu.open(point, [
      // B521: with unread messages, «읽음으로 표시» reads them to the newest (TA markAsRead), not only this device's mark.
      { label: unread ? tr('읽음으로 표시') : tr('읽지 않음으로 표시'), icon: unread ? <MailOpen size={18} /> : <Mail size={18} />,
        onSelect: () => { set({ unread: !unread }); if (unread && inquiry.unread > 0) void readInquiryRow(inquiry) } },
      { label: local.pinned ? tr('고정 해제') : tr('고정'), icon: local.pinned ? <PinOff size={18} /> : <Pin size={18} />, onSelect: () => set({ pinned: !local.pinned }) },
      { label: local.muted ? tr('알림 켜기') : tr('알림 끄기'), icon: local.muted ? <Bell size={18} /> : <BellOff size={18} />, onSelect: () => set({ muted: !local.muted }) },
      { label: local.archived ? tr('보관 취소') : tr('보관'), icon: local.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />, onSelect: () => set({ archived: !local.archived }) },
      // A folder stands for every room of that channel and for its discussion room; only a room is a room.
      inquiry.inquiryId ? 'separator' : null,
      inquiry.inquiryId ? { label: tr('문의 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void removeInquiry(inquiry) } } : null
    ])
  }
  async function readInquiryRow(inquiry: InquiryRow): Promise<void> {
    try { await trackWrite(window.morse.readInquiryRow(accountUid, inquiry.id)) }
    catch (reason) { controller.toast(errorText(reason, tr('읽음 요청과 연결 상태를 확인해 주세요.')), 'error') }
  }
  async function removeInquiry(inquiry: InquiryRow): Promise<void> {
    if (!inquiry.inquiryId) return
    await deleteInquiryRoom(accountUid, inquiry.inquiryId, inquiry.title)
  }

  // B594: the archive row's menu has tdesktop's «Move to main menu» (window_peer_menu.cpp:2059-2076) — the one item of it
  // this build takes; the toast tells the way back, as tdesktop's does (lng_context_archive_to_menu_info).
  function openArchiveMenu(point: { x: number; y: number }): void {
    popupMenu.open(point, [
      { label: tr('메인 메뉴로 옮기기'), icon: <Menu size={18} />, onSelect: () => {
        if (!setArchiveInMainMenu(accountUid, true)) { controller.toast(tr('설정을 저장하지 못했습니다.'), 'error'); return }
        controller.toast(tr('보관함을 메인 메뉴로 옮겼습니다. 메뉴의 보관함을 오른쪽 클릭하면 채팅 목록으로 되돌릴 수 있습니다.'))
      } }
    ])
  }
  // B503: the notes row's menu, as Telegram's Saved Messages row has one (tdesktop Filler::fillContextMenuActions,
  // window_peer_menu.cpp:1906-; addTogglePin :544-): open it, pin or unpin it — never archive it (CanArchive :4674-4676).
  function openNotesMenu(point: { x: number; y: number }): void {
    const pinnedNow = notesRowState(accountUid).pinned
    popupMenu.open(point, [
      { label: tr('노트 열기'), icon: <StickyNote size={18} />, onSelect: () => controller.showNotes() },
      { label: pinnedNow ? tr('고정 해제') : tr('고정'), icon: pinnedNow ? <PinOff size={18} /> : <Pin size={18} />, onSelect: () => setNotesPinned(accountUid, !pinnedNow) }
    ])
  }
  function openMenu(dialog: DialogSummary, point: { x: number; y: number }): void {
    const flags = dialogFlags(dialog), secret = dialog.kind === 'secret'
    const unread = flags.unread > 0 || flags.marked
    popupMenu.open(point, [
      custom ? { label: custom.pinnedChatIds.includes(dialog.id) ? tr('폴더 고정 해제') : tr('폴더에 고정'), icon: custom.pinnedChatIds.includes(dialog.id) ? <PinOff size={18} /> : <Pin size={18} />, onSelect: () => { void toggleChatPinnedInFolder(accountUid, custom, dialog.id) } }
        : { label: flags.pinned ? tr('고정 해제') : tr('고정'), icon: flags.pinned ? <PinOff size={18} /> : <Pin size={18} />, disabled: secret || status !== 'ready', onSelect: () => { void setPinned(accountUid, dialog, !flags.pinned) } },
      { label: unread ? tr('읽음으로 표시') : tr('읽지 않음으로 표시'), icon: unread ? <MailOpen size={18} /> : <Mail size={18} />, disabled: secret || status !== 'ready', onSelect: () => { void setUnread(accountUid, dialog, !unread) } },
      // Telegram's «Mute» / «Archive», kept on this device only.
      { label: dialog.muted ? tr('알림 켜기') : tr('알림 끄기'), icon: dialog.muted ? <Bell size={18} /> : <BellOff size={18} />, disabled: status !== 'ready', onSelect: () => { void setChatFlag(accountUid, dialog.id, { muted: !dialog.muted }) } },
      // B154 §2-4: the official notice chat is never archived (Telegram DialogsActivity:9786).
      dialog.service ? null : { label: dialog.archived ? tr('보관 해제') : tr('보관'), icon: dialog.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />, disabled: status !== 'ready', onSelect: () => { void setChatFlag(accountUid, dialog.id, { archived: !dialog.archived }) } },
      'separator',
      // backlog #255: a secret chat stays out of the account's server folders.
      { label: tr('폴더에 추가'), icon: <FolderPlus size={18} />, disabled: dialog.kind === 'secret', onSelect: () => showFolderPickerBox(accountUid, dialog.id) },
      // Telegram's row menu keeps clearing the history and deleting the chat apart.
      status === 'ready' && !dialog.id.startsWith('memo_') ? 'separator' : null,
      status === 'ready' && !secret && !dialog.id.startsWith('memo_')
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
        controller.showLayer(close => <ChatDeleteBox close={close} title={tr('그룹에서 나가기')} selfLabel={tr('그룹 나가기')}
          text={tr('나가면 이 그룹의 새 메시지를 받지 않고 목록에서 사라져요. 모두에게서 지우면 참여자 모두의 목록과 기록에서 사라지고 되돌릴 수 없어요.')}
          onChoose={forEveryone => { void (forEveryone ? runDelete(dialog, true) : leaveGroupRoom(dialog)) }} />)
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
      controller.showLayer(close => <ChatDeleteBox close={close} onChoose={forEveryone => { void runDelete(dialog, forEveryone) }} />)
      return
    }
    if (!await confirmBox({ title: tr('대화 삭제'), confirm: tr('나에게만 삭제'), danger: true,
      text: tr('이 대화와 기록을 이 기기에서만 지웁니다. 새 메시지가 오면 그 메시지부터 다시 보여요.') })) return
    await runDelete(dialog, false)
  }
  // The group profile's own leave, reached from the list as Telegram's removal reaches it.
  async function leaveGroupRoom(dialog: DialogSummary): Promise<void> {
    const participantCount = dialog.participantUids.length, owner = dialog.createdBy === accountUid
    const text = participantCount === 1 ? tr('혼자 참여 중입니다. 나가면 아무도 남지 않아 참여자 추가로 다시 들어올 수 없습니다. 그룹과 메시지는 삭제되지 않습니다.')
      : owner ? tr('방장으로 참여 중입니다. 다른 참여자가 남아 있으면 서버의 참여자 순서에 따라 방장이 자동으로 넘어갑니다.')
      : tr('그룹에서 나가면 새 메시지를 받을 수 없습니다.')
    if (!await confirmBox({ title: tr('{0}에서 나가기', [dialog.title]), text, confirm: tr('나가기'), danger: true })) return
    if (ui().chatId === dialog.id) controller.closeChat()
    try {
      const result = await trackWrite(window.morse.leaveGroup(accountUid,
        { id: crypto.randomUUID(), chatId: dialog.id, version: dialog.version, title: dialog.title, owner, participantCount }))
      controller.toast(result === 'done' ? tr('그룹에서 나갔습니다.')
        : tr('나가기 결과를 아직 확인하지 못했습니다. 잠시 후 대화 목록을 확인해 주세요.'))
    } catch (reason) { controller.toast(errorText(reason, tr('그룹에서 나가지 못했습니다.')), 'error') }
  }
  async function runDelete(dialog: DialogSummary, forEveryone: boolean): Promise<void> {
    // tdesktop DeleteMessagesBox::deleteAndClear: Core::App().closeChatFromWindows(peer), then deleteConversation.
    if (ui().chatId === dialog.id) controller.closeChat()
    try {
      const result = await trackWrite(window.morse.deleteChat(accountUid, dialog.id, forEveryone))
      controller.toast(result === 'unconfirmed' ? tr('삭제 결과를 확인하고 있습니다. 잠시 후 대화 목록을 확인해 주세요.')
        : forEveryone ? tr('대화를 삭제했습니다.') : tr('대화를 목록에서 지웠습니다.'))
    } catch (reason) { controller.toast(errorText(reason, tr('대화를 삭제하지 못했습니다.')), 'error') }
  }
  // B327: «나에게만» (every device of this account) or «모두에게» (clear-history-box.tsx).
  function clearHistory(dialog: DialogSummary): void { showClearHistoryBox(accountUid, dialog) }

  // Folder tab menu: edit or delete a Morse folder, add one, or open the folder list.
  function folderMenu(item: ChatFolder | null, point: { x: number; y: number }): void {
    popupMenu.open(point, [
      item && { label: tr('폴더 편집'), icon: <Pencil size={18} />, onSelect: () => showFolderEditBox(accountUid, item) },
      item && { label: tr('폴더 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void removeChatFolder(accountUid, item) } },
      item && 'separator',
      { label: tr('폴더 추가'), icon: <FolderPlus size={18} />, onSelect: () => showFolderEditBox(accountUid, null) },
      { label: tr('폴더 재정렬'), icon: <ArrowUpDown size={18} />, onSelect: () => showFoldersBox(accountUid) }
    ])
  }

  function keyboard(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const current = (event.target as HTMLElement).closest<HTMLElement>('[data-row]')
    const index = current ? Number(current.dataset.row) : -1
    const next = Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
    if (!rows.length) return
    event.preventDefault()
    virtual.scrollToIndex(next)
    requestAnimationFrame(() => scroll.current?.querySelector<HTMLElement>(`[data-row="${next}"]`)?.focus())
  }

  const connectionLabel = linkLabel(shownConnection)
  return <div className="dialogs" aria-label={tr('대화 목록')}>
    <div className="top-bar">
      <button className="icon-button" aria-label={tr('메뉴 열기')} onClick={() => controller.setMainMenu(true)}><Menu size={22} /></button>
      <label className="search-field">
        <Search size={17} />
        <input ref={search} value={query} placeholder={tr('검색')} aria-label={tr('대화 검색')} maxLength={200} data-region-focus
          onChange={event => controller.setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'ArrowDown') { event.preventDefault(); scroll.current?.querySelector<HTMLElement>('[data-row="0"]')?.focus() }
            else if (event.key === 'Enter' && rows[0]) { const row = rows[0]; if (row.kind === 'dialog') controller.openChat(row.dialog.id); else if (row.kind === 'pending') controller.openChat(row.pending.chatId); else if (row.kind === 'person') void openPerson(row.person) }
          }} />
        {query && <button className="icon-button small" aria-label={tr('검색어 지우기')} onClick={() => { controller.setQuery(''); search.current?.focus() }}><X size={16} /></button>}
      </label>
      {lockEnabled && !query && <button className="icon-button" aria-label={tr('앱 잠그기')} title={tr('앱 잠그기')} onClick={() => { void window.morse.appLock.lock() }}><Lock size={20} /></button>}
    </div>
    {!query && !archived && <StoriesRow bar={storyBar} />}
    {!query && archived && <StoriesRow bar={storyBar} kind="archive" />}
    {!query && !archived && <div className="dialogs-folders" role="tablist" aria-label={tr('대화 폴더')}>
      {folders.map(tab => <button key={tab.id} role="tab" type="button" className="dialogs-folder" aria-selected={folder === tab.id} onClick={() => controller.setFolder(tab.id)}
        onContextMenu={event => { event.preventDefault(); folderMenu(null, pointFor(event, event.currentTarget)) }}>
        {tab.label}{(folderCounts.get(tab.id) ?? 0) > 0 && <span className="count">{folderCounts.get(tab.id)}</span>}
      </button>)}
      {customFolders.map(item => <button key={item.id} role="tab" type="button" className="dialogs-folder" aria-selected={folder === `folder:${item.id}`} onClick={() => controller.setFolder(`folder:${item.id}`)}
        onContextMenu={event => { event.preventDefault(); folderMenu(item, pointFor(event, event.currentTarget)) }}>
        <span className="dialogs-folder-name ellipsis">{folderTitle(item)}</span>{(customCounts.get(item.id) ?? 0) > 0 && <span className="count">{customCounts.get(item.id)}</span>}
      </button>)}
    </div>}
    {archived && !query && <div className="dialogs-subheader"><button className="icon-button small" aria-label={tr('대화 목록으로')} onClick={() => controller.setArchived(false)}><ArrowLeft size={18} /></button>{tr('보관함')}</div>}
    <div ref={scroll} className="dialogs-scroll" onKeyDown={keyboard}>
      {status !== 'ready' && !rows.length ? <div className="dialogs-empty" role="status">
        {status === 'loading' ? <Spinner size={22} /> : <><p>{message || tr('대화 목록을 불러오지 못했습니다.')}</p><button className="button secondary" onClick={() => { void window.morse.refreshDialogs(accountUid).catch(() => {}) }}>{tr('다시 불러오기')}</button></>}
      </div> : !rows.length ? <div className="dialogs-empty">{query ? <p>{tr('‘{0}’에 맞는 대화가 없습니다.', [query])}</p> : <><strong>{folder === 'all' ? tr('아직 대화가 없습니다') : tr('이 폴더에 대화가 없습니다')}</strong></>}</div>
        : <div className={`dialogs-virtual${drag ? ' reordering' : ''}`} style={{ height: virtual.getTotalSize() }} onPointerDown={onPointerDown}>
          {virtual.getVirtualItems().map(item => {
            const row = rows[item.index]!, style: CSSProperties = rowStyle(item.index, item.start)
            if (row.kind === 'dialog') return <DialogRow key={item.key} dialog={row.dialog} active={row.dialog.id === selected} style={style} index={item.index} flags={dialogFlags(row.dialog)} onMenu={openMenu} />
            // A subscriber row opens its room; an owner row opens that channel's inquiry list.
            if (row.kind === 'inquiry') return <InquiryDialogRow key={item.key} accountUid={accountUid} inquiry={row.inquiry} style={style} index={item.index} onMenu={openInquiryMenu} />
            if (row.kind === 'pending') return <button key={item.key} type="button" className={`dialog-row${row.pending.chatId === selected ? ' active' : ''}`} style={style} data-row={item.index} onClick={() => controller.openChat(row.pending.chatId)}>
              <PeerAvatar id={row.pending.chatId} name={row.pending.displayName} image={row.pending.avatar ?? null} surface="dialogs" />
              <span className="dialog-row-body">
                <span className="dialog-row-line"><span className="dialog-row-name ellipsis">{row.pending.displayName}</span>{row.pending.official && <OfficialMark kind={row.pending.official} className="dialog-row-official" />}</span>
                <span className="dialog-row-line"><span className="dialog-row-preview ellipsis">{tr('새 대화 · 첫 메시지를 보내면 시작됩니다')}</span></span>
              </span>
            </button>
            if (row.kind === 'person') return <button key={item.key} type="button" className="dialog-row" style={style} data-row={item.index} onClick={() => { void openPerson(row.person) }}>
              <Avatar name={row.person.title || '?'} size={46} />
              <span className="dialog-row-body">
                <span className="dialog-row-line"><span className="dialog-row-name ellipsis">{row.person.title}</span>{row.person.official && <OfficialMark kind={row.person.official} className="dialog-row-official" />}</span>
                <span className="dialog-row-line"><span className="dialog-row-preview ellipsis">{row.person.chatId ? tr('지난 대화 · 다시 열기') : tr('연락처 · 대화 없음')}</span></span>
              </span>
            </button>
            if (row.kind === 'notes') return <button key={item.key} type="button" className="dialog-row" style={style} data-row={item.index} onClick={() => controller.showNotes()}
              onContextMenu={event => { event.preventDefault(); openNotesMenu(pointFor(event, event.currentTarget)) }}
              onKeyDown={event => { if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') { event.preventDefault(); openNotesMenu(pointFor(null, event.currentTarget)) } }}>
              <span className="avatar avatar-notes" style={{ width: 46, height: 46 }}><StickyNote size={22} /></span>
              <span className="dialog-row-body">
                <span className="dialog-row-line"><span className="dialog-row-name ellipsis">{tr('노트')}</span>{notes.at !== null && <span className="dialog-row-time">{dialogTime(notes.at)}</span>}</span>
                <span className="dialog-row-line"><span className="dialog-row-preview ellipsis">{notes.line || tr('나만 볼 수 있어요')}</span>
                  {notes.pinned && <Pin size={14} className="dialog-row-status" aria-label={tr('고정됨')} />}</span>
              </span>
            </button>
            return <button key={item.key} type="button" className="dialog-row" style={style} data-row={item.index} onClick={() => controller.setArchived(true)}
              onContextMenu={event => { event.preventDefault(); openArchiveMenu(pointFor(event, event.currentTarget)) }}
              onKeyDown={event => { if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') { event.preventDefault(); openArchiveMenu(pointFor(null, event.currentTarget)) } }}>
              <span className="avatar avatar-archive" style={{ width: 46, height: 46 }}><Archive size={22} /></span>
              <span className="dialog-row-body">
                <span className="dialog-row-line"><span className="dialog-row-name ellipsis">{tr('보관함')}</span></span>
                <span className="dialog-row-line"><span className="dialog-row-preview ellipsis">{tr('대화 {0}개', [row.count])}</span>{row.unread > 0 && <span className="dialog-row-badge muted">{row.unread}</span>}</span>
              </span>
            </button>
          })}
        </div>}
    </div>
    <ConnectionBar label={connectionLabel} />
  </div>
}

