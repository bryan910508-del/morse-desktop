// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { PeerStoryRing, usePeerStoryEntry } from '../stories/peer-story-ring'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type WheelEvent as ReactWheelEvent } from 'react'
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual'
import { Heart, ArrowDown, ArrowLeft, Check, ChevronDown, Copy, Download, FolderOpen, EllipsisVertical, File as FileIcon, Flag, Forward, Images, Info, Link, Pencil, Pin, PinOff, Reply, RotateCcw, Search, Star, StarOff, Timer, Trash2, X } from 'lucide-react'
import { fileReady, fileLoading } from './file-states'
import type { ChatMessage, DialogSummary, HistorySnapshot, MessagePosition } from '../../../shared/model'
import { historyClosing } from './history-closing'
import { messageContent } from '../../../shared/message-content'
import { deliveryFailed, type LocalOutgoing, type OutgoingSnapshot } from '../../../shared/delivery'
import type { ReplyDraftSnapshot } from '../../../shared/reply-draft'
import type { MessageActionsSnapshot } from '../../../shared/message-actions'
import type { ChatBackgroundRecord } from '../../../shared/chat-background'
import type { AttachmentDropMode } from '../../../shared/uploads'
import { defaultChatBackground } from '../../../shared/chat-background'
import { positionMilliseconds } from '../../../shared/model'
import { noReadPosition, readCovers, readCursor, type ReadCursor } from '../../../shared/read-receipts'
import { entryInTopic, entryPageArrived, focusMoved, messageEntry, unreadCandidate, unreadEntry, unreadHidden } from '../../../shared/unread-entry'
import { placeOnScreen, placeToOpen, type LeftPlace } from '../../../shared/left-place'
import { canForwardMessage, forwardedCopy } from '../../../shared/forward'
import { canReply } from '../../../shared/reply-draft'
import { maxPhotoSelection } from '../../../shared/uploads'
import { desktop, dialogById, useDesktop, useDesktopEvent } from '../app/store'
import { savedToast } from '../app/saved-toast'
// gaps-4 #14: who has read one's own group message.
import { furthestReads, messageReaders, readByShown, unreadCounted, unreadTally } from '../../../shared/read-by'
import { controller, ui, useUi } from '../app/ui'
import { entryNoteFor } from '../app/entry-note'
import { keepView, staysDrawn, takeKeptView } from './kept-views'
// A room's first page when something is unread: main's pageSize (firestore-values.ts), the newest 80 messages.
const pageSize = 80
import { rowInPlace, settleDone } from './settle'
import { errorText, sameDay, savedFromTime, serviceDate, unreadCounterText, withUnread } from '../app/format'
import { copyText } from '../app/clipboard'
import { selectedMessagesText } from '../../../shared/message-copy'
import { shownWords } from '../../../shared/event-date'
import { selectUpTo, selectionActions, selectionBarButtons, selectionBarShown, selectionMenuRows, toggleSelection } from '../../../shared/message-selection'
import { messageMenu, type MessageMenuRows } from '../../../shared/message-menu-order'
import { SelectionBar } from './selection-bar'
import { canDelete, deletionChoices, vanishedFromHistory, type DeletionChoices } from '../../../shared/message-deletion'
import { copyImage } from '../app/copy-image'
import { hasFiles } from '../app/drop'
import { flushDrafts, trackWrite } from '../app/drafts'
import { clearsHistory, showClearHistoryBox } from '../dialogs/clear-history-box'
import { useShortcut } from '../app/shortcuts'
import { letterKey } from '../../../shared/shortcuts'
import { Avatar, PeerAvatar } from '../ui/avatar'
import { Spinner } from '../ui/controls'
import { Box, confirmBox } from '../ui/layers'
import { DeleteChoice } from '../ui/delete-choice'
import { popupMenu, pointFor, type MenuEntry } from '../ui/popup-menu'
import { OfficialMark } from '../ui/official-mark'
import { SecretLock } from '../ui/secret-lock'
import { showReportBox } from '../boxes/report-box'
import { showShareBox } from '../boxes/share-box'
// P2 gaps-4 #6: «여기까지 선택».
import { CheckCheck, CircleStop, Undo2 } from 'lucide-react'
import { showSendFilesBox, pickFiles } from '../boxes/send-files-box'
import { ReplyReturns } from './reply-returns'
import { showMediaViewer } from '../media/media-viewer'
import { BackgroundSurface } from './background'
import { ThemeMotion, useOwnSends } from './theme-motion'
import { chatThemeVariables } from '../../../shared/chat-themes'
import { showChatBackgroundBox } from '../boxes/chat-background-box'
import { showChatAutoDeleteBox } from '../boxes/auto-delete-box'
import { canChangeAutoDelete } from '../../../shared/chat-auto-delete'
import { Compose, keepEditWords } from './compose'
import { autoDeleteTinyText } from '../dialogs/list-reach'
import { askLeftEdit, leftEditStep, type LeftEdit } from './left-edit'
import { PlaybackBar, setVoicePlaylist } from './playback-bar'
import { showDateJumpBox } from './date-jump-box'
import { CategoryBar } from './category-bar'
import { inCategory } from '../../../shared/forum'
import { MessageView, ReadMark, type MessageLayout, type MessageMenuTarget } from './message'
import { localChatMessage } from './local-media'
import { messageUnread } from './unread-count'
import { isPressedItem, stillPressed, withPressed, type PressedSend } from './pressed-sends'
import { appendedCount, reveal, revealAllowed } from './item-reveal'
import { deleteMessage, overlayMessage, reconcileActions, reconcileMessages, toggleReaction, useMessageOverlay, votePoll } from './message-overlay'
import { useVisibleRead, visibleReadEnabled } from './visible-read'
import { useScrollDate } from './scroll-date'
import { followsBottom, keepBottomOnResize, keepsBottomOnChange } from './keep-bottom'
import { observeLiveOffset } from '../ui/live-offset'
import { autoTranslate, learnTranslationGates, translationMenuEntry, translateOtherEntry, useAutoTranslateTurn, useTextsTurn } from '../app/translations'
import { shownTranscript, voiceTranscriptMenuEntry } from './voice-transcripts'
import { stickerFavouriteNow } from './sticker-favourite'
import { tellFavourite } from './sticker-actions'
import { useGroupOnline, usePresence } from '../app/presence'
import { useTyping } from '../app/typing'
import { PinnedBar, togglePin } from './pinned-bar'
import { createPinFollow } from './pin-follow'
import { canPinForAll } from '../../../shared/pin-permission'
import { pinnedMessageIds } from '../../../shared/pinned-messages'
import { linkLabel, useShownConnection } from '../app/connection'
import { tr } from '../../../shared/i18n'
import { pageRetryWait } from './page-retry'
import { blockedPeerOf } from '../../../shared/account-tools'
import { reactedCount, showAllReactionPeople, withdrawnIn } from './reaction-people'
import { UserAvatar } from '../ui/user-avatar'
import { dropsOnlyFiles } from './drop-kind'
import { useBlockedUids } from '../app/blocked-users'
import { menuTranslatable, translationAvailable } from '../../../shared/translation'
import { expandedReactions, quickFirstStrip, readRecentReactions, recordReaction } from './recent-reactions'
import { EmojiSearchField, useEmojiSearch } from './entity-panel'
import { currentQuickReaction, quickReactionNow } from '../app/quick-reaction'
import { doubleClickIntent, type DoubleClickAction } from '../../../shared/reaction-settings'
import emojiList from './emoji-data.json'
import { chatRestrictedNotice } from '../../../shared/sanctions'
import { PeerBar } from './peer-bar'
import { SwipeBack, SwipeReply, useSwipe } from './use-swipe'
import { useDragSelect, type DragPreview } from './use-drag-select'
import { swipeAllowed } from './swipe-gesture'
import { historyEntries, type Entry } from './history-entries'
import { replyStep } from '../../../shared/reply-step'
import { attachKey, typesIntoComposer } from '../../../shared/compose-reach'
import { messageReportAllowed } from '../../../shared/reports'
import { setChatFlag } from '../app/chat-flags'
import { discussionOwner, groupStatusText } from '../../../shared/presence'
import { chatFlagMenu } from '../dialogs/chat-flag-menu'
import { SelfAvatar, SelfName, savedChatId, useOwnFace } from '../app/self-row'
import { MediaStripFeed } from '../../../shared/media-strip'
import { accountBadgeState, backBadgeText } from '../../../shared/app-badge'
import { provideTopDate } from './top-date'
import { TopicTurn } from './topic-turn'
import { withNotifyKinds } from '../../../shared/notify-kinds'
import { lastKinds } from '../app/notify-kinds'
import { countedDialogs } from '../../../shared/channel-inquiries'
import { inquiryRowState } from '../dialogs/inquiry-row-state'

const noPeople: string[] = []

// How near its top (px) a window asks for the page above.
const olderWithin = 400
const initialHistory: HistorySnapshot = { revision: -1, messages: [], before: null, hasMore: false, status: 'loading', message: '', newerAvailable: false }
const initialOutgoing: OutgoingSnapshot = { revision: -1, items: [], canCompose: false, message: '' }
const noReply: ReplyDraftSnapshot = { revision: -1, selection: null, status: 'none', preview: null }
// history_view_element.cpp kAttachMessageToPreviousSecondsDelta.
const attachWindowMs = 900 * 1000
// #5-D: how long an unread entry whose read around met no network waits, drawing nothing, before the tail (B534 · B606).
const unreadHoldMs = 15000


// B113: nothing in the official notice chat changes from here — no reaction, edit or delete for everyone (the server's).
function canMutate(message: ChatMessage, dialog: DialogSummary | null): boolean {
  return Boolean(dialog && dialog.kind !== 'secret' && !dialog.service && message.version && !message.encrypted && !message.system && !message.alone && message.serverConfirmed &&
    (dialog.historyAccess === undefined || dialog.historyAccess === 'ready'))
}
// «Delete for everyone» (A1 §3-6, Telegram's supergroup rule, telegram-refs R-1/R-2): in a channel's discussion room
// only the channel's owner or a canDeleteMessages admin removes someone else's message; anyone their own. Other rooms
// keep their rule.
// B327b: «모두에게» and «나에게만» by the room's rule (shared/message-deletion.ts — none for me in a discussion room or a
// secret chat).
function messageDeletion(message: ChatMessage, dialog: DialogSummary | null, accountUid: string): DeletionChoices {
  if (!dialog) return { everyone: false, me: false }
  return deletionChoices({ kind: dialog.kind, discussion: dialog.discussion, moderates: dialog.moderates, saved: dialog.id === `memo_${accountUid}`, owner: dialog.createdBy === accountUid },
    message.senderId === accountUid, canMutate(message, dialog))
}
// The room's «삭제», wherever it is pressed — the message's menu, the selection, the viewer, and the viewer opened from the room's «미디어» (#804): one
// question, «모두에게» or «나에게만». `chosen`: once an answer is given.
export function messageRemovable(message: ChatMessage, dialog: DialogSummary | null, accountUid: string): boolean {
  return dialog?.service === true || canDelete(messageDeletion(message, dialog, accountUid))
}
export async function askRemoveMessages(accountUid: string, dialog: DialogSummary | null, messages: ChatMessage[], chosen: () => void = () => {}): Promise<void> {
  if (!messages.length || !dialog) return
  const chatId = dialog.id
  // Saved Messages holds one copy and nobody else sees it, so there is nothing to choose between:
  // Telegram's box there offers a plain Delete, and it takes the note off the server. Deleting it
  // only in this window left it on the phone and brought it back on the next install.
  const saved = chatId === `memo_${accountUid}`
  // B154 §2-1: a notice of the official notice chat is deleted with one question — this account is the room's only
  // person, so «for me» and «for everyone» are the same — and goes as a 1:1 delete for everyone.
  if (dialog.service) {
    if (!await confirmBox({ text: messages.length > 1 ? tr('알림 {0}개를 삭제할까요?', [messages.length]) : tr('이 알림을 삭제할까요?'), confirm: tr('삭제'), danger: true })) return
    chosen()
    // A notice the device could not hand over comes back; several are said once.
    void Promise.all(messages.map(message => deleteMessage(accountUid, message, true))).then(done => {
      if (done.includes(false)) controller.toast(done.length > 1 ? tr('알림 일부를 삭제하지 못했습니다.') : tr('알림을 삭제하지 못했습니다.'), 'error')
    })
    return
  }
  const choices = messages.map(message => messageDeletion(message, dialog, accountUid))
  const forEveryone = choices.every(choice => choice.everyone), forMe = choices.every(choice => choice.me)
  // P2 gaps-28 ★ (tdesktop delete_messages_box.cpp:352-358): «모두에게 삭제» says whom it reaches by the room — the other
  // person by name in a 1:1 or secret chat, every member in a group.
  const oneToOne = dialog.kind === 'direct' || dialog.kind === 'secret'
  if (!forEveryone && !forMe) return
  const choice = saved ? (forEveryone && await confirmBox({ title: messages.length > 1 ? tr('메모 {0}개 삭제', [messages.length]) : tr('메모 삭제'),
    text: tr('저장한 메시지에서 지웁니다. 다른 기기에서도 사라져요. 되돌릴 수 없어요.'), confirm: tr('삭제'), danger: true }) ? 'everyone' : null)
    : await chooseDeletion(messages.length, forEveryone, oneToOne, forMe, oneToOne ? dialog.title : undefined)
  if (!choice) return
  chosen()
  // P2 gaps-83 D2 (iOS ChatRoomView.swift:1709-1724): several fail quietly and are said once; one keeps its own words.
  if (choice === 'everyone') {
    if (messages.length === 1) { void deleteMessage(accountUid, messages[0]!); return }
    void Promise.all(messages.map(message => deleteMessage(accountUid, message, true))).then(done => { if (done.includes(false)) controller.toast(tr('메시지를 삭제하지 못했습니다.'), 'error') })
    return
  }
  void trackWrite(window.morse.hideMessages(accountUid, chatId, messages.map(message => message.id))).then(hideAnswered, reason => controller.toast(errorText(reason, tr('메시지를 삭제하지 못했습니다.')), 'error'))
}
function attachable(entry: Entry): boolean {
  return entry.kind === 'local' || (!entry.message.system && !entry.message.encrypted && entry.message.kind !== 'channelPost' && entry.message.kind !== 'unsupported')
}

// The strip a message's menu carries. What was reacted with lately comes first, as Telegram's own strip
// follows the server's recent list and iOS follows its stored one; `mine` are the reactions this account
// has already left on the message, which are not recorded again.
// B285: its last button expands it, in the menu's place, into every reaction this account may leave (ReactionPanel).
export function ReactionStrip({ accountUid, mine = [], onPick }: { accountUid: string; mine?: readonly string[]; onPick(emoji: string): void }) {
  // D12: the account's quick reaction leads it (tdesktop LookupPossibleReactions).
  return <div className="reaction-strip">{quickFirstStrip(currentQuickReaction(accountUid), readRecentReactions(accountUid)).map(emoji =>
    <button key={emoji} type="button" aria-label={tr('{0} 반응', [emoji])}
      onClick={() => { recordReaction(accountUid, emoji, mine.includes(emoji)); onPick(emoji) }}>{emoji}</button>)}
    <button type="button" className="reaction-expand" aria-label={tr('반응 더 보기')}
      onClick={() => popupMenu.expand(<ReactionPanel accountUid={accountUid} mine={mine} onPick={onPick} />)}><ChevronDown size={18} /></button></div>
}
function ReactionPanel({ accountUid, mine, onPick }: { accountUid: string; mine: readonly string[]; onPick(emoji: string): void }) {
  // Read once, so nothing moves under the pointer while it is open (as the emoji panel's recent row, B57).
  const [sections] = useState(() => expandedReactions(readRecentReactions(accountUid), emojiList as string[]))
  const button = (emoji: string, key: string) => <button key={key} type="button" aria-label={tr('{0} 반응', [emoji])} aria-pressed={mine.includes(emoji)}
    onClick={() => { recordReaction(accountUid, emoji, mine.includes(emoji)); onPick(emoji) }}>{emoji}</button>
  // #927 B8 (tdesktop history_view_reactions_selector.cpp:1286 · :1424 @be80088b6; the phones since 12-25): the emoji panel's own search on top.
  const search = useEmojiSearch(() => {})
  useShortcut(201, command => command === 'back' && search.clear())
  return <div className="reaction-panel entity-emoji" role="group" aria-label={tr('반응 더 보기')}>
    <EmojiSearchField search={search} />
    {search.results ? search.results.length ? search.results.map(emoji => button(emoji, `found-${emoji}`)) : <div className="entity-emoji-label entity-emoji-empty">{tr('이모지를 찾지 못했어요')}</div> : <>
    {sections.recent.length > 0 && <><div className="entity-emoji-label">{tr('최근 반응')}</div>{sections.recent.map(emoji => button(emoji, `recent-${emoji}`))}</>}
    <div className="entity-emoji-label">{tr('이모지')}</div>
    {sections.all.map(emoji => button(emoji, emoji))}
    </>}
  </div>
}

const pageRetryMs = 3000
// HistoryWidget: top bar, virtualized history over the chat background, and
// compose controls. Every action reflects immediately in the list.
// P2 gaps-13 #12: a key's step through the history, as a scroll area's arrow key moves it.
const historyKeyStep = 48
export function HistoryWidget({ accountUid, chatId, oneColumn, leftmost }: { accountUid: string; chatId: string; oneColumn: boolean; leftmost: boolean }) {
  const dialog = useDesktop(snapshot => dialogById(snapshot, chatId))
  const platform = useDesktop(snapshot => snapshot?.platform ?? 'unsupported')
  const pending = useDesktop(snapshot => snapshot?.pendingDirects.find(item => item.chatId === chatId) ?? null)
  // The chat list's own state: the header's mute and archive wait for it, as the row's do (chat-flag-menu.tsx).
  const listReady = useDesktop(snapshot => snapshot?.dialogStatus === 'ready')
  const pendingNow = useRef(pending); pendingNow.current = pending
  const connection = useDesktop(snapshot => snapshot?.connection ?? 'offline')
  // The header says «연결 중…» only once the connection has been away a moment, as Telegram's does.
  const shownConnection = useShownConnection()
  const deviceBackground = useDesktop(snapshot => snapshot?.preferences.chatBackground ?? defaultChatBackground)
  const appTheme = useDesktop(snapshot => snapshot?.preferences.chatTheme ?? 'classic')
  const lookMode = useDesktop(snapshot => snapshot?.preferences.theme ?? 'system'), systemDarkLook = useDesktop(snapshot => snapshot?.systemDark ?? true)
  const darkLook = lookMode === 'dark' || lookMode === 'black' || (lookMode === 'system' && systemDarkLook)
  const right = useUi(state => state.right)
  const layerCount = useUi(state => state.layers.length)
  // #294 (가)-1: a room left at its bottom and opened again with nothing new is drawn from what this window kept of it, in
  // the frame it opens (kept-views.ts; tdesktop history_widget.cpp:3564-3568).
  const [seed] = useState(() => takeKeptView(accountUid, chatId, dialog, entryNoteFor(ui().entryMessage, accountUid, chatId)))
  const [history, setHistory] = useState(seed?.history ?? initialHistory)
  const [outgoing, setOutgoing] = useState(initialOutgoing)
  const [reply, setReply] = useState(noReply)
  const [background, setBackground] = useState<ChatBackgroundRecord | null>(null)
  const [editing, setEditing] = useState<ChatMessage | null>(null)
  const [selection, setSelection] = useState<string[] | null>(null)
  const selectionRef = useRef(selection); selectionRef.current = selection
  // B519: the rows a drag over the messages is choosing (or letting go), drawn before the drag ends (use-drag-select.ts).
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null)
  // B543: the message shown highlighted and which highlight it is, so the same message is highlighted again on every jump
  // (tdesktop enqueueMessageHighlight on each showAtMsgId, history_widget.cpp:8455-8466).
  const [highlight, setHighlight] = useState<{ id: string; serial: number } | null>(null)
  const highlightSerial = useRef(0), lastHighlight = useRef({ id: '', at: 0 })
  const highlightMessage = useCallback((id: string) => {
    // One jump can report itself twice (the history's focus, then the jump's answer); that is one highlight.
    const now = performance.now(), last = lastHighlight.current
    if (last.id === id && now - last.at < 400) return
    lastHighlight.current = { id, at: now }
    // Off for a frame first, so a highlight still showing starts over.
    setHighlight(null)
    requestAnimationFrame(() => setHighlight({ id, serial: ++highlightSerial.current }))
  }, [])
  const [away, setAway] = useState(false)
  // P2 gaps 11-27 #8: the ways back after a quote's jump (reply-returns.ts, tdesktop CornerButtons _replyReturns).
  const replyReturns = useRef(new ReplyReturns())
  const [returnId, setReturnId] = useState<string | null>(null)
  useEffect(() => { replyReturns.current.clear(); setReturnId(null) }, [accountUid, chatId])
  const [paging, setPaging] = useState(false)
  const [dragging, setDragging] = useState<AttachmentDropMode | 'none' | null>(null)
  // P2 gaps-18 ★10: a drag with a file that is not a photo or a video offers only «파일로 보내기» (drop-kind.ts).
  const [dropFilesOnly, setDropFilesOnly] = useState(false)
  const overlayRevision = useMessageOverlay()
  const scroll = useRef<HTMLDivElement>(null)
  const revisions = useRef({ history: -1, outgoing: -1, reply: -1, actions: -1 })
  const current = useRef(history)
  const outgoingRef = useRef(outgoing); outgoingRef.current = outgoing
  // B306: texts drawn as the composer empties, until the queue's item or the history's message takes their place.
  const [pressed, setPressed] = useState<readonly PressedSend[]>([])
  // Chat theme motion: the messages this device sends into this chat while it is open (theme-motion.tsx).
  const ownSends = useOwnSends(chatId, outgoing.items, pressed)
  useEffect(() => { setPressed([]) }, [chatId])
  const dialogRef = useRef(dialog); dialogRef.current = dialog
  // D12: what a double click does on this device (tdesktop DoubleClickQuickAction), read when the click comes.
  const doubleClickAction = useRef<DoubleClickAction>('reply'); doubleClickAction.current = useDesktop(snapshot => snapshot?.preferences.doubleClickAction ?? 'reply')
  // Backlog #80: a discussion group of a channel that is not public is left out of screenshots and its words are not copied
  // (shared/copy-protection.ts) — tdesktop's !allowsForwarding() (history_inner_widget.cpp:3913-3915).
  const copyProtected = dialog?.contentProtected === true
  const bottom = useRef(true), pagingRef = useRef(false)
  const pendingScroll = useRef<null | 'bottom' | { key: string; align: 'start' | 'center' } | { key: string; distance: number }>('bottom')
  const anchor = useRef<{ key: string; offset: number } | null>(null)
  const revealKeys = useRef<readonly string[]>([])
  const firstUnread = useRef<string | null | undefined>(undefined)
  // F-MB-003: the room waits for the page around its first unread message; the epoch drops an answer for a room left.
  // B598: a notice's message waits the same way ('message'), as tdesktop draws nothing before the page around it.
  const entryJump = useRef<null | 'unread' | 'message'>(null), entryEpoch = useRef(0)
  // B598 gap 2 (나-4): a notice's message main may still go to once the network is back (entry-wait.ts); the person's own
  // scrolling lets it go, as it lets the first unread go (B533 release).
  const entryWaiting = useRef<{ accountUid: string; chatId: string; kind?: 'unread' | 'failed' | 'message' } | null>(null)
  // B617: reading is held while the «waiting unread» mark is up (the 15 s tail stands in for the wait); every change of the
  // mark goes through waitEntry so the two cannot part.
  const [unreadTailHeld, setUnreadTailHeld] = useState(false)
  // Review 23:4x: 'failed' — an entry that failed for good, stood at the end and holding its reading the same way.
  // Review 00:1x (iOS cross-check D2): 'message' — a room opened by a notice's message that waits for the network (B598
  // gap 2) holds its reading too until the late jump lands, the person's own input or another room (R5 · B610 «덧 6»).
  const waitEntry = (next: { accountUid: string; chatId: string; kind?: 'unread' | 'failed' | 'message' } | null): void => { entryWaiting.current = next; setUnreadTailHeld(next?.kind === 'unread' || next?.kind === 'failed' || next?.kind === 'message') }
  // #5-D: an unread entry whose read around met no network waits with nothing drawn, at most unreadHoldMs; then the tail.
  const unreadHold = useRef<{ settle: () => void; timer: ReturnType<typeof setTimeout> } | null>(null)
  // Self-review 3 M1: main's unread wait is over without a move — the hold ends (the tail, as after unreadHoldMs) and so does
  // the mark holding reading.
  const endUnreadWait = (): void => { const hold = unreadHold.current; if (hold) { clearTimeout(hold.timer); unreadHold.current = null; hold.settle() }; waitEntry(null) }
  // B610-D: the first decision was made on a kept page and placed no divider; the first current page decides once more.
  const keptRecheck = useRef(false)
  // B533 (tdesktop keeps «읽지 않은 메시지» at the top while the history around it is measured, HistoryWidget
  // ShowAtUnreadMsgId → the unread bar's top): the first unread stays at the top as its neighbours are measured, the way
  // a history at its bottom stays there, until the person scrolls.
  const holdStart = useRef<string | null>(null)
  // B184d (left-place.ts): the place this room was left at, asked for as it opens; the place it opened at, held at its
  // distance like the first unread while rows are measured, until the person scrolls; and the place the list shows now,
  // handed over as the room goes (none at its bottom).
  const leftPlace = useRef<LeftPlace | null>(null), holdPlace = useRef<LeftPlace | null>(null), placeNow = useRef<LeftPlace | null>(null)
  const virtualRef = useRef<Virtualizer<HTMLDivElement, Element> | null>(null)
  // backlog #234: what the pinned bar follows (pin-follow.ts) — the message at the visible bottom and the person's scroll down.
  const pinFollow = useMemo(() => createPinFollow(), [])
  const pinInput = useRef({ held: false, at: 0, top: 0 })

  const captureAnchor = (): void => {
    const element = scroll.current, virtual = virtualRef.current
    if (bottom.current) { pendingScroll.current ??= 'bottom'; return }
    if (!element || !virtual || pendingScroll.current) return
    const offset = element.scrollTop, first = virtual.getVirtualItems().find(item => item.end > offset)
    anchor.current = first ? { key: String(first.key), offset: offset - first.start } : null
  }
  // #1167: the newest page was asked for from a page away from it, and is on its way.
  const latestWait = useRef(false)
  const applyHistory = (next: HistorySnapshot): void => {
    if (next.revision <= revisions.current.history) return
    revisions.current.history = next.revision
    const previous = current.current
    if (staysDrawn(previous, next)) return
    // Self-review 3 M1: main's wait for this unread entry ended without moving the room (nothing unread any more, the read
    // failing again, the room moved): the window stops waiting — the tail now, if it was not drawn yet — and reads again.
    if (entryWaiting.current?.kind === 'unread' && !next.unreadWait) endUnreadWait()
    if (entryJump.current) {
      // tdesktop shows its loading until the page around the unread is there; the first page is not shown before it.
      if (!entryPageArrived(next)) return
      const waited = entryJump.current
      entryJump.current = null
      if (unreadHold.current) { clearTimeout(unreadHold.current.timer); unreadHold.current = null }
      if (entryWaiting.current?.kind === 'unread') waitEntry(null)
      if (waited === 'message') openAtMessage(next.focusMessageId!)
      else {
        const owner = dialogRef.current, cursor = owner?.readPositions[accountUid]
        // B602: with no read position the page around is read from the room's start (noReadPosition); the count says
        // nothing about a window there, so its first unread is the one after that start, as main found it.
        const entry = unreadEntry(next, owner?.unreadCount ?? 0, cursor ?? noReadPosition, accountUid, owner?.postReadMark)
        // B606 #3 (review 19:3x ②): main read around the read position itself (no first unread in the pages after it, the
        // page says so: entry 'read'): the room stands at it, with no divider, and is read down from there.
        if (next.entry === 'read') standAtRead(next.focusMessageId!, next.messages)
        else openAt(entry.kind === 'message' ? entry.id : null, next.messages)
      }
    } else if ((next.entry === 'unread' || next.entry === 'read') && next.focusMessageId && next.focusMessageId !== previous.focusMessageId && entryWaiting.current?.kind === 'unread') {
      // #5-D: the tail was drawn after unreadHoldMs; main read around the first unread once the network was back. The room
      // moves there once, under its divider, as an unread entry opens (not centred like a notice's message). Contract B610
      // «덧 3»: that first unread is the one of the read position the wait was armed with (main's focus) — Telegram keeps
      // the read state a room was first seen with while it stays (TI fixedCombinedReadStates). Counted again by the read
      // position the tail has since moved, it found nothing and left the room at an old window's bottom (isolated 20 s run).
      waitEntry(null)
      // Self-review 15 F1: the wait found only the read position (entry 'read') — the room stands there, no divider.
      if (next.entry === 'read') standAtRead(next.focusMessageId, next.messages)
      else openAt(next.focusMessageId, next.messages)
    } else if (focusMoved(previous, next)) {
      // Self-review 2 #2: a focus not from the unread wait (main marks that one, snapshot.entry) — the person's search
      // result, pinned message, date, reply or notice — is centred and marked; the waiting unread mark goes with it.
      // Review 00:1x D2: a notice's message the network held lands here too; its hold goes and what it shows is read.
      if (entryWaiting.current?.kind === 'unread' || entryWaiting.current?.kind === 'message') waitEntry(null)
      pendingScroll.current = { key: next.focusMessageId, align: 'center' }; bottom.current = false; holdPlace.current = null; latestWait.current = false; highlightMessage(next.focusMessageId)
    // The newest page asked for — or read again after a jump that went wrong — in place of one far from it: nothing of what stood there is left.
    } else if (next.status !== 'ready' || (latestWait.current && !next.newerAvailable) ||
      (previous.newerAvailable && !next.newerAvailable && !next.messages.some(message => previous.messages.some(shown => shown.id === message.id)))) {
      latestWait.current = false; pendingScroll.current = 'bottom'; bottom.current = true; holdPlace.current = null
    } else if (next.keptStale && firstUnread.current === undefined) {
      // #294 (가): the kept page lacks what came while the room was closed (B606) — drawn at its bottom at once, as tdesktop
      // draws the History it holds (history_widget.cpp:3565-3568); the entry is decided on the first current snapshot.
      // With nothing unread that entry is the place it was left at, when the page has it: drawn there now, it does not jump.
      const left = dialogRef.current?.unreadCount ? null : placeToOpen(leftPlace.current, next.messages.map(message => message.id))
      pendingScroll.current = left ? { key: left.messageId, distance: left.distance } : 'bottom'; bottom.current = !left; holdPlace.current = left
    } else if (firstUnread.current === undefined && entryNoteFor(ui().entryMessage, accountUid, chatId)) {
      // A notice of this account's own message (or of a reaction to it): the room opens at that message, not at its first
      // unread. B598: shown at once when this page holds it; otherwise the room waits for the page around it, as for the
      // first unread — the tail is not drawn first (tdesktop showHistory → isReadyFor / firstLoadMessages(showAtMsgId)).
      const messageId = controller.takeEntryMessage(accountUid, chatId)
      const entry = messageId ? messageEntry(next, messageId) : null
      if (entry?.kind === 'here') openAtMessage(entry.id)
      else if (entry) { entryJump.current = 'message'; jumpEntryMessage(entry.id); return }
      else openAt(null)
    } else if (firstUnread.current === undefined) {
      const owner = dialogRef.current
      const entry = unreadEntry(next, owner?.unreadCount ?? 0, owner?.readPositions[accountUid], accountUid, owner?.postReadMark, owner)
      if (entry.kind === 'around') { entryJump.current = 'unread'; jumpUnread(); return }
      // B610-D: decided on the kept page (B87) with nothing to mark, the room looks once more at the listen's first current
      // page — the messages that came while it was closed, or that the list had not counted yet.
      keptRecheck.current = next.kept === true && entry.kind !== 'message'
      // After a notice's message and the first unread, the place the room was left at, when its message is in this page.
      const place = entry.kind === 'message' ? null : placeToOpen(leftPlace.current, next.messages.map(message => message.id))
      if (place) openAtPlace(place); else openAt(entry.kind === 'message' ? entry.id : null, next.messages)
    } else if (keptRecheck.current && !next.kept && next.status === 'ready') {
      // Once, and only if the person has not moved (release): the first unread after the read position, if there is one
      // now; what comes after that is read in place as before.
      keptRecheck.current = false
      const owner = dialogRef.current
      const entry = unreadEntry(next, owner?.unreadCount ?? 0, owner?.readPositions[accountUid], accountUid, owner?.postReadMark, owner)
      if (entry.kind === 'message') openAt(entry.id, next.messages); else captureAnchor()
    } else captureAnchor()
    current.current = next
    setHistory(next)
  }
  // Where the room opens, as the topic chosen shows it (unread-entry.ts entryInTopic).
  const inTopic = (id: string, page: readonly ChatMessage[], counts?: (message: ChatMessage) => boolean): string | null => {
    const forum = dialogRef.current?.forum, selected = dialogRef.current?.forumSelected
    return forum && selected ? entryInTopic(page, id, message => inCategory(message, forum, selected), counts) : id
  }
  const openAt = (first: string | null, page: readonly ChatMessage[] = []): void => {
    const owner = dialogRef.current
    const id = first && inTopic(first, page, message => unreadCandidate(message, owner?.readPositions[accountUid], accountUid, owner?.postReadMark))
    firstUnread.current = id; holdStart.current = id; holdPlace.current = null
    pendingScroll.current = id ? { key: id, align: 'start' } : 'bottom'
    bottom.current = !id
  }
  // B606 #3: the room's read position, at the top, held until the person moves (as openAt), with no divider.
  const standAtRead = (read: string, page: readonly ChatMessage[]): void => {
    const id = inTopic(read, page)
    if (!id) { openAt(null); return }
    firstUnread.current = null; holdStart.current = id; holdPlace.current = null
    pendingScroll.current = { key: id, align: 'start' }; bottom.current = false
  }
  // A notice's message, in the middle and highlighted, as a jump's message is; no unread divider is placed by it.
  const openAtMessage = (id: string): void => {
    firstUnread.current = null; holdStart.current = null; holdPlace.current = null
    pendingScroll.current = { key: id, align: 'center' }; bottom.current = false
    highlightMessage(id)
  }
  const openAtPlace = (place: LeftPlace): void => {
    firstUnread.current = null; holdStart.current = null; holdPlace.current = place; placeNow.current = place
    pendingScroll.current = { key: place.messageId, distance: place.distance }
    bottom.current = false
  }
  // Nothing to go to, or the jump failed: the room opens at the bottom with no divider, from the page it has now.
  // Review 23:4x (plan 2026-11-18-plan-chat-entry-failure (가), self-review 19 F1, contract B610 R3): the entry's read failed
  // for a reason that is not the network (a refusal, an index, the data, an order check) — main answers 'failed'. tdesktop
  // neither draws nor reads a history whose first load failed for good (history_widget.cpp:4800-4802 → closeCurrent); here
  // the room stands at the end of the page it has, with no divider, reads nothing (B617's hold) and says so once, until the
  // person's own input (release) — as the inquiry room's 'failed' hold. Nothing waits for it to be read again (R3).
  const holdFailed = (epoch: number, kind: 'unread' | 'message', text: string): void => {
    if (epoch !== entryEpoch.current || entryJump.current !== kind) return
    entryJump.current = null; firstUnread.current = null; revisions.current.history = -1
    waitEntry({ accountUid, chatId, kind: 'failed' })
    controller.toast(text, 'error')
    void window.morse.history(accountUid, chatId).then(next => { if (epoch === entryEpoch.current) applyHistory(next) }).catch(() => {})
  }
  // #479: a room with more unread than its first page holds cannot have its first unread there — it asks for the page around
  // it now, not after that first page, as tdesktop's first load goes around the read position (firstLoadMessages,
  // history_widget.cpp:5303-5325). Not over a notice's message, nor once the entry is decided or a jump is on its way.
  const earlyUnreadJump = (): void => {
    if (entryJump.current || firstUnread.current !== undefined || entryNoteFor(ui().entryMessage, accountUid, chatId)) return
    if ((dialogRef.current?.unreadCount ?? 0) > pageSize) { entryJump.current = 'unread'; jumpUnread() }
  }
  const jumpUnread = (): void => {
    const epoch = entryEpoch.current
    const settle = (): void => {
      if (epoch !== entryEpoch.current || entryJump.current !== 'unread') return
      entryJump.current = null; firstUnread.current = null; revisions.current.history = -1
      void window.morse.history(accountUid, chatId).then(next => { if (epoch === entryEpoch.current) applyHistory(next) }).catch(() => {})
    }
    void window.morse.jumpUnread(accountUid, chatId).then(next => {
      // SR16 G: a send dropped the jump meanwhile (cutEntryJump) — the room went to its newest; this answer moves nothing.
      if (epoch !== entryEpoch.current || entryJump.current !== 'unread') return
      if (next === 'wait') {
        // #5-D (review 22:3x): no network for the read around. Nothing is drawn yet, as tdesktop waits (getReadyFor); main
        // reads it once when live again, and that window opens here under the divider (entryJump). Not within
        // unreadHoldMs, or the person's own input (release): the tail, and the room still moves once when the read comes.
        waitEntry({ accountUid, chatId, kind: 'unread' })
        const timer = setTimeout(() => { unreadHold.current = null; settle() }, unreadHoldMs)
        unreadHold.current = { settle, timer }
        return
      }
      if (next === 'failed') { holdFailed(epoch, 'unread', tr('안 읽은 메시지를 불러오지 못했습니다.')); return }
      if (next) applyHistory(next)
      settle()
    }, settle)
  }
  // SR16 G (1217-merge-readiness ③, review 11-24 09:0x): a send while the room's first jump to its unread is still on its
  // way is the person choosing the end, as tdesktop's send shows the end and clears every load request, the first load
  // among them (fastShowAtEnd → clearAllLoadRequests, history_widget.cpp:1181 · :3005-3023 · :3911-3919 @42f8a36d4): the
  // jump is dropped here, and the newest window main is asked for counts a move, so main's jump gives way too.
  // Review 11-24 18:0x: a notice's message on its way (B598, 'message') the same — tdesktop's send clears the delayed show
  // at a message too (clearDelayedShowAtRequest, :3911-3919).
  const cutEntryJump = (): boolean => {
    // The network wait (#5-D) is not a jump on its way: the send lets it go as before (D2, release). A notice's message
    // waiting for the network is not either: its jump has settled, and release drops main's wait.
    if (!entryJump.current || (entryJump.current === 'unread' && unreadHold.current)) return false
    entryJump.current = null; firstUnread.current = null; revisions.current.history = -1
    return true
  }
  // B598: the page around a notice's message, for a room that opened without it. Not reached (the message gone, the
  // read failed): the room opens at the bottom of the page it has now, with the jump's own notice, as jumpUnread settles.
  const jumpEntryMessage = (messageId: string): void => {
    const epoch = entryEpoch.current
    const settle = (): void => {
      if (epoch !== entryEpoch.current || entryJump.current !== 'message') return
      entryJump.current = null; firstUnread.current = null; revisions.current.history = -1
      void window.morse.history(accountUid, chatId).then(next => { if (epoch === entryEpoch.current) applyHistory(next) }).catch(() => {})
    }
    // Review 23:1x (contract R15): the message is not on the server. The room enters as it would with no message — its first
    // unread under the divider, the page around it awaited, B610 «덧 6»'s tail held (firstUnread undefined: applyHistory's
    // ordinary entry) — instead of its bottom, whose bottom read read the unread above it, never shown.
    const enterUnread = (): void => {
      if (epoch !== entryEpoch.current || entryJump.current !== 'message') return
      entryJump.current = null; firstUnread.current = undefined; revisions.current.history = -1
      void window.morse.history(accountUid, chatId).then(next => { if (epoch === entryEpoch.current) applyHistory(next) }).catch(() => {})
    }
    void window.morse.jumpMessage(accountUid, chatId, messageId).then(next => {
      // Review 11-24 18:0x: a send dropped the jump meanwhile (cutEntryJump) — the room went to its newest; this answer
      // moves nothing and says nothing.
      if (epoch !== entryEpoch.current || entryJump.current !== 'message') return
      if (next === 'missing') {
        controller.toast(tr('메시지를 찾을 수 없습니다.'), 'error')
        enterUnread()
        return
      }
      if (next === 'failed') { holdFailed(epoch, 'message', tr('메시지로 이동하지 못했습니다.')); return }
      applyHistory(next)
      settle()
    }, reason => {
      // Nor does its failure: no wait is held for a jump the send dropped (main's wait gives way to that move too).
      if (epoch !== entryEpoch.current || entryJump.current !== 'message') return
      waitEntry({ accountUid, chatId, kind: 'message' })
      controller.toast(errorText(reason, tr('메시지로 이동하지 못했습니다.')), 'error')
      settle()
    })
  }
  const goToEntryMessage = (): void => {
    const messageId = controller.takeEntryMessage(accountUid, chatId), epoch = entryEpoch.current
    if (!messageId) return
    // B597 · R15: in a room already open a message that is not there keeps the screen as it is, with the notice only.
    void window.morse.jumpMessage(accountUid, chatId, messageId).then(next => {
      if (next === 'missing') { controller.toast(tr('메시지를 찾을 수 없습니다.'), 'error'); return }
      if (next === 'failed') { controller.toast(tr('메시지로 이동하지 못했습니다.'), 'error'); return }
      if (epoch === entryEpoch.current) applyHistory(next)
    })
      .catch(reason => {
        if (epoch === entryEpoch.current) waitEntry({ accountUid, chatId })
        controller.toast(errorText(reason, tr('메시지로 이동하지 못했습니다.')), 'error')
      })
  }
  // P2 gaps-4 #4: the corner's «새 반응» goes to the reacted message, as tdesktop's reactionsClick (history_view_corner_buttons.cpp
  // :335-342); its bubble on screen then marks the reaction seen (visible-read.ts).
  const jumpToMessage = async (messageId: string): Promise<void> => {
    const epoch = entryEpoch.current
    try {
      const next = await window.morse.jumpMessage(accountUid, chatId, messageId)
      if (next === 'missing') { controller.toast(tr('메시지를 찾을 수 없습니다.'), 'error'); return }
      if (next === 'failed') { controller.toast(tr('메시지로 이동하지 못했습니다.'), 'error'); return }
      if (epoch !== entryEpoch.current) return
      applyHistory(next)
      highlightMessage(messageId)
    } catch (reason) { controller.toast(errorText(reason, tr('메시지로 이동하지 못했습니다.')), 'error') }
  }
  // The chat was open already when the notice was pressed: it goes to the message once its history is in.
  const entryMessage = useUi(state => state.entryMessage)
  useEffect(() => {
    if (entryNoteFor(entryMessage, accountUid, chatId) && history.status === 'ready' && firstUnread.current !== undefined && !entryJump.current) goToEntryMessage()
  }, [entryMessage, accountUid, chatId, history.status])
  const applyOutgoing = (next: OutgoingSnapshot): void => {
    if (next.revision <= revisions.current.outgoing) return
    revisions.current.outgoing = next.revision; captureAnchor(); setOutgoing(next)
  }
  const applyReply = (next: ReplyDraftSnapshot): void => { if (next.revision > revisions.current.reply) { revisions.current.reply = next.revision; setReply(next) } }
  const editRefused = useRef<(messageId: string, text: string) => void>(() => {})
  const applyActions = (next: MessageActionsSnapshot): void => { if (next.revision > revisions.current.actions) { revisions.current.actions = next.revision; reconcileActions(accountUid, chatId, next, (id, text) => editRefused.current(id, text)) } }

  useDesktopEvent(event => {
    if (!('chatId' in event) || !('accountUid' in event) || event.accountUid !== accountUid || event.chatId !== chatId) return
    if (event.type === 'history-changed') applyHistory(event.history)
    else if (event.type === 'outgoing-changed') applyOutgoing(event.outgoing)
    else if (event.type === 'reply-draft-changed') applyReply(event.reply)
    else if (event.type === 'actions-changed') applyActions(event.actions)
    else if (event.type === 'chat-background-changed') setBackground(event.background)
  })

  const dialogExists = dialog !== null
  useEffect(() => {
    if (!dialogExists) return
    let alive = true
    firstUnread.current = undefined; holdStart.current = null; entryJump.current = null; entryEpoch.current++; revisions.current.history = -1; revisions.current.actions = -1
    leftPlace.current = null; holdPlace.current = null; placeNow.current = null; waitEntry(null); keptRecheck.current = false
    if (unreadHold.current) { clearTimeout(unreadHold.current.timer); unreadHold.current = null }
    pendingScroll.current = 'bottom'; bottom.current = true; latestWait.current = false
    // B184d: the left place is known before the first page is, so that page can open there.
    void window.morse.leftPlace(accountUid, chatId).catch(() => null).then(place => {
      if (!alive) return
      leftPlace.current = place
      return window.morse.history(accountUid, chatId).then(next => { if (alive) { applyHistory(next); earlyUnreadJump() } })
    }).catch(reason => { if (alive) { current.current = { ...initialHistory, status: 'error', message: errorText(reason, tr('대화를 불러오지 못했습니다.')) }; setHistory(current.current) } })
    void window.morse.messageActions(accountUid, chatId).then(next => { if (alive) applyActions(next) }).catch(() => {})
    return () => { alive = false }
  }, [accountUid, chatId, dialogExists])
  useEffect(() => {
    let alive = true
    revisions.current.outgoing = -1; revisions.current.reply = -1
    void window.morse.outgoing(accountUid, chatId).then(next => { if (alive) applyOutgoing(next) }).catch(() => {})
    void window.morse.replyDraft(accountUid, chatId).then(next => { if (alive) applyReply(next) }).catch(() => {})
    return () => {
      alive = false; historyClosing(accountUid, chatId, window.morse.closeHistory(accountUid, chatId, bottom.current ? null : placeNow.current).catch(() => {}))
      // Self-review 2 #3: the 15 s hold of an unread entry waiting for the network goes with the room (it asked for the
      // history after the window had gone).
      if (unreadHold.current) { clearTimeout(unreadHold.current.timer); unreadHold.current = null }
      // B509: a new chat left with nothing written goes, as iOS removePendingChatIfEmpty does on leaving the room. The
      // composer's last keystrokes are saved first, so a draft keeps it.
      if (!dialogExists && pendingNow.current?.canDiscard) void flushDrafts().then(() => window.morse.leavePendingDirect(accountUid, chatId)).catch(() => {})
    }
  }, [accountUid, chatId, dialogExists])
  const historyReady = history.status === 'ready'
  const secret = dialog?.kind === 'secret'
  // B113: Morse's official notice chat — read-only, no person's actions (tdesktop isServiceUser).
  const service = dialog?.service === true
  useEffect(() => {
    if (!historyReady || !dialogExists || secret) return
    let alive = true
    void window.morse.chatBackground(accountUid, chatId).then(value => { if (alive) setBackground(value) }).catch(() => {})
    return () => { alive = false }
  }, [accountUid, chatId, historyReady, dialogExists, secret])
  useEffect(() => { reconcileMessages(accountUid, chatId, history.messages, history.newerAvailable, history.status === 'ready' && !history.kept) }, [accountUid, chatId, history.messages, history.newerAvailable, history.status, history.kept])
  // #71: the open chat's messages are the player's list for the voice message after the one playing.
  useEffect(() => { setVoicePlaylist(accountUid, chatId, history.messages); return () => setVoicePlaylist(accountUid, chatId, null) }, [accountUid, chatId, history.messages])
  // #456: an edit that was refused opens again on the message as it is now, with the words typed — and
  // follows it while this window still hears of the change, so that one more press is enough.
  const editedAgain = useRef<string | null>(null)
  const editAgain = (message: ChatMessage): void => { editedAgain.current = message.id; setEditing(history.messages.find(item => item.id === message.id) ?? message) }
  editRefused.current = (id, text) => {
    const message = history.messages.find(item => item.id === id)
    // Another one is being edited: these wait for the next time this one is.
    if (editing) { if (editing.id !== id) keepEditWords(id, text); return }
    if (message) { keepEditWords(id, text); editAgain(message); return }
    // Not on screen: it is kept as an edit left here is, and comes back the same way.
    leftEdit.current = { messageId: id, text, message: null }
    void window.morse.saveFieldDraft(accountUid, 'edit', chatId, { messageId: id, text }).catch(() => {})
  }
  useEffect(() => {
    if (!editing) { editedAgain.current = null; return }
    const now = editedAgain.current === editing.id ? history.messages.find(item => item.id === editing.id) : undefined
    if (now && (now.version !== editing.version || messageContent(now) !== messageContent(editing))) setEditing(now)
  }, [editing, history.messages])
  // #714: the edit left here comes back with its words once the chat is drawn (tdesktop HistoryWidget::applyDraft, :3044): at once on
  // the message as it is on screen, else as the server has it; one that could not be read waits until it is on screen. Once a new
  // message is being typed here it does not come over it (review 12-24): it stays as it was left, for the next time the chat opens.
  const leftEdit = useRef<LeftEdit | null>(null), leftEditAsked = useRef(false), typedHere = useRef(false)
  const reopenEdit = (): void => {
    const left = leftEdit.current
    if (!left) return
    const next = leftEditStep(left, { editing: Boolean(editing), typed: typedHere.current, onScreen: history.messages.find(item => item.id === left.messageId),
      canChange: message => canMutate(message, dialog), ownText: message => message.senderId === accountUid && message.kind === 'text' && !message.note && !forwardedCopy(message) })
    if (next.step === 'wait') return
    leftEdit.current = null
    if (next.step === 'drop') void window.morse.saveFieldDraft(accountUid, 'edit', chatId, null).catch(() => {})
    if (next.step === 'open') { keepEditWords(next.message.id, left.text); setEditing(next.message) }
  }
  const reopenEditNow = useRef(reopenEdit); reopenEditNow.current = reopenEdit
  useEffect(() => {
    if (!historyReady || !dialogExists || leftEditAsked.current) return
    leftEditAsked.current = true
    void askLeftEdit(() => window.morse.fieldDraft(accountUid, 'edit', chatId), () => window.morse.editDraft(accountUid, chatId), leftEdit, () => reopenEditNow.current())
      .catch(() => { leftEditAsked.current = false })
  }, [accountUid, chatId, historyReady, dialogExists])
  useEffect(() => { if (leftEdit.current) reopenEditNow.current() }, [history.messages, dialog])
  // B354: the message being edited was deleted (for everyone or for me) — the edit ends.
  useEffect(() => { if (editing && history.status === 'ready' && vanishedFromHistory(editing, history)) setEditing(null) }, [editing, history])
  useEffect(() => {
    if (!highlight) return
    const timer = setTimeout(() => setHighlight(null), 2500)
    return () => clearTimeout(timer)
  }, [highlight])

  // iOS MorseGroupCategorySelection.messageMatchesFilter: with a topic chosen, the history shows that topic only.
  const forum = dialog?.forum ?? null, forumSelected = dialog?.forumSelected ?? null
  useEffect(() => { setPressed(list => stillPressed(list, outgoing.items, new Set(history.messages.map(message => message.id)))) }, [outgoing.items, history.messages])
  const pressedSend = useCallback((send: PressedSend): void => {
    bottom.current = true
    if (!current.current.newerAvailable) pendingScroll.current = 'bottom'
    setPressed(list => [...list, send])
  }, [])
  // A refused send leaves at once (its text is back in the field); a stored one leaves when its item shows, or after a
  // moment if the window never lists it (its chat was left meanwhile).
  const pressSettled = useCallback((id: string, stored: boolean): void => {
    const drop = (): void => setPressed(list => list.some(send => send.id === id) ? list.filter(send => send.id !== id) : list)
    if (stored) setTimeout(drop, 2000); else drop()
  }, [])
  const entries = useMemo<Entry[]>(() => historyEntries(history.messages, withPressed(outgoing.items, pressed), raw => {
    // P2 gaps-78 F7 (iOS MorseChatDisplayedEntriesResolver.swift:680-713): a system line is filed by its topic as any message.
    if (forum && !inCategory(raw, forum, forumSelected)) return null
    const message = overlayMessage(accountUid, raw)
    return message ? { kind: 'message', key: message.id, message, own: message.senderId === accountUid, time: positionMilliseconds(message.position) } : null
  }), [history.messages, outgoing.items, pressed, overlayRevision, accountUid, forum, forumSelected])
  const currentEntries = useRef(entries); currentEntries.current = entries
  const entryTimes = useMemo(() => entries.map(entry => entry.time), [entries])
  const group = dialog?.kind === 'group'
  // A channel's discussion room shows only what the room itself carries; see UserAvatar's roomOnly.
  const roomOnly = Boolean(dialog?.discussion)
  // P2 gaps-13 ★9: the group's owner (createdBy, as the member list's «방장»).
  const owner = dialog?.createdBy
  const layouts = useMemo<MessageLayout[]>(() => entries.map((entry, index) => {
    const previous = entries[index - 1], next = entries[index + 1]
    const sender = (value: Entry): string => value.kind === 'local' ? accountUid : value.message.senderId
    const joins = (a: Entry | undefined, b: Entry | undefined): boolean => Boolean(a && b && attachable(a) && attachable(b) && sender(a) === sender(b) &&
      sameDay(a.time, b.time) && b.time - a.time < attachWindowMs && !(b.kind === 'message' && b.key === firstUnread.current))
    const top = joins(previous, entry), bottomJoined = joins(entry, next)
    const incoming = entry.kind === 'message' && !entry.own && !entry.message.system
    return { date: !previous || !sameDay(previous.time, entry.time), unread: entry.kind === 'message' && entry.key === firstUnread.current,
      top, bottom: bottomJoined, name: group && incoming && !top, photo: group && incoming && !bottomJoined, gutter: group && incoming, roomOnly, direct: dialog?.kind === 'direct',
      owner: group && !roomOnly && incoming && Boolean(owner) && sender(entry) === owner }
  }), [entries, group, accountUid, roomOnly, owner, dialog?.kind])

  const virtual = useVirtualizer({
    count: entries.length, getScrollElement: () => scroll.current, observeElementOffset: observeLiveOffset, overscan: 12, paddingStart: 10, paddingEnd: 8,
    // #294 (가)-1: a kept room starts where it was left, its rows at the heights they were measured at.
    initialOffset: seed?.scrollTop ?? 0, initialRect: seed ? { width: seed.width, height: seed.height } : undefined,
    estimateSize: index => {
      const known = seed?.heights.get(entries[index]!.key)
      if (known !== undefined) return known
      const entry = entries[index], layout = layouts[index]
      let size = 46
      if (entry?.kind === 'message' && (entry.message.attachments?.length ?? 0) > 0) size += 150
      if ((entry?.kind === 'message' && entry.message.reply) || (entry?.kind === 'local' && entry.item.replyToId)) size += 44
      if (layout?.date) size += 44
      if (layout?.unread) size += 40
      return size
    },
    getItemKey: index => entries[index]!.key
  })
  virtualRef.current = virtual
  // "전체번역" (every chat but memo and secret chats): translate received text rows as they come on screen.
  const autoTranslateOn = useDesktop(snapshot => (snapshot?.preferences.autoTranslateChats ?? false) && translationAvailable(snapshot?.translationRoute)) && !chatId.startsWith('memo_') && dialog?.kind !== 'secret'
  const autoTranslateRef = useRef(autoTranslateOn); autoTranslateRef.current = autoTranslateOn
  const pinnedSnapshot = useDesktop(snapshot => snapshot?.pinnedMessages?.chatId === chatId ? snapshot.pinnedMessages : null)
  const pinnedRef = useRef(pinnedSnapshot); pinnedRef.current = pinnedSnapshot
  const pinnedIds = useMemo(() => pinnedMessageIds(pinnedSnapshot, chatId), [pinnedSnapshot, chatId])
  const pinnedIdsRef = useRef(pinnedIds); pinnedIdsRef.current = pinnedIds
  const translatableOnScreen = virtual.getVirtualItems().flatMap(item => {
    const entry = entries[item.index]
    // Caption translation: «전체번역» takes a photo's or a video's caption too (the menu's rule, menuTranslatable).
    return entry?.kind === 'message' && !entry.own && menuTranslatable(entry.message, dialogRef.current?.kind) ? [entry.message] : []
  })
  const translatableKey = useTextsTurn(translatableOnScreen)
  const translateTurn = useAutoTranslateTurn()
  useEffect(() => {
    if (autoTranslateOn && historyReady) autoTranslate(accountUid, chatId, translatableOnScreen, desktop.value?.translationRoute === 'server')
  }, [autoTranslateOn, historyReady, translatableKey, translateTurn, accountUid, chatId])
  // B-menu-now: the language answer of the text on screen, one's own too, so its menu opens at once (translations.ts).
  const menuTextOnScreen = virtual.getVirtualItems().flatMap(item => { const entry = entries[item.index]; return entry?.kind === 'message' ? [entry.message] : [] })
  const menuTextKey = useTextsTurn(menuTextOnScreen)
  const translationRoute = useDesktop(snapshot => snapshot?.translationRoute)
  useEffect(() => {
    if (historyReady) learnTranslationGates(accountUid, chatId, menuTextOnScreen, dialogRef.current?.kind, translationRoute)
  }, [historyReady, menuTextKey, accountUid, chatId, translationRoute])
  // HistoryWidget paints a chat only after its rows are measured and scrolled into place,
  // so opening it does not show rows jumping from estimated heights.
  // #294 (가)-1: a kept room is settled from its first frame — its heights and scroll are the measured ones.
  const [settled, setSettled] = useState(seed !== null)
  const settledRef = useRef(settled); settledRef.current = settled
  // …and a room left at its bottom, drawn and settled, is kept as it was shown (in memory; never while locked).
  useLayoutEffect(() => () => {
    const element = scroll.current
    if (bottom.current && settledRef.current && element && current.current.status === 'ready' && !desktop.value?.appLock.locked)
      keepView(accountUid, chatId, { history: current.current, heights: new Map(virtualRef.current?.itemSizeCache ?? []), scrollTop: element.scrollTop, width: element.clientWidth, height: element.clientHeight })
  }, [accountUid, chatId])
  // ListWidget::countItemsTop: `(_minHeight > full) ? (_minHeight - full) : 0`. Messages shorter than
  // the visible area are pushed down by the difference, so a room with a few of them shows them above
  // the composer instead of floating at the top of an empty window. It is a margin rather than the
  // scroller's own alignment: `justify-content: flex-end` puts a taller list's overflow above the
  // scroll origin, where it cannot be reached at all.
  const [viewport, setViewport] = useState(0)
  useLayoutEffect(() => {
    const element = scroll.current
    if (!element) return
    let height = element.clientHeight
    const observer = new ResizeObserver(() => { height = keepBottomOnResize(element, height, bottom.current); setViewport(height) })
    observer.observe(element); setViewport(height)
    return () => observer.disconnect()
  }, [])
  const scrollToPlace = (index: number, distance: number): void => {
    const virtual = virtualRef.current, element = scroll.current, item = virtual?.measurementsCache[index]
    if (virtual && element && item) virtual.scrollToOffset(item.end + distance - element.clientHeight)
  }
  const holdAtStart = (): void => {
    const place = holdPlace.current
    if (place) {
      const index = revealKeys.current.indexOf(place.messageId)
      if (index >= 0) scrollToPlace(index, place.distance)
      return
    }
    const index = holdStart.current ? revealKeys.current.indexOf(holdStart.current) : -1
    if (index >= 0) virtualRef.current?.scrollToIndex(index, { align: 'start' })
  }
  // The place the list shows, from its rows as they are drawn and measured now. It is taken as the room goes (below): the one
  // counted on the last scroll is from before the rows that scroll brought were measured.
  const placeDrawn = (): LeftPlace | null => {
    const element = scroll.current
    if (!element) return null
    const box = element.getBoundingClientRect()
    return placeOnScreen([...element.querySelectorAll<HTMLElement>('.history-row[data-index]')].map(row => ({ rect: row.getBoundingClientRect(), index: Number(row.dataset.index) }))
      .sort((a, b) => a.index - b.index).map(({ rect, index }) => {
        const entry = entriesRef.current[index]
        return { messageId: entry?.kind === 'message' ? entry.key : null, start: rect.top - box.top, end: rect.bottom - box.top }
      }), 0, element.clientHeight, false)
  }
  useLayoutEffect(() => () => { if (!holdPlace.current && !bottom.current) placeNow.current = placeDrawn() ?? placeNow.current }, [accountUid, chatId])
  // Whether the row the room opens at stands where it should on screen; a room that opens at its end has none.
  const heldInPlace = (): boolean => {
    const element = scroll.current, place = holdPlace.current, key = bottom.current ? null : place?.messageId ?? holdStart.current
    const index = key ? revealKeys.current.indexOf(key) : -1
    if (!element || index < 0) return true
    const row = element.querySelector<HTMLElement>(`[data-index="${index}"]`)?.getBoundingClientRect() ?? null, box = element.getBoundingClientRect()
    return rowInPlace(row, box, place ? place.distance : null, element.scrollHeight - element.scrollTop - element.clientHeight <= 1)
  }
  // B307: the list's height follows a message's new size a render or a layout later (a reaction's chip, a picture
  // measured); a history at its bottom follows it there too (keepsBottomOnChange, tdesktop updateListSize).
  useLayoutEffect(() => {
    const element = scroll.current, inner = element?.querySelector<HTMLElement>('.history-inner')
    if (!element || !inner || !settled) return
    const observer = new ResizeObserver(() => {
      if (keepsBottomOnChange(false, bottom.current, true)) element.scrollTop = element.scrollHeight
      else holdAtStart()
    })
    observer.observe(inner)
    return () => observer.disconnect()
  }, [settled])
  // The person's own scrolling lets the first unread go. Review 18:1x D2: so does a send from the composer (sentRelease) —
  // the person chose the end, as an inquiry room's send does (08:1x Q1) and tdesktop's send shows the end; the tail held for
  // the #5-D wait is then read as it shows.
  const sentRelease = useRef<(() => void) | null>(null)
  useEffect(() => {
    const element = scroll.current
    if (!element) return
    const release = (): void => {
      holdStart.current = null; holdPlace.current = null; keptRecheck.current = false
      const hold = unreadHold.current
      if (hold) { clearTimeout(hold.timer); unreadHold.current = null; hold.settle() }
      const waiting = entryWaiting.current
      if (waiting) { waitEntry(null); void window.morse.dropEntryWait(waiting.accountUid, waiting.chatId).catch(() => {}) }
    }
    sentRelease.current = release
    const events = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const
    for (const name of events) element.addEventListener(name, release, { passive: true })
    return () => { sentRelease.current = null; for (const name of events) element.removeEventListener(name, release) }
  }, [])
  // backlog #234: a scroll of the person's own — the wheel, a key or a touch just now, or the scroll bar held — as tdesktop tells
  // a synthetic scroll from theirs (history_widget.cpp:5310-5313). A jump to a pin is not one.
  useEffect(() => {
    const element = scroll.current
    if (!element) return
    const input = (): void => { pinInput.current.at = performance.now() }
    const down = (): void => { pinInput.current.held = true }, up = (): void => { pinInput.current.held = false }
    for (const name of ['wheel', 'keydown', 'touchmove'] as const) element.addEventListener(name, input, { passive: true })
    element.addEventListener('pointerdown', down, { passive: true }); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up)
    return () => {
      for (const name of ['wheel', 'keydown', 'touchmove'] as const) element.removeEventListener(name, input)
      element.removeEventListener('pointerdown', down); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up)
    }
  }, [])
  useLayoutEffect(() => {
    if (settled || history.status === 'loading') return
    if (!entries.length) { setSettled(true); return }
    let frames = 0, handle = 0
    const step = (): void => {
      if (bottom.current && virtualRef.current) virtualRef.current.scrollToIndex(entries.length - 1, { align: 'end' })
      else holdAtStart()
      if (settleDone(++frames, heldInPlace())) setSettled(true); else handle = requestAnimationFrame(step)
    }
    handle = requestAnimationFrame(step)
    return () => cancelAnimationFrame(handle)
  }, [settled, history.status, entries.length])

  // P2 gaps-78 F1 (tdesktop notifications_manager.cpp:1346,1403-1404 showTopic): a message gone to that the chosen topic hides
  // turns the chat to its own topic — to «모두» when that topic is gone — and the place waits for it there. Never for the place a
  // room opens at (align 'start'): the next message would go to a topic the person did not choose.
  const topicTurn = useRef(new TopicTurn())
  const turnToTopicOf = (messageId: string): boolean => {
    if (!forum || !forumSelected) return false
    const hidden = current.current.messages.find(message => message.id === messageId)
    if (!hidden || inCategory(hidden, forum, forumSelected)) return false
    const topic = hidden.categoryId ?? forum.generalId
    topicTurn.current.ask(messageId, () => window.morse.setChatFlags(accountUid, chatId, { category: forum.categories.some(category => category.id === topic) ? topic : null }), reason => {
      const place = pendingScroll.current
      if (place && place !== 'bottom' && place.key === messageId) pendingScroll.current = null
      controller.toast(errorText(reason, tr('카테고리를 바꾸지 못했습니다.')), 'error')
    })
    return true
  }
  useLayoutEffect(() => {
    const element = scroll.current
    if (!element || !entries.length) return
    for (const row of element.querySelectorAll<HTMLElement>('[data-index]')) virtual.measureElement(row)
    // B184d: the message a held place stands on went (deleted, or no longer shown): the room goes to its bottom.
    const held = holdPlace.current
    if (held && !entries.some(entry => entry.key === held.messageId)) { holdPlace.current = null; placeNow.current = null; bottom.current = true; pendingScroll.current = 'bottom' }
    const target = pendingScroll.current
    // B306 ②: what joined the bottom of a history followed at its bottom rises into place (item-reveal.ts).
    const keys = entries.map(entry => entry.key), added = appendedCount(revealKeys.current, keys)
    revealKeys.current = keys
    if (added && settled && revealAllowed(target === 'bottom', document.visibilityState === 'visible', document.documentElement.classList.contains('reduce-motion'))) {
      let height = 0
      for (let index = entries.length - added; index < entries.length; index++) height += element.querySelector<HTMLElement>(`[data-index="${index}"]`)?.getBoundingClientRect().height ?? 0
      const inner = element.querySelector<HTMLElement>('.history-inner')
      if (inner && height > 0) reveal(element, inner, height)
    }
    if (target === 'bottom') { virtual.scrollToIndex(entries.length - 1, { align: 'end' }); pendingScroll.current = null }
    else if (target) {
      const index = entries.findIndex(entry => entry.key === target.key)
      if (index >= 0) { if ('distance' in target) scrollToPlace(index, target.distance); else virtual.scrollToIndex(index, { align: target.align }) }
      else if ('align' in target && target.align === 'center' && turnToTopicOf(target.key)) return
      pendingScroll.current = null
    } else if (anchor.current) {
      const saved = anchor.current; anchor.current = null
      const index = entries.findIndex(entry => entry.key === saved.key)
      const offset = index >= 0 ? virtual.getOffsetForIndex(index, 'start') : undefined
      if (offset) virtual.scrollToOffset(offset[0] + saved.offset)
    } else if (keepsBottomOnChange(false, bottom.current, settled)) {
      // B307: a reaction shown at once (message-overlay.ts) grows its bubble in this pass, so the bottom follows now, not
      // when the server's copy of the message arrives.
      virtual.scrollToIndex(entries.length - 1, { align: 'end' })
    }
  }, [entries])

  // A page that could not be read leaves the messages on screen and is asked for again by a scroll, three seconds later at the soonest
  // (HistoryWidget::messagesFailed, history_widget.cpp:4773-4800: the request is forgotten, the history stays).
  // Asked for by the room itself it waits longer after each failure, as what fails may go on failing (#442 D5). By a clock that is never set.
  const pageRetryAt = useRef(0), pageAskAt = useRef(0), pageFails = useRef(0), pageAgain = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), [unfilled, setUnfilled] = useState(0)
  useEffect(() => () => clearTimeout(pageAgain.current), [])
  // `atBottom`: asked for by a room at its end that does not fill the window, which stays at its end.
  // `itself`: asked for by the room, not by a scroll — its failure is not told, and it is asked for again. Not when the page would push the
  // newest messages out (#659: a quiet topic, whose own rows do not fill the window, read the whole history and lost its end).
  async function loadOlder(atBottom = false, itself = false): Promise<void> {
    const value = current.current
    if (pagingRef.current || performance.now() < Math.max(pageRetryAt.current, itself ? pageAskAt.current : 0) || value.status !== 'ready' || !value.hasMore || !value.before || (itself && value.full)) return
    pagingRef.current = true; setPaging(true); bottom.current = atBottom
    try { applyHistory(await window.morse.history(accountUid, chatId, value.before)); pageFails.current = 0; pageAskAt.current = 0 }
    catch (reason) {
      pageRetryAt.current = performance.now() + pageRetryMs
      if (itself) {
        const wait = pageRetryWait(++pageFails.current); pageAskAt.current = performance.now() + wait
        clearTimeout(pageAgain.current); pageAgain.current = setTimeout(() => setUnfilled(value => value + 1), wait + 20)
      }
      else controller.toast(errorText(reason, tr('이전 메시지를 불러오지 못했습니다.')), 'error')
    }
    finally { pagingRef.current = false; setPaging(false) }
  }
  // B184: reading down a window that does not reach the newest message — tdesktop's preloadHistoryByScroll calls
  // loadMessagesDown within a few screens of the bottom (history_widget.cpp:5203-5208); here within one screen.
  async function loadNewer(): Promise<void> {
    const value = current.current
    if (pagingRef.current || performance.now() < pageRetryAt.current || value.status !== 'ready' || !value.newerAvailable || !value.after) return
    pagingRef.current = true; setPaging(true); bottom.current = false
    try { applyHistory(await window.morse.newerHistory(accountUid, chatId, value.after)) }
    catch (reason) { pageRetryAt.current = performance.now() + pageRetryMs; controller.toast(errorText(reason, tr('다음 메시지를 불러오지 못했습니다.')), 'error') }
    finally { pagingRef.current = false; setPaging(false) }
  }
  // backlog #234: the last message whose row begins above the visible bottom (tdesktop findViewForPinnedTracking,
  // history_inner_widget.cpp:5877-5899); none drawn — none.
  const followPins = (): void => {
    const element = scroll.current
    if (!element) return
    const limit = element.scrollTop + element.clientHeight
    let seen: MessagePosition | null = null
    for (const item of virtual.getVirtualItems()) { const entry = entries[item.index]; if (entry?.kind === 'message' && item.start < limit) seen = entry.message.position }
    pinFollow.setBottom(seen)
  }
  useEffect(() => { followPins() }, [entries])
  const onScroll = (): void => {
    const element = scroll.current
    if (!element) return
    const top = element.scrollTop, input = pinInput.current
    if (top > input.top && (input.held || performance.now() - input.at < 250)) pinFollow.scrolledDown()
    input.top = top
    followPins()
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight
    // Held at the place it was left at (until the person moves: release), the list scrolls by itself: that place stays.
    if (!holdPlace.current) {
      bottom.current = followsBottom(distance, current.current.newerAvailable)
      placeNow.current = placeOnScreen(virtual.getVirtualItems().map(item => {
        const entry = entries[item.index]
        return { messageId: entry?.kind === 'message' ? entry.key : null, start: item.start, end: item.end }
      }), element.scrollTop, element.clientHeight, bottom.current)
    }
    setAway(distance > 480)
    // P2 gaps 11-27 #8: a way back shown above the middle, or the history at its end, is no longer one.
    const drawn = virtual.getVirtualItems()
    if (replyReturns.current.passed(id => { const index = entries.findIndex(entry => entry.key === id); return drawn.find(item => item.index === index)?.start ?? null },
      element.scrollTop, element.clientHeight, distance <= 1 && !current.current.newerAvailable)) setReturnId(replyReturns.current.current())
    scrollDate.check()
    if (element.scrollTop < olderWithin) void loadOlder()
    else if (distance < element.clientHeight) void loadNewer()
  }
  // #659: at its very top or end nothing scrolls, so the wheel itself asks for the page that way (a chosen topic's few rows).
  const onWheel = (event: ReactWheelEvent<HTMLDivElement>): void => {
    const element = event.currentTarget
    if (event.deltaY < 0 && element.scrollTop <= 0) void loadOlder()
    else if (event.deltaY > 0 && element.scrollHeight - element.scrollTop - element.clientHeight <= 1) void loadNewer()
  }
  // #294 ①: a first page of thirty short messages can leave the window unfilled, with nothing to scroll and so nothing to
  // ask for the page above: it is asked for when the list changes too, as tdesktop's preloadHistoryIfNeeded.
  useEffect(() => {
    const element = scroll.current
    if (!settled || history.status !== 'ready' || history.kept || history.keptStale || firstUnread.current === undefined || entryJump.current) return
    if (element && element.scrollTop < olderWithin) void loadOlder(bottom.current, true)
  }, [settled, history, viewport, unfilled])
  // Self-review 12 F-c: the last jump asked; an earlier one that fails does not take back what a later one asked for.
  const latestJump = useRef(0)
  // entryCut: a send dropped the first jump (cutEntryJump) — the newest window is asked for although the page on screen
  // says nothing newer.
  async function jumpLatest(entryCut = false): Promise<void> {
    // Self-review 5 R3 (review 19:0x ③): ↓ is the person going to the end — outside the list, so its own input listeners do
    // not hear it — and lets the first unread go as their scroll does (the wait main holds too, not only for a new window).
    sentRelease.current?.()
    bottom.current = true; pendingScroll.current = 'bottom'
    if (entryCut || current.current.newerAvailable) {
      const jump = ++latestJump.current
      // #1167: a page read away from the newest stays where it is until the newest is here (HistoryReader.latest); then the room goes to its end.
      if (current.current.newerAvailable) { latestWait.current = true; pendingScroll.current = null; bottom.current = false }
      // Scroll-follow O1 (review 17:4x ④): the jump failed — the room stays where it is read, so no «bottom» is left asked for
      // the next change of its rows (a page above, a reaction) to take it to the end of the window it has.
      try { applyHistory(await window.morse.latestHistory(accountUid, chatId)) } catch (reason) {
        if (jump !== latestJump.current) { controller.toast(errorText(reason, tr('최근 메시지를 불러오지 못했습니다.')), 'error'); return }
        if (pendingScroll.current === 'bottom') pendingScroll.current = null
        const element = scroll.current
        if (element) bottom.current = followsBottom(element.scrollHeight - element.scrollTop - element.clientHeight, current.current.newerAvailable)
        latestWait.current = false
        controller.toast(errorText(reason, tr('최근 메시지를 불러오지 못했습니다.')), 'error')
      }
    } else if (entries.length) { virtual.scrollToIndex(entries.length - 1, { align: 'end' }); pendingScroll.current = null }
  }

  // P2 gaps-36 2 (history_widget.cpp:3184-3204 insideJumpToEndInsteadOfToUnread · :3229-3237): a notification of this chat, on
  // screen — to the first unread when it lies below what is seen, else to the end (↓'s jumpLatest).
  const notificationJump = useUi(state => state.notificationJump)
  const notificationSeen = useRef(notificationJump)
  useEffect(() => {
    if (notificationSeen.current === notificationJump) return
    notificationSeen.current = notificationJump
    const element = scroll.current, owner = dialogRef.current
    if (!element || !historyReady) return
    const unread = entries.findIndex(entry => entry.kind === 'message' && unreadCandidate(entry.message, owner?.readPositions[accountUid], accountUid, owner?.postReadMark))
    const top = unread >= 0 ? virtual.measurementsCache[unread]?.start : undefined
    if (unread >= 0 && top !== undefined && top > element.scrollTop + element.clientHeight) { bottom.current = false; virtual.scrollToIndex(unread, { align: 'start' }) }
    else void jumpLatest()
  }, [notificationJump])

  // HistoryInner's scroll date: the day of the topmost message, floating over the history while it is scrolled.
  const inlineDates = useMemo(() => layouts.map(layout => layout.date), [layouts])
  const scrollDate = useScrollDate(scroll, virtual, entryTimes, inlineDates, settled)
  useEffect(() => { scrollDate.reset() }, [chatId])
  // P2 gaps-64 = gaps-50 C1: the topmost message's day, for the calendar the search bar opens (top-date.ts).
  const readTop = useRef<() => number | null>(() => null)
  readTop.current = () => { const element = scroll.current; if (!element) return null; const offset = element.scrollTop, item = virtual.getVirtualItems().find(entry => entry.end > offset); return item ? entryTimes[item.index] ?? null : null }
  useEffect(() => provideTopDate(accountUid, chatId, () => readTop.current()), [accountUid, chatId])

  const hiddenUnread = useMemo(() => Boolean(forum && forumSelected) && unreadHidden(history.messages, message => inCategory(message, forum!, forumSelected),
    message => unreadCandidate(message, dialog?.readPositions[accountUid], accountUid, dialog?.postReadMark)), [history.messages, forum, forumSelected, dialog?.readPositions, dialog?.postReadMark, accountUid])
  const readError = useVisibleRead(scroll, { accountUid, chatId, history, enabled: visibleReadEnabled({ historyReady: historyReady && !history.keptStale, connection, layers: layerCount, selecting: selection !== null, secret, unreadTailHeld }), serverUnread: dialog?.unreadCount ?? 0, hiddenUnread, reaction: dialog?.unseenReaction?.messageId })
  useEffect(() => { if (readError) controller.toast(readError, 'error') }, [readError])

  const peers = useMemo(() => dialog ? [...new Set(dialog.participantUids)].filter(uid => uid !== accountUid) : [], [dialog?.participantUids, accountUid])
  // TopBarWidget::updateOnlineDisplay: a 1:1 chat's subtitle is the peer's last seen.
  // B113: a service chat's is «서비스 알림» instead (tdesktop OnlineTextSpecial → lng_status_support, data_peer_values.cpp:69-70).
  const peerPresence = usePresence(dialog?.kind === 'direct' && !service && !chatId.startsWith('memo_') ? peers[0] ?? null : null)
  // #74 ②: «멤버 N명, M명 온라인» from the hidden copies of the open group's members (none above the watch cap).
  const groupOnline = useGroupOnline(accountUid, group && dialog ? dialog.participantUids : noPeople, group && dialog ? discussionOwner(dialog) : '', group && dialog ? dialog.id : '')
  // History::isServerSideUnread: an own message is read once it is within the room's one outbox boundary.
  const outboxRead = dialog?.outboxRead ?? null
  const readState = (message: ChatMessage): 'sent' | 'read' =>
    message.readEligible && !message.held && readCovers(outboxRead, readCursor(message.position)) ? 'read' : 'sent'

  // #933: the members' read positions in order, once for each change of them, and the furthest seen here of each; a row finds its number in it. Contract §7-4: a
  // room of which no position is known says no number until its document is heard (link: the chats are current); from then on, or once one is known, it does.
  const roomsHeard = useDesktop(snapshot => snapshot?.link === 'ready')
  const counted = dialog !== null && unreadCounted(dialog)
  const reads = useRef<{ furthest: Record<string, ReadCursor>; known: boolean }>({ furthest: {}, known: false })
  const tally = useMemo(() => {
    if (!dialog || !counted) return null
    const kept = reads.current
    kept.furthest = furthestReads(kept.furthest, dialog.readPositions)
    kept.known ||= roomsHeard || Object.keys(kept.furthest).length > 0
    return kept.known ? unreadTally(kept.furthest, dialog.participantUids, accountUid, dialog.withdrawnUids ?? []) : null
  }, [dialog, counted, roomsHeard, accountUid])

  const selectReply = useCallback(async (message: ChatMessage): Promise<void> => {
    if (!canReply(message) || !outgoingRef.current.canCompose) return
    // P2 gaps-39 2-1 (history_widget.cpp:10524-10535): an edit going on stays; the reply waits in the draft behind it.
    try { await trackWrite(window.morse.selectReply(accountUid, chatId, message.id, message.version)); controller.focusComposer() }
    catch (reason) { controller.toast(errorText(reason, tr('답장할 메시지를 선택하지 못했습니다.')), 'error') }
  }, [accountUid, chatId])
  // iOS DeleteConfirmOverlay / Telegram DeleteMessagesBox: for everyone where the room allows it, or for me only.
  // B327b: a message the room lets be deleted at all — the selection offers «삭제» only when every chosen one is.
  const removableMessage = useCallback((message: ChatMessage): boolean => messageRemovable(message, dialogRef.current, accountUid), [accountUid])
  // P2 gaps-11 #3 (history_view_context_menu.cpp:2405-2419): tdesktop asks before it stops a poll, as it cannot be undone.
  const stopPoll = useCallback(async (message: ChatMessage): Promise<void> => {
    const quiz = message.poll?.quiz === true
    if (!await confirmBox({ text: quiz ? tr('지금 퀴즈를 종료하면 더는 아무도 답할 수 없어요. 되돌릴 수 없어요.') : tr('지금 투표를 종료하면 더는 아무도 투표할 수 없어요. 되돌릴 수 없어요.'),
      confirm: quiz ? tr('퀴즈 종료') : tr('투표 종료'), danger: true })) return
    try { await window.morse.closePoll(accountUid, chatId, message.id, message.version) }
    catch (reason) { controller.toast(errorText(reason, tr('투표를 종료하지 못했어요.')), 'error') }
  }, [accountUid, chatId])
  const removeMessages = useCallback((messages: ChatMessage[]): Promise<void> => askRemoveMessages(accountUid, dialogRef.current, messages, () => setSelection(null)), [accountUid])
  // B58 (Telegram R-66, history_inner_widget.cpp:641-809): two-finger swipes over the messages. Fingers right close
  // the chat (showBackFromStack with nothing stacked); fingers left reply to the message under the pointer, where a
  // reply is possible and nothing is being chosen.
  const historyBox = useRef<HTMLDivElement>(null)
  // P2 gaps-6 ★2: the chat as tdesktop's HistoryWidget — the drop areas' container (history_widget.cpp:695).
  const section = useRef<HTMLElement>(null)
  const swipeTarget = useRef<{ message: ChatMessage; row: HTMLElement } | null>(null)
  const swipeFrame = useSwipe(scroll, {
    enabled: () => true,
    resolve: (direction, place) => {
      swipeTarget.current = null
      if (direction === 'right-to-left') return 'back'
      if (!swipeAllowed('reply', Boolean(dialogRef.current)) || selectionRef.current !== null) return null
      const row = document.elementFromPoint(place.x, place.y)?.closest<HTMLElement>('.history-message[data-message-id]') ?? null
      const entry = row ? currentEntries.current.find(item => item.kind === 'message' && item.message.id === row.dataset.messageId) : undefined
      const message = entry?.kind === 'message' ? entry.message : null
      if (!row || !message || message.system || message.encrypted || !canReply(message) || !outgoingRef.current.canCompose) return null
      swipeTarget.current = { message, row }
      return 'reply'
    },
    finish: kind => {
      if (kind === 'back') controller.closeChat()
      else if (swipeTarget.current) void selectReply(swipeTarget.current.message)
    },
    row: () => swipeTarget.current?.row ?? null
  })
  // B53: the chosen messages as one text — the author's name, «나»'s own for this account (shared/message-copy.ts).
  const copyMessages = useCallback((messages: ChatMessage[]) => {
    const self = desktop.value?.selfProfile
    const mine = (self?.status === 'ready' ? self.profile?.displayName : '') || tr('나')
    const text = selectedMessagesText(messages, message => message.senderId === accountUid ? mine : message.senderName || dialogRef.current?.title || '',
      message => message.kind === 'voice' ? shownTranscript(accountUid, chatId, message.id) : '')
    if (!text) return
    const copied = copyText(text)
    controller.toast(copied ? tr('복사했습니다.') : tr('복사하지 못했습니다.'), copied ? 'default' : 'error')
  }, [accountUid, chatId])
  const openMessageMenu = useCallback((message: ChatMessage, point: { x: number; y: number }, target?: MessageMenuTarget) => {
    // P2 gaps-35 S1 (review 20:5x; history_inner_widget.cpp:2828-2836, isUponSelected -2): on a message not chosen while some
    // are, the message's own menu below — without forward, delete and report (:3755-3811), its «선택» adding it and, after it,
    // P2 gaps-4 #6's «Select up to here» (:3185-3287) among the messages that can be chosen (toggleSelected's rule).
    const choosing = selectionRef.current !== null && !selectionRef.current.includes(message.id)
    const selectable = choosing ? currentEntries.current.flatMap(entry => entry.kind === 'message' && entry.message.version && !entry.message.system ? [entry.message.id] : []) : []
    const upTo = choosing ? selectUpTo(selectable, selectionRef.current!, message.id) : null
    // B61: while messages are chosen, the menu on one of them acts on all of them, as Telegram's does — what the
    // selection bar offers, under its rules, and clearing the selection.
    if (selectionRef.current !== null && !choosing) {
      const chosen = currentEntries.current.flatMap(entry => entry.kind === 'message' && selectionRef.current!.includes(entry.message.id) ? [entry.message] : [])
      popupMenu.open(point, selectionMenuRows(selectionActions(chosen, removableMessage, !dialogRef.current?.contentProtected)).map(row =>
        row === 'copy' ? { label: tr('선택한 메시지 복사'), icon: <Copy size={18} />, onSelect: () => copyMessages(chosen) }
        : row === 'forward' ? { label: tr('선택 전달'), icon: <Forward size={18} />, onSelect: () => showShareBox(accountUid, chosen, undefined, () => setSelection(null)) }
        : row === 'delete' ? { label: tr('선택 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void removeMessages(chosen) } }
        : { label: tr('선택 해제'), icon: <X size={18} />, onSelect: () => setSelection(null) }))
      return
    }
    const link = target?.link
    // P2 gaps-11 #7 (history_inner_widget.cpp:3547-3583): on chosen text the menu copies that part — not under copy
    // restriction — in place of the whole text's copy; the link's copy gives way as well. The rest is the message's.
    const chosen = target?.selectedText && !message.encrypted ? target.selectedText : undefined
    // Telegram «Save As…» / iOS «저장»·«파일로 저장»: the attachment under the pointer, or the first one.
    const parts = (message.attachments ?? []).filter(part => part.available && !part.blind)
    const savable = !message.encrypted && mediaSavable(dialogRef.current) ? parts.find(part => part.index === target?.part) ?? parts[0] : undefined
    // P2 gaps-16 #8 (AddDocumentActions, history_view_context_menu.cpp:438-443): a file still coming down offers to cancel that, alone.
    const downloading = savable?.kind === 'file' && fileLoading(chatId, message.id, savable.index)
    const owner = dialogRef.current, mutable = canMutate(message, owner), own = message.senderId === accountUid
    const reacted = message.reactions.filter(item => item.users?.length)
    // #993: a shared post's card has no words of its own to copy.
    const text = message.postCard ? '' : message.kind === 'text' ? shownWords(message) : message.caption ?? ''
    const deletable = Boolean(message.version)
    const removable = deletable && canDelete(messageDeletion(message, owner, accountUid))
    // #100: who pins for everyone here (shared/pin-permission.ts); a pin for everyone is left to them.
    const canPinAll = !message.alone && canPinForAll(dialogRef.current, accountUid)
    const ownPin = pinnedRef.current?.items.find(entry => entry.id === message.id)
    // Message menu «번역»: text in another language, one's own too (B356); chosen again, the original returns.
    // B-menu-now: the menu opens at once with what is known (translations.ts, sticker-favourite.ts) — nothing is waited for.
    const open = (translate: MenuEntry, otherLanguage: MenuEntry = null): void => {
      const favourite = message.kind === 'sticker' && savable ? stickerFavouriteNow(accountUid, chatId, message.id, message.version, desktop.value?.stickers) : null
      const copyLink: MenuEntry | null = link && !chosen ? { label: link.email ? tr('이메일 복사') : tr('링크 복사'), icon: <Link size={18} />, onSelect: () => { const copied = copyText(link.email ? link.url.replace(/^mailto:/, '') : link.url); controller.toast(copied ? tr('복사했습니다.') : tr('복사하지 못했습니다.'), copied ? 'default' : 'error') } } : null
      const copyMessage: MenuEntry | null = text && !chosen && !message.encrypted && !copyProtected ? { label: tr('텍스트 복사'), icon: <Copy size={18} />, onSelect: () => { const copied = copyText(text); controller.toast(copied ? tr('복사했습니다.') : tr('복사하지 못했습니다.'), copied ? 'default' : 'error') } } : null
      const copyChosen: MenuEntry | null = chosen && !copyProtected ? { label: tr('선택한 부분 복사'), icon: <Copy size={18} />, onSelect: () => { const copied = copyText(chosen); controller.toast(copied ? tr('복사했습니다.') : tr('복사하지 못했습니다.'), copied ? 'default' : 'error') } } : null
      // B113: a notice of the official notice chat offers copying (A13-5 §3-2), and B154 §2-1 one «삭제» (Telegram lets
      // a 777000 message be deleted — MessageObject.canDeleteMessage).
      if (owner?.service) {
        const notice = deletable && message.serverConfirmed && !message.encrypted
        popupMenu.open(point, [copyLink, copyChosen, copyMessage, notice && (copyLink || copyChosen || copyMessage) ? 'separator' : null,
          notice ? { label: tr('삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void removeMessages([message]) } } : null])
        return
      }
      // gaps-4 #14: tdesktop's «Seen by N» at the menu's top (AddWhoReactedAction, history_view_context_menu.cpp:1942) under
      // WhoReadExists (api_who_reacted.cpp:728-783) — counted from the room this window holds; the names come from main.
      const readers = owner && !message.system && readByShown({ kind: owner.kind, participants: owner.participantUids.length }, own && message.serverConfirmed, positionMilliseconds(message.position), Date.now())
        ? messageReaders(owner.readPositions, owner.participantUids, accountUid, owner.withdrawnUids ?? [], readCursor(message.position)) : []
      const readBy: MenuEntry = readers.length ? { label: tr('{0}명 읽음', [readers.length]), icon: <ReadMark size={18} />,
        onSelect: () => controller.showLayer(close => <ReadersBox accountUid={accountUid} chatId={chatId} messageId={message.id} people={!owner?.discussion} close={close} />) } : null
      const rows: MessageMenuRows<MenuEntry> = {
        reply: canReply(message) && outgoingRef.current.canCompose ? { label: tr('답장'), icon: <Reply size={18} />, onSelect: () => { void selectReply(message) } } : null,
        edit: mutable && own && message.kind === 'text' && !message.note && !forwardedCopy(message) ? { label: tr('편집'), icon: <Pencil size={18} />, onSelect: () => { setEditing(message) } } : null,
        copyChosen,
        copy: copyMessage,
        translate,
        translateOther: otherLanguage,
        transcribe: voiceTranscriptMenuEntry(accountUid, chatId, message, owner?.kind),
        pin: message.version && message.serverConfirmed && !message.system && !message.encrypted && owner?.kind !== 'secret'
          ? (pinnedIdsRef.current.has(message.id)
            ? (ownPin?.forMe || canPinAll ? { label: tr('고정 해제'), icon: <PinOff size={18} />, onSelect: () => { void togglePin(accountUid, chatId, message.id, pinnedRef.current, canPinAll) } } : null)
            : { label: tr('고정'), icon: <Pin size={18} />, onSelect: () => { void togglePin(accountUid, chatId, message.id, pinnedRef.current, canPinAll) } }) : null,
        // B208: a sticker is added to this device's favourites or taken out of them, by whether it is one
        // (tdesktop history_view_context_menu.cpp:480-489 «Add to Favorites» / «Remove from Favorites»).
        favourite: message.kind === 'sticker' && savable ? (favourite?.favourite
          ? { label: tr('즐겨찾기에서 삭제'), icon: <StarOff size={18} />, onSelect: () => { void window.morse.removeSticker(accountUid, favourite.id).then(() => controller.toast(tr('즐겨찾기에서 삭제했어요')), reason => controller.toast(errorText(reason, tr('처리하지 못했습니다. 다시 시도해 주세요.')), 'error')) } }
          : { label: tr('즐겨찾기에 추가'), icon: <Star size={18} />, onSelect: () => { void saveSticker(accountUid, chatId, message) } }) : null,
        cancelDownload: downloading ? { label: tr('내려받기 취소'), icon: <X size={18} />, onSelect: () => { void window.morse.cancelFile(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index: savable!.index }).catch(() => {}) } } : null,
        save: savable && !downloading && !copyProtected && message.kind !== 'sticker' ? { label: message.kind === 'voice' ? tr('파일로 저장') : tr('저장'), icon: <Download size={18} />, onSelect: () => { void saveAttachment(accountUid, chatId, message, savable.index) } } : null,
        // Decide-86 F1: under copy protection a file is not shown in its folder (main refuses it too).
        showInFolder: savable && !copyProtected ? showInFolderItem(accountUid, chatId, message, savable.index) : null,
        // P2 gaps-11 #6 (AddCopyFilename, history_view_context_menu.cpp:2697-2721): a document's name, not under copy protection.
        copyFileName: savable?.kind === 'file' && !downloading && !copyProtected ? { label: tr('파일 이름 복사'), icon: <Copy size={18} />, onSelect: () => controller.toast(copyText(savable.name) ? tr('파일 이름을 복사했습니다.') : tr('복사하지 못했습니다.')) } : null,
        // AddPhotoActions: «Copy Image» beside the save, under the same restriction.
        copyImage: savable?.kind === 'image' && !copyProtected ? { label: tr('이미지 복사'), icon: <Copy size={18} />, onSelect: () => { void copyAttachmentImage(accountUid, chatId, message, savable.index) } } : null,
        // P2 gaps-11 #1 (history_view_context_menu.cpp:2397-2403 sendVotes(itemId, {})): a vote given is taken back — not a quiz,
        // revote allowed, the poll open; the server takes an empty vote as the retraction.
        takeBackVote: message.poll && message.poll.mine?.length && !message.poll.quiz && message.poll.canRevote && !message.poll.closed && !message.alone
          ? { label: tr('투표 취소'), icon: <Undo2 size={18} />, onSelect: () => { void votePoll(accountUid, message, []) } } : null,
        // P2 gaps-11 #3 (canStopPoll = canBeEdited && isRegular, history_item.cpp:3407-3443): one's own poll, not a forwarded copy, still open.
        closePoll: message.poll && own && !message.poll.closed && !message.alone && message.serverConfirmed && message.version && !forwardedCopy(message)
          ? { label: message.poll.quiz ? tr('퀴즈 종료') : tr('투표 종료'), icon: <CircleStop size={18} />, danger: true, onSelect: () => { void stopPoll(message) } } : null,
        forward: !choosing && canForwardMessage(message, copyProtected) ? { label: tr('전달'), icon: <Forward size={18} />, onSelect: () => showShareBox(accountUid, [message]) } : null,
        select: message.version && !message.system ? { label: tr('선택'), icon: <Check size={18} />, onSelect: () => setSelection(list => choosing ? toggleSelection(list, message.id) : [message.id]) } : null,
        selectUpTo: upTo ? { label: tr('여기까지 선택'), icon: <CheckCheck size={18} />, onSelect: () => setSelection(upTo) } : null,
        // A10 §3-1: 메시지 자체를 신고한다(type message + chatId, 규칙이 신고자가 그 방 멤버인지 본다). 6A-5 결정(텔레그램
        // suggestReport): 그룹(토론방 포함)에서만 — 1:1·비밀 대화는 사람 신고(정보 칸·모르는 사람 줄)로 한다. 내가 멤버가
        // 아닌 토론방은 옛 모양 — 보낸 사람 + 설명의 좌표 — 그대로 보낸다(규칙이 여전히 받는다).
        report: !choosing && !own && !message.system && message.senderId && messageReportAllowed(owner?.kind) ? { label: tr('신고'), icon: <Flag size={18} />, danger: true,
          onSelect: () => owner && owner.participantUids.includes(accountUid)
            ? showReportBox(accountUid, { type: 'message', targetId: message.id, chatId }, tr('메시지 신고'))
            : showReportBox(accountUid, { type: 'user', targetId: message.senderId }, tr('메시지 신고'), null, tr('신고한 메시지: 대화 {0}, 메시지 {1}', [chatId, message.id])) } : null,
        delete: !choosing && removable ? { label: tr('삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void removeMessages([message]) } } : null
      }
      const entries: MenuEntry[] = [
        readBy, readBy ? 'separator' : null,
        // Telegram puts «Copy link» / «Copy email» first when the menu opens on a link.
        copyLink,
        link ? 'separator' : null,
        ...messageMenu(rows),
        // P2 gaps-19 ★2: who reacted, last (AddWhoReactedAction, history_view_context_menu.cpp:1940-1942).
        reacted.length ? 'separator' : null,
        reacted.length ? { label: tr('{0}명 반응', [reactedCount(reacted)]), icon: <Heart size={18} />, onSelect: () => showAllReactionPeople(reacted, accountUid, !owner?.discussion, chatId) } : null
      ]
      popupMenu.open(point, entries, { header: mutable ? <ReactionStrip accountUid={accountUid} mine={message.reactions.filter(item => item.selected).map(item => item.emoji)}
        onPick={emoji => { popupMenu.close(); void toggleReaction(accountUid, message, emoji) }} /> : undefined })
    }
    open(translationMenuEntry(accountUid, chatId, message, owner?.kind, desktop.value?.translationRoute, autoTranslateRef.current), translateOtherEntry(accountUid, chatId, message, autoTranslateRef.current))
  }, [accountUid, chatId, selectReply, removeMessages, copyMessages, copyProtected, stopPoll])
  // P2 gaps 11-27 #7: the ring's ✕ asks first, as tdesktop's cancelUploadLayer does (window_session_controller.cpp:3189-3217
  // «Cancel uploading?»), then takes the message off its way as the menu's «전송 취소» does. #551: in words that say what
  // happens — the send stops and the message goes from everyone (outbox cancelPlan). tdesktop pauses the upload
  // while it asks; here it goes on, and one that has gone by then is refused as the menu's would be.
  const cancelUpload = useCallback((item: LocalOutgoing) => {
    if (isPressedItem(item)) return
    void confirmBox({ text: tr('전송을 취소하고 모두에게서 지울까요?'), confirm: tr('전송 취소'), cancel: tr('계속 올리기') }).then(yes => {
      if (yes) void window.morse.discardOutgoing(accountUid, chatId, item.id).catch(reason => controller.toast(errorText(reason, tr('처리하지 못했습니다.')), 'error'))
    })
  }, [accountUid, chatId])
  const openLocalMenu = useCallback((item: LocalOutgoing, point: { x: number; y: number }) => {
    // Pressed a moment ago and not yet in the queue: nothing to retry or cancel there yet.
    if (isPressedItem(item)) return
    const failed = deliveryFailed(item.state)
    popupMenu.open(point, [
      item.retryable ? { label: tr('다시 보내기'), icon: <RotateCcw size={18} />, onSelect: () => { void window.morse.retryMessage(accountUid, chatId, item.id).catch(reason => controller.toast(errorText(reason, tr('다시 보내지 못했습니다.')), 'error')) } } : null,
      // B269: a medium's file name is not its text; its caption is.
      !copyProtected && (item.media ? item.media.caption : item.text) ? { label: tr('텍스트 복사'), icon: <Copy size={18} />, onSelect: () => { controller.toast(copyText(item.media ? item.media.caption : shownWords({ kind: 'text', text: item.text, event: item.event })) ? tr('복사했습니다.') : tr('복사하지 못했습니다.')) } } : null,
      // A10 §4 (Telegram R-56): refused because the operator restricted or banned this account — the operator's mail.
      item.sanction ? { label: tr('자세히·이의 제기'), icon: <Info size={18} />, onSelect: () => { void window.morse.operatorMail(accountUid, item.sanction!, item.sanctionUntil ?? null).catch(reason => controller.toast(errorText(reason, tr('메일을 열지 못했습니다.')), 'error')) } } : null,
      // A sent item is already the server's message; only the history's own menu changes it.
      item.state !== 'sent' && { label: failed ? tr('삭제') : tr('전송 취소'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void window.morse.discardOutgoing(accountUid, chatId, item.id).catch(reason => controller.toast(errorText(reason, tr('처리하지 못했습니다.')), 'error')) } }
    ])
  }, [accountUid, chatId, copyProtected])
  // B543: the pinned bar's jump is done — the message comes to the middle and is highlighted, also when the history was
  // already there (tdesktop's bar shows the message on every click, history_widget.cpp:9735-9748, scrolled and highlighted
  // :8455-8466).
  const entriesRef = useRef(entries); entriesRef.current = entries
  const jumpedToPin = useCallback((id: string) => {
    const virtual = virtualRef.current, index = entriesRef.current.findIndex(entry => entry.key === id)
    bottom.current = false
    if (virtual && index >= 0) virtual.scrollToIndex(index, { align: 'center' })
    else pendingScroll.current = { key: id, align: 'center' }
    highlightMessage(id)
  }, [highlightMessage])
  const jumpReply = useCallback((message: ChatMessage) => {
    // P2 gaps-36 #4 (history_widget.cpp:3259 isReadyFor · :3290-3305): an original already in the history on screen is gone to
    // there — centred and marked as the pinned bar's jump, nothing asked — so it works while the connection comes back too;
    // main is asked only for one this window does not hold. Either way the reply is the way back (gaps 11-27 #8).
    const target = message.replyToId
    if (target && entriesRef.current.some(entry => entry.key === target)) {
      replyReturns.current.push(message.id, target); setReturnId(replyReturns.current.current())
      jumpedToPin(target)
      return
    }
    // P2 gaps 11-27 #8 (tdesktop doneJumpFrom): once there, the reply is the way back.
    void window.morse.jumpReply(accountUid, chatId, message.id, message.version).then(() => { replyReturns.current.push(message.id, message.replyToId); setReturnId(replyReturns.current.current()) })
      .catch(reason => controller.toast(errorText(reason, tr('원본 메시지로 이동하지 못했습니다.')), 'error'))
  }, [accountUid, chatId, jumpedToPin])
  // P2 gaps 11-27 #8 (tdesktop CornerButtons::downClick, corner_buttons.cpp:300-305): ↓ goes to the newest way back — in
  // the history on screen, or the window around it as a notice's message is reached (goToEntryMessage).
  const goBack = (id: string): void => {
    replyReturns.current.pop(); setReturnId(replyReturns.current.current())
    if (entriesRef.current.some(entry => entry.key === id)) { jumpedToPin(id); return }
    void window.morse.jumpMessage(accountUid, chatId, id).then(next => {
      if (next === 'missing') { controller.toast(tr('메시지를 찾을 수 없습니다.'), 'error'); return }
      if (next === 'failed') { controller.toast(tr('메시지로 이동하지 못했습니다.'), 'error'); return }
      applyHistory(next); jumpedToPin(id)
    }, reason => controller.toast(errorText(reason, tr('메시지로 이동하지 못했습니다.')), 'error'))
  }
  // #59 (가): the viewer pages through the photos and videos of the loaded history (shared/media-strip.ts); a secret chat's
  // viewer keeps to the one message, as Telegram's secret chats show theirs on their own.
  const strip = useRef(new MediaStripFeed())
  const senderOf = useCallback((message: ChatMessage) => message.senderId === accountUid ? tr('나') : message.senderName || dialogRef.current?.title || '', [accountUid])
  useEffect(() => {
    const settled = history.status === 'ready' && !history.kept
    strip.current.reaches = { older: settled && !history.hasMore, newer: settled && !history.newerAvailable }
    strip.current.set(history.messages.map(message => ({ message, sender: senderOf(message) })))
  }, [history.messages, senderOf, history.status, history.kept, history.hasMore, history.newerAvailable])
  // #387: where the loaded history stops short of the room's own ends, the viewer reads on from.
  useEffect(() => { strip.current.ends = { older: history.hasMore ? history.before ?? null : null, newer: history.newerAvailable ? history.after ?? null : null } }, [history.hasMore, history.before, history.newerAvailable, history.after])
  const openMedia = useCallback((message: ChatMessage, index: number) => {
    // #481: the viewer's «삭제» is the room's own (tdesktop OverlayWidget deleteMedia, media_view_overlay_widget.cpp:2563-2567),
    // for whichever message the viewer pages to.
    showMediaViewer(accountUid, chatId, message, index, senderOf(message), secret ? undefined : strip.current,
      { removable: item => removableMessage(item), remove: item => { void removeMessages([item]) } })
  }, [accountUid, chatId, senderOf, secret, removableMessage, removeMessages])
  const toggleSelected = useCallback((message: ChatMessage) => {
    if (!message.version || message.system) return
    setSelection(list => toggleSelection(list, message.id))
  }, [])
  const react = useCallback((message: ChatMessage, emoji: string) => {
    if (canMutate(message, dialogRef.current)) void toggleReaction(accountUid, message, emoji)
  }, [accountUid])
  const replyByDoubleClick = useCallback((message: ChatMessage) => {
    const intent = doubleClickIntent(doubleClickAction.current, canMutate(message, dialogRef.current))
    if (intent === 'reply') void selectReply(message)
    else if (intent === 'react') void quickReactionNow(accountUid).then(emoji => react(message, emoji))
  }, [selectReply, react, accountUid])

  useShortcut(30, command => {
    if (command === 'back' && selection !== null) { setSelection(null); return true }
    return false
  })

  const selected = selection === null ? [] : entries.flatMap(entry => entry.kind === 'message' && selection.includes(entry.message.id) ? [entry.message] : [])
  const { copy: canCopySelection, forward: canForwardSelection, delete: canDeleteSelection } = selectionActions(selected, removableMessage, !copyProtected)
  // Review 20:4x: the selection bar (tdesktop TopBarWidget) — only what every chosen message can do; none, no bar.
  const barButtons = selectionBarButtons({ forward: canForwardSelection, delete: canDeleteSelection }, selected.length)
  const barShown = selectionBarShown(selection !== null, selected.length, barButtons)
  // Telegram: Cmd/Ctrl+C with messages chosen, and no words selected on the page, copies them.
  useEffect(() => {
    if (!canCopySelection) return
    const keydown = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || !letterKey(event, 'c')) return
      if ((event.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"]') || window.getSelection()?.toString()) return
      event.preventDefault(); copyMessages(selected)
    }
    document.addEventListener('keydown', keydown)
    return () => document.removeEventListener('keydown', keydown)
  }, [canCopySelection, selected, copyMessages])
  // B519 (tdesktop HistoryInner::keyPressEvent :4379-4384): Delete or Backspace with messages chosen asks to delete them,
  // when every one of them can be.
  useEffect(() => {
    if (!canDeleteSelection) return
    const keydown = (event: KeyboardEvent): void => {
      if ((event.key !== 'Delete' && event.key !== 'Backspace') || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if ((event.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"]') || document.querySelector('.layer, .popup-menu')) return
      event.preventDefault(); void removeMessages(selected)
    }
    document.addEventListener('keydown', keydown)
    return () => document.removeEventListener('keydown', keydown)
  }, [canDeleteSelection, selected, removeMessages])
  // B519: dragging over the messages chooses them, where «메시지 선택» is offered — a 1:1 or a group, not a secret chat,
  // the notice chat or a closed room, once its history is here. A row a drag can choose is one the «선택» menu can.
  useDragSelect(scroll, {
    enabled: () => {
      const owner = dialogRef.current
      return Boolean(owner) && owner!.kind !== 'secret' && !owner!.service && !owner!.restricted && current.current.status === 'ready'
    },
    rows: () => currentEntries.current.map(entry => ({ key: entry.key, id: entry.kind === 'message' && entry.message.version && !entry.message.system && !entry.message.channelPost ? entry.message.id : null })),
    chosen: () => selectionRef.current,
    preview: setDragPreview,
    apply: setSelection
  })
  // B548: a new 1:1 not made yet takes dropped pictures and files too (outbox.ts attachable; the first upload makes it).
  // Review 11-20 16:2x: not a 1:1 with a person this account blocked — its field is «차단 해제» (Compose), and Morse's
  // server refuses the write (Y1). The list is main's listened one, as Compose's.
  // P1 (11-29): asked on every render — a hook after && runs only when the conditions before it hold, and React then meets a
  // different hook at the same place once they change (the window fell to «화면을 불러오지 못했습니다» opening a chat).
  const blockedUids = useBlockedUids(accountUid)
  const canAttach = Boolean(dialog || pending) && !secret && outgoing.canCompose && !editing && !blockedPeerOf(dialog, accountUid, blockedUids, pending?.peerUid ?? null)

  function dropMode(target: EventTarget): AttachmentDropMode | null {
    const mode = target instanceof Element ? target.closest('[data-drop-mode]')?.getAttribute('data-drop-mode') : null
    return mode === 'media' || mode === 'file' ? mode : null
  }
  function dragOver(event: DragEvent<HTMLElement>): void {
    if (!hasFiles(event.dataTransfer)) return
    event.preventDefault()
    const mode = canAttach ? dropMode(event.target) : null
    event.dataTransfer.dropEffect = mode ? 'copy' : 'none'
    setDropFilesOnly(dropsOnlyFiles(event.dataTransfer.items))
    setDragging(mode ?? 'none')
  }
  function drop(event: DragEvent<HTMLElement>): void {
    if (!hasFiles(event.dataTransfer)) return
    event.preventDefault()
    const mode = canAttach ? dropMode(event.target) : null, files = Array.from(event.dataTransfer.files)
    setDragging(null)
    if (!mode || !files.length) return
    // P2 gaps-11 #18: past ten, albums of ten; one drop is bounded at a hundred.
    if (mode === 'media' && files.length > maxPhotoSelection) { controller.toast(tr('사진은 한 번에 {0}장까지 보낼 수 있습니다.', [maxPhotoSelection]), 'error'); return }
    void window.morse.dropAttachments(accountUid, chatId, files, mode).then(draft => { if (draft) showSendFilesBox(accountUid, chatId, draft, () => reply.selection) })
      .catch(reason => controller.toast(errorText(reason, tr('첨부를 준비하지 못했습니다.')), 'error'))
  }

  // P2 gaps-6 ★1 (tdesktop tryProcessKeyInput, history_widget.cpp:2688-2698): a character typed in the message list — after a
  // click there took the focus from the field — goes to this chat's field, the key itself landing there once it has focus.
  function typeIntoComposer(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (!typesIntoComposer(event.nativeEvent, event.target instanceof Element ? event.target : null)) return
    const field = section.current?.querySelector<HTMLTextAreaElement>('textarea[data-composer]')
    if (field && !field.disabled && document.activeElement !== field) field.focus({ preventScroll: true })
  }

  // B327: «나에게만» (every device of this account) or «모두에게» (clear-history-box.tsx); the notice chat clears for this
  // account only.
  function clearHistory(): void { if (dialog) showClearHistoryBox(accountUid, dialog) }
  function openMore(point: { x: number; y: number }): void {
    // Review 11-28 11:4x 2: tdesktop's history menu starts with the mute submenu (window_peer_menu.cpp:1937-1938); archive
    // and «add to folder» are its peer menus' (:1916 · :1981). The same items as the list row's (chat-flag-menu.tsx); the
    // room of one's own (#1150) has no mute: nobody else writes there.
    const flagItems = dialog ? chatFlagMenu(accountUid, dialog, listReady) : null
    popupMenu.open(point, [
      saved ? null : flagItems?.mute ?? null,
      dialog && !secret ? { label: tr('대화 안 검색'), icon: <Search size={18} />, disabled: !historyReady, onSelect: () => controller.setRight('search') } : null,
      dialog ? { label: tr('정보 보기'), icon: <Info size={18} />, onSelect: () => controller.setRight('info') } : null,
      dialog && historyReady && !secret && !service ? { label: tr('메시지 선택'), icon: <Check size={18} />, onSelect: () => setSelection([]) } : null,
      dialog && !secret ? { label: tr('배경 설정'), icon: <Images size={18} />, onSelect: () => showChatBackgroundBox(accountUid, chatId) } : null,
      // P2 gaps-22 #11 (Filler::addTTLSubmenu, window_peer_menu.cpp:1654-1668): for one who may change it, its period at the right.
      dialog && !secret && !service && canChangeAutoDelete(dialog, accountUid) ? { label: tr('자동 삭제'), detail: autoDeleteTinyText(dialog.autoDeleteSeconds) ?? undefined, icon: <Timer size={18} />, onSelect: () => showChatAutoDeleteBox(accountUid, dialog) } : null,
      flagItems?.archive ?? null, flagItems?.folder ?? null,
      dialog && clearsHistory(dialog) ? { label: tr('대화 기록 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => clearHistory() } : null,
      !dialog && pending ? { label: tr('새 대화 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => {
        void window.morse.discardDirectDraft(accountUid, chatId).then(() => controller.closeChat()).catch(reason => controller.toast(errorText(reason, tr('새 대화를 삭제하지 못했습니다.')), 'error'))
      } } : null
    ])
  }

  // #1150: the room of one's own bears this account's picture and name, as its row does (self-row.tsx); its stored title is whatever the client
  // that made it wrote there.
  const saved = chatId === savedChatId(accountUid), ownName = useOwnFace(accountUid).name
  // A 1:1 chat's other person, whose stories the header's picture shows (a secret chat keeps its picture hidden).
  const storyPeer = dialog?.kind === 'direct' && !service && !saved ? dialog.participantUids.find(uid => uid !== accountUid) ?? null : null
  const storyEntry = usePeerStoryEntry(accountUid, storyPeer)
  const title = saved ? ownName : dialog?.title ?? pending?.displayName ?? tr('대화')
  const typing = useTyping(chatId, dialog?.kind === 'group')
  // P2 gaps-16 ★4 (top_bar_widget.cpp:1800-1841 unreadBadgeIgnoreOne): in one column the back button carries the account's badge — the
  // Dock's count without this chat, grey when all of it is muted.
  const backBadge = useDesktop(snapshot => oneColumn && snapshot ? accountBadgeState(accountUid, countedDialogs(snapshot.dialogs, accountUid, id => inquiryRowState(accountUid, id).archived).filter(item => item.id !== chatId),
    snapshot.preferences.badgeMode ?? 'messages', snapshot.preferences.badgeIncludeMuted ?? true, withNotifyKinds(snapshot.preferences, lastKinds(accountUid, snapshot.activeAccountUid === accountUid ? snapshot.selfProfile?.profile?.notifyKinds : null))) : null, (a, b) => a?.count === b?.count && a?.muted === b?.muted)
  // P2 gaps-20 ★13 (history_view_top_bar_widget.cpp:776-797): the connecting line turns while connecting or updating, as the chat list's.
  const connecting = Boolean(dialog) && shownConnection !== 'ready' && shownConnection !== 'waiting-network'
  const subtitle = !dialog ? pending ? tr('새 대화') : '' : shownConnection !== 'ready' ? linkLabel(shownConnection) : saved ? tr('저장한 메시지') : secret ? tr('비밀 대화') : service ? tr('서비스 알림') : typing ? typing : group ? groupStatusText(dialog.participantUids.length, groupOnline) : peerPresence?.text ?? ''
  const surface = secret ? defaultChatBackground : background?.value ?? deviceBackground
  // #259 (user 12-07 11:1x · 11:2x): the room's own theme, else the app's — its colours and picture on this column alone
  // (chat-themes.css), its motion too; a secret chat keeps the app's.
  const roomTheme = secret ? null : background?.theme ?? null
  const shownTheme = roomTheme ?? appTheme, themeVariables = chatThemeVariables(shownTheme, darkLook) as CSSProperties | null
  const scope = background?.value ? { kind: 'chat' as const, accountUid, chatId } : { kind: 'device' as const }
  // A10 §4 (Telegram restriction_reason): a room the operator closed shows why instead of its messages.
  const closed = dialog?.restricted === true
  // B178 §2-2: a chat before its first message (pending) is marked by its peer's profile too.
  const titleOfficial = dialog ? dialog.official : pending?.official
  // Decide-86c E5 (iOS ChatRoomTopChromeViews.swift:146-153): the notice chat and a discussion room show no empty notice.
  const bodyNotice = closed ? chatRestrictedNotice() : !dialog ? pending ? tr('첫 메시지를 보내면 대화가 시작됩니다.') : tr('대화를 찾을 수 없습니다.')
    : history.status === 'loading' && !entries.length ? null : history.status !== 'ready' && !entries.length ? history.message || tr('대화를 불러오지 못했습니다.') : historyReady && !entries.length && !service && !dialog.discussion ? tr('아직 메시지가 없습니다.') : ''

  // P2 gaps-6 ★2: files dragged anywhere on the chat — the field's bar too — show the drop areas over all of it.
  return <section ref={section} className="history-widget" data-chat-picture={themeVariables ? shownTheme : undefined} style={themeVariables ?? undefined} aria-label={tr('{0} 대화', [title])} onDragEnter={dragOver} onDragOver={dragOver} onDrop={drop}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(null) }}
    // P2 gaps-6 #6 (tdesktop chooseAttach on Ctrl+O, history_widget.cpp:9318-9320): one window of every file, the drop's box after.
    onKeyDown={event => { if (canAttach && attachKey(event.nativeEvent, platform)) { event.preventDefault(); void pickFiles(accountUid, chatId, 'any', () => reply.selection) } }}>
    {/* Backlog 403: the background is the whole column's, as tdesktop paints it for the chat widget's width and the window
        content's height (window/section_widget.cpp:364-387); the bars and the composer lie on it and do not change its size. */}
    <div className="history-backdrop" aria-hidden="true">
      <BackgroundSurface value={surface} scope={scope} />
      <ThemeMotion key={chatId} theme={shownTheme} sent={ownSends} on={surface.preset === 'theme'} />
    </div>
    <header className={`top-bar${leftmost ? ' leftmost' : ''}`}>
      {oneColumn && !barShown && <button className="icon-button back-button" aria-label={tr('대화 목록으로')} onClick={() => controller.closeChat()}><ArrowLeft size={22} />
        {backBadge && backBadge.count > 0 && <span className={`back-badge${backBadge.muted ? ' muted' : ''}`} aria-label={tr('읽지 않은 메시지 {0}개', [backBadge.count])}>{backBadgeText(backBadge.count)}</span>}</button>}
      {barShown ? <SelectionBar buttons={barButtons} onForward={() => showShareBox(accountUid, selected, undefined, () => setSelection(null))}
        onDelete={() => { void removeMessages(selected) }} onCancel={() => setSelection(null)} /> : <>
        {/* B408 S2: the other person's picture carries their stories' ring, and a press on it opens them (tdesktop
            TopBarWidget); the name beside it still opens the chat's profile. */}
        {storyEntry && dialog && storyPeer && <PeerStoryRing accountUid={accountUid} peerUid={storyPeer} name={dialog.title} entry={storyEntry}>
          <PeerAvatar id={dialog.id} name={dialog.title} image={dialog.avatar} surface="dialogs" size={32} priority />
        </PeerStoryRing>}
        <button type="button" className="top-bar-peer" onClick={() => { if (dialog) controller.toggleRight('info') }}>
          {storyEntry && storyPeer ? null : saved ? <SelfAvatar accountUid={accountUid} size={36} />
            : dialog ? <PeerAvatar id={dialog.id} name={dialog.title} image={secret ? null : dialog.avatar} surface="dialogs" kind={secret ? 'secret' : undefined} size={36} priority /> : pending ? <PeerAvatar id={chatId} name={title} image={pending.avatar ?? null} surface="dialogs" size={36} priority /> : <Avatar name={title} size={36} />}
          <span className="top-bar-title"><strong className={`top-bar-name${secret ? ' secret' : ''}`}>{saved ? <SelfName name={title} /> : <span className="ellipsis">{title}</span>}{secret && <SecretLock />}{titleOfficial && <OfficialMark kind={titleOfficial} size={15} className="title-official" />}</strong>{subtitle && <span className={`ellipsis${connecting ? ' connecting' : typing && subtitle === typing ? ' typing' : peerPresence?.online && subtitle === peerPresence.text ? ' online' : ''}`}>{connecting && <Spinner size={12} />}{subtitle}</span>}</span>
        </button>
        {dialog && !secret && <button className={`icon-button${right === 'search' ? ' active' : ''}`} aria-label={tr('대화 안 검색')} aria-pressed={right === 'search'} disabled={!historyReady} onClick={() => controller.toggleRight('search')}><Search size={20} /></button>}
        {dialog && <button className={`icon-button${right === 'info' ? ' active' : ''}`} aria-label={tr('정보')} aria-pressed={right === 'info'} onClick={() => controller.toggleRight('info')}><Info size={20} /></button>}
        <button className="icon-button" aria-label={tr('더 보기', [], 'menu')} onClick={event => openMore(pointFor(event, event.currentTarget))}><EllipsisVertical size={20} /></button>
      </>}
    </header>
    {dialog && dialog.kind === 'direct' && !service && !barShown && <PeerBar accountUid={accountUid} dialog={dialog} />}
    {dialog && !secret && <PinnedBar accountUid={accountUid} chatId={chatId} follow={pinFollow} onJumped={jumpedToPin} />}
    {dialog && forum && <CategoryBar accountUid={accountUid} chatId={chatId} forum={forum} selected={forumSelected}
      owner={dialog.kind === 'group' && dialog.createdBy === accountUid && !dialog.discussion} />}
    <PlaybackBar accountUid={accountUid} chatId={chatId} />
    {dialog?.historyMessage && <p className="history-banner" role="status">{dialog.historyMessage}</p>}
    <div className="history" ref={historyBox} data-copy-protected={copyProtected || undefined} onKeyDown={typeIntoComposer}>
      {scrollDate.value && <div className={`history-floating-date${scrollDate.value.shown ? ' shown' : ''}`}>
        <button type="button" className="service-pill" tabIndex={scrollDate.value.shown ? 0 : -1} title={tr('날짜로 이동')}
          onClick={() => { if (dialog && !secret && historyReady) showDateJumpBox(accountUid, chatId, scrollDate.value!.time) }}>{serviceDate(scrollDate.value.time)}</button>
      </div>}
      <div ref={scroll} className={`history-scroll${selection !== null ? ' selecting' : ''}`} onWheel={onWheel} onScroll={onScroll} tabIndex={-1} data-region-focus aria-busy={paging || history.status === 'loading'}>
        <div className={`history-inner${settled ? '' : ' settling'}`} style={{ height: `calc(${virtual.getTotalSize()}px - var(--reveal, 0px))`, marginTop: Math.max(0, viewport - virtual.getTotalSize()) }}>
          {!closed && virtual.getVirtualItems().map(item => {
            const entry = entries[item.index]!, layout = layouts[item.index]!
            return <div key={item.key} data-index={item.index} ref={virtual.measureElement} className="history-row" style={{ transform: `translateY(${item.start}px)` }}>
              {layout.date && <div className="history-date"><button type="button" className="service-pill" title={tr('날짜로 이동')}
                onClick={() => { if (dialog && !secret && historyReady) showDateJumpBox(accountUid, chatId, entry.time) }}>{serviceDate(entry.time)}</button></div>}
              {layout.unread && <div className="history-unread-bar" role="separator" aria-label={tr('새 메시지', [], 'divider')}>{tr('새 메시지', [], 'divider')}</div>}
              {/* B409: one view for a message on its way and for its server copy (tdesktop HistoryItem::setRealId), so the
                  answer changes the row's state and not the row (localChatMessage). */}
              {entry.kind === 'message'
                ? <MessageView accountUid={accountUid} chatId={chatId} message={entry.message} own={entry.own} layout={layout} read={entry.own ? readState(entry.message) : 'sent'}
                  selecting={selection !== null || dragPreview !== null} selected={dragPreview?.ids.has(entry.message.id) ? dragPreview.choose : selection?.includes(entry.message.id) ?? false} highlighted={highlight?.id === entry.message.id} pinned={pinnedIds.has(entry.message.id)}
                  counted={counted && entry.own} unread={messageUnread(tally, entry.message, entry.own)}
                  autoTranslate={autoTranslateOn} onMenu={openMessageMenu} onReply={replyByDoubleClick} onJumpReply={jumpReply} onOpenMedia={openMedia} onToggle={toggleSelected} onReaction={react} />
                : <MessageView accountUid={accountUid} chatId={chatId} message={localChatMessage(entry.item, accountUid, entry.item.replyToId ? history.replyQuotes?.[entry.item.replyToId] ?? { state: 'loading' } : undefined)}
                  own layout={layout} read="sent" selecting={selection !== null || dragPreview !== null} selected={false} highlighted={false} autoTranslate={autoTranslateOn}
                  onMenu={openMessageMenu} onReply={replyByDoubleClick} onJumpReply={jumpReply} onOpenMedia={openMedia} onToggle={toggleSelected} onReaction={react}
                  counted={counted} unread={tally?.others ?? 0}
                  outgoing={{ item: entry.item, onMenu: openLocalMenu, onCancel: cancelUpload }} />}
            </div>
          })}
        </div>
        {paging && <div className="history-paging"><Spinner size={18} /></div>}
      </div>
      <SwipeBack frames={swipeFrame} />
      <SwipeReply frames={swipeFrame} row={() => swipeTarget.current?.row ?? null} host={() => historyBox.current} />
      {/* B103: a chat this session has not read yet shows its background and the composer while its first messages come,
          as tdesktop's paintEvent does with no history yet (history_widget.cpp:11398) — no spinner. */}
      {bodyNotice && <div className="history-notice" role="status">
        <span className="service-pill">{bodyNotice}</span>
        {history.status === 'error' && dialog && <button className="button secondary" onClick={() => { void window.morse.latestHistory(accountUid, chatId).then(applyHistory).catch(() => {}) }}>{tr('다시 불러오기')}</button>}
      </div>}
      {/* P2 gaps-4 #4: tdesktop's corner button for unread reactions (history_view_corner_buttons.cpp:491-499) — one a room here. */}
      {historyReady && dialog?.unseenReaction && <button className={`history-reaction${away || history.newerAvailable ? ' raised' : ''}`} aria-label={tr('새 반응으로 이동')} title={tr('새 반응으로 이동')}
        onClick={() => { void jumpToMessage(dialog.unseenReaction!.messageId) }}><Heart size={20} /></button>}
      {historyReady && (away || history.newerAvailable || returnId !== null) && <button className="history-down" aria-label={withUnread(returnId !== null ? tr('답장으로 돌아가기') : tr('최근 메시지로 이동'), dialog?.unreadCount ?? 0)} onClick={event => { if (returnId !== null && !event.metaKey && !event.ctrlKey) goBack(returnId); else void jumpLatest() }}>
        <ArrowDown size={22} />{(dialog?.unreadCount ?? 0) > 0 && <span>{unreadCounterText(dialog!.unreadCount)}</span>}
      </button>}
    </div>
    {/* B113: a read-only chat has no composer; its place holds the mute, as tdesktop's broadcast channel bar (muteUnmute). */}
    {service && dialog ? <div className="compose compose-readonly">
      <button type="button" className="button flat block" onClick={() => { void setChatFlag(accountUid, dialog.id, { muted: !dialog.muted }) }}>{dialog.muted ? tr('알림 켜기') : tr('알림 끄기')}</button>
    </div>
    : (dialog || pending) && <Compose accountUid={accountUid} chatId={chatId} dialog={dialog} pending={!dialog && Boolean(pending)} outgoing={outgoing} reply={reply} editing={editing}
      onCancelEdit={() => setEditing(null)} onEditAgain={editAgain} onTyped={() => { typedHere.current = true }}
      onRemoveEdited={message => { void removeMessages([message]) }}
      onEditLast={() => {
        // P2 gaps-58 E1 (history_widget.cpp:9276-9293 · history.cpp:3871-3874): off the latest, or with a message still going, ↑ only scrolls.
        const tail = [...entries].reverse().find(entry => entry.kind === 'message' || entry.kind === 'local')
        if (history.newerAvailable || (tail?.kind === 'local' && !deliveryFailed(tail.item.state))) { scroll.current?.scrollBy({ top: -historyKeyStep }); return }
        const last = [...entries].reverse().find(entry => entry.kind === 'message' && entry.own && entry.message.kind === 'text' && !entry.message.note && !forwardedCopy(entry.message) && canMutate(entry.message, dialog))
        if (last?.kind === 'message') setEditing(last.message)
      }}
      onSent={() => { const cut = cutEntryJump(); sentRelease.current?.(); bottom.current = true; if (cut || current.current.newerAvailable) void jumpLatest(cut) }}
      onPressed={pressedSend} onPressSettled={pressSettled}
      onScrollHistory={direction => { scroll.current?.scrollBy({ top: direction * historyKeyStep }) }}
      onReplyStep={direction => {
        // P2 gaps-4 #3 (tdesktop replyToPreviousMessage / replyToNextMessage, history_widget.cpp:9373-9451): among the loaded
        // messages that can be replied to, the one before or after the reply (from none, the last); past the last, the
        // reply goes. The message is shown and lit, as controller()->showMessage does there.
        const replyable = entries.flatMap(entry => entry.kind === 'message' && canReply(entry.message) ? [entry.message] : [])
        const step = replyStep(replyable.map(message => message.id), reply.selection?.messageId ?? null, direction)
        if (!step) return false
        if (step === 'clear') { void window.morse.cancelReply(accountUid, chatId, reply.selection!.selectionId).catch(() => {}); return true }
        const target = replyable.find(message => message.id === step)!
        document.querySelector(`.history-message[data-message-id="${CSS.escape(step)}"]`)?.scrollIntoView({ block: 'nearest' })
        highlightMessage(step)
        void selectReply(target)
        return true
      }}
      onJumpTo={messageId => { void jumpToMessage(messageId) }} />}
    {dragging !== null && <div className="drop-overlay">
      {canAttach ? <>
        {!dropFilesOnly && <div className={`drop-zone${dragging === 'media' ? ' active' : ''}`} data-drop-mode="media"><Images size={40} /><strong>{tr('사진·동영상으로 보내기')}</strong><span>{tr('압축된 미리보기로 보냅니다')}</span></div>}
        {/* P2 gaps-59 D1 (history_drag_area.cpp:166-168): a file-only drag gives «파일로 보내기» the whole chat. */}
        <div className={`drop-zone${dropFilesOnly ? ' full' : ''}${dragging === 'file' ? ' active' : ''}`} data-drop-mode="file"><FileIcon size={40} /><strong>{tr('파일로 보내기')}</strong><span>{tr('압축하지 않고 보냅니다')}</span></div>
      </> : <div className="drop-zone disabled"><strong>{tr('지금은 이 대화에 첨부할 수 없습니다')}</strong></div>}
    </div>}
  </section>
}

// gaps-4 #14: who has read one's own group message, by name (main's messageReaders — the room it already follows); a name's
// initial only, so a discussion's owner, named as the room, shows no photo of their own. #87: and when each read it, as
// tdesktop's «Seen by» list (api_who_reacted.cpp readParticipantDate) — none while this account hides its own read time.
// P2 gaps-89 R2 (history_view_context_menu.cpp:2531-2541 → ShowReactionParticipantInfo): a reader opens as a person, as the
// reactions list does — not in a channel's discussion room (`people: false`), not a withdrawn account. R1 (FormatReadDate,
// api_who_reacted.cpp:702-727): the read time today, yesterday or on its date, always with the time. R6 (review 18:4x):
// the person's photo by UserAvatar's rule, as the reactions list; a discussion room's from the room alone (roomOnly).
function ReadersBox({ accountUid, chatId, messageId, people, close }: { accountUid: string; chatId: string; messageId: string; people: boolean; close(): void }) {
  const gone = withdrawnIn(dialogById(desktop.value, chatId), accountUid)
  const [readers, setReaders] = useState<{ uid: string; name: string; readAt?: number | null }[] | null>(null)
  useEffect(() => {
    let alive = true
    void window.morse.messageReaders(accountUid, chatId, messageId).then(list => { if (alive) setReaders(list) }, reason => { if (alive) { controller.toast(errorText(reason, tr('목록을 불러오지 못했습니다.')), 'error'); close() } })
    return () => { alive = false }
  }, [accountUid, chatId, messageId])
  return <Box title={tr('읽은 사람')} width={360} onClose={close} buttons={<button className="button flat" onClick={close}>{tr('닫기')}</button>}>
    <div className="peer-list">{readers === null ? <div className="empty-state"><Spinner size={22} /></div>
      : !readers.length ? <div className="empty-state">{tr('아직 아무도 읽지 않았어요.')}</div>
      : readers.map(reader => {
        const row = <><UserAvatar uid={reader.uid} name={reader.name} size={36} roomOnly={!people} /><span className="peer-row-text"><strong className="ellipsis">{reader.name}</strong>
          {typeof reader.readAt === 'number' && <small>{tr('{0}에 읽음', [savedFromTime(reader.readAt)])}</small>}</span></>
        return people && !gone.has(reader.uid) ? <button key={reader.uid} type="button" className="peer-row" onClick={() => { close(); controller.openPersonInfo(reader.uid, reader.name) }}>{row}</button>
          : <div key={reader.uid} className="peer-row">{row}</div>
      })}</div>
  </Box>
}

function DeleteMessagesBox({ count, forEveryone, forMe, direct, name, choose, close }: { count: number; forEveryone: boolean; forMe: boolean; direct: boolean; name?: string; choose(value: 'everyone' | 'me'): void; close(): void }) {
  return <Box title={count > 1 ? tr('{0}개 메시지 삭제', [count]) : tr('메시지 삭제')} width={360} onClose={close} buttons={<button className="button flat" onClick={close}>{tr('취소')}</button>}>
    <p className="box-text">{tr('삭제된 메시지는 복구할 수 없어요.')}</p>
    <DeleteChoice rows={[
      forEveryone && { label: tr('모두에게 삭제'), detail: direct ? (name ? tr('{0} 화면에서도 삭제돼요', [name]) : tr('상대방 화면에서도 삭제돼요')) : tr('모든 멤버의 화면에서 삭제돼요'), danger: true, choose: () => { choose('everyone'); close() } },
      forMe && { label: tr('나에게만 삭제'), detail: tr('내 화면에서만 삭제돼요'), choose: () => { choose('me'); close() } }
    ]} />
  </Box>
}

export function chooseDeletion(count: number, forEveryone: boolean, direct: boolean, forMe = true, name?: string): Promise<'everyone' | 'me' | null> {
  return new Promise(resolve => {
    let settled = false
    const settle = (value: 'everyone' | 'me' | null): void => { if (!settled) { settled = true; resolve(value) } }
    controller.showLayer(close => <DeleteMessagesBox count={count} forEveryone={forEveryone} forMe={forMe} direct={direct} name={name} choose={settle} close={() => { settle(null); close() }} />, { onClose: () => settle(null) })
  })
}

// A secret room's media is never saved (iOS hides «저장» there).
function mediaSavable(dialog: DialogSummary | null): boolean { return Boolean(dialog && dialog.kind !== 'secret') }

// F2: «폴더에서 보기» for a file that is here (tdesktop lng_context_show_in_folder, shown for a loaded document only).
// `ready`: whether the file is here, as the chat's bubble left it (file-states.ts) unless the caller knows it itself (#76).
export function showInFolderItem(accountUid: string, chatId: string, message: ChatMessage, index: number, ready = fileReady(chatId, message.id, index)) {
  if (message.kind !== 'file' || !ready) return null
  // P2 gaps-21 ★14 (history_view_context_menu.cpp:491-495): «Show in Finder» on a Mac.
  return { label: desktop.value?.platform === 'macOS' ? tr('Finder에서 보기') : tr('폴더에서 보기'), icon: <FolderOpen size={18} />, onSelect: () => {
    void window.morse.showFileInFolder(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index })
      .catch(reason => controller.toast(errorText(reason, tr('파일을 열지 못했습니다.')), 'error'))
  } }
}

export async function saveAttachment(accountUid: string, chatId: string, message: ChatMessage, index: number): Promise<void> {
  const requestId = crypto.randomUUID()
  try {
    await window.morse.openMedia(accountUid, chatId, { requestId, messageId: message.id, version: message.version, index })
    const saved = await window.morse.saveMedia(accountUid, requestId)
    if (saved) savedToast(saved)
  } catch (reason) { controller.toast(errorText(reason, tr('파일을 저장하지 못했습니다.')), 'error') }
  finally { void window.morse.closeMedia(accountUid, requestId).catch(() => {}) }
}

export async function copyAttachmentImage(accountUid: string, chatId: string, message: ChatMessage, index: number): Promise<void> {
  const requestId = crypto.randomUUID()
  try {
    const ready = await window.morse.openMedia(accountUid, chatId, { requestId, messageId: message.id, version: message.version, index })
    if (!ready.url || ready.presentation !== 'image') throw new Error(tr('이미지를 복사하지 못했습니다.'))
    await copyImage(ready.url)
  } catch (reason) { controller.toast(errorText(reason, tr('이미지를 복사하지 못했습니다.')), 'error') }
  finally { void window.morse.closeMedia(accountUid, requestId).catch(() => {}) }
}

export async function saveSticker(accountUid: string, chatId: string, message: ChatMessage): Promise<void> {
  try {
    // B210: main faves the message's sticker document (or registers its bytes first, for one sent before references).
    tellFavourite(await window.morse.faveStickerMessage(accountUid, chatId, message.id, message.version))
  } catch (reason) { controller.toast(errorText(reason, tr('처리하지 못했습니다. 다시 시도해 주세요.')), 'error') }
}

// B327b: the server's list of this room's messages deleted for me is full — this device has it, the account's others
// not; «기록 비우기(나에게만)» clears the rest everywhere (contract §2-1 TOO_MANY_HIDDEN).
export function hideAnswered(answer: 'done' | 'too-many'): void {
  if (answer === 'too-many') controller.toast(tr('이 대화에서 나에게만 삭제한 메시지가 너무 많아 다른 기기에서는 그대로 보여요. 모든 기기에서 지우려면 «대화 기록 삭제»에서 «나에게만 삭제»를 골라 주세요.'))
}
