import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fieldHeight } from '../history/field-height'
import { EndFollower, atEnd as endReached } from '../history/keep-bottom'
import { ArrowDown, BellOff, ArrowLeft, CheckCheck, CircleAlert, Clock, Copy, Download, EllipsisVertical, File as FileIcon, Film, Flag, Forward, Image as ImageIcon, Mic, Pencil, Pin, PinOff, Plus, Reply, RotateCcw, Search, Send, ShieldOff, Smile, Star, Timer, Trash2, UserPlus, X } from 'lucide-react'
import { shownWords } from '../../../shared/event-date'
import { channelReactors, inquiryChatMessage, inquiryQueueChatId, inquiryReadMark, maxInquiryText, ownedChannelDiscussion, type InquiryMessageItem } from '../../../shared/channel-inquiries'
import type { ChatMessage } from '../../../shared/model'
import type { ReadCursor } from '../../../shared/read-receipts'
import { inquiryBarAfterOpen, inquiryBarAtEntry, inquiryFirstUnread, inquiryNewestPlace, type InquiryBar } from './inquiry-entry'
import { placeOnTop, placeShift, type KeptPlace } from './inquiry-place'
import { canForwardMessage, forwardedCopy } from '../../../shared/forward'
import { maxForwardMessages } from '../../../shared/forward-batch'
import { showShareBox } from '../boxes/share-box'
import { prepareChannelPostPhoto } from '../photos/prepare-channel-post-photo'
import { composingKey } from '../../../shared/shortcuts'
import { useDesktop } from '../app/store'
import { controller, useUi } from '../app/ui'
import { dialogTime, errorText, messageTime, positionTime, rowUnreadText, sameDay, serviceDate, unreadCounterText, withUnread } from '../app/format'
import { copyText } from '../app/clipboard'
import { clearedFields, trackWrite } from '../app/drafts'
import { FieldDraftKeeper } from '../app/field-draft'
import { ReadFailed, Spinner, TextField } from '../ui/controls'
import { SendingClock } from '../ui/sending-clock'
import { Box, confirmBox } from '../ui/layers'
import { keptWords, showWordsBox, useBoxWords, type BoxWords, type KeptWords } from '../ui/words-box'
import { popupMenu, pointFor, type MenuEntry } from '../ui/popup-menu'
import { blockInquiryPerson, InquiryUnblockBar, unblockInquiryPerson, useInquiryBlocked } from './inquiry-block'
import { deleteInquiryRoom } from './inquiry-delete'
import { learnTranslationGates, translateOtherEntry, translationMenuEntry } from '../app/translations'
import { showInquiryThread } from './channel-ui'
import { SwipeBack, useSwipeBack } from '../history/use-swipe'
import { UserAvatar } from '../ui/user-avatar'
import { ActionRow, ContactProfile } from '../info/info-panel'
import { showReportBox } from '../boxes/report-box'
import { Avatar, PeerAvatar } from '../ui/avatar'
import { MessageView, type MessageLayout } from '../history/message'
import { localChatMessage } from '../history/local-media'
import { historyEntries } from '../history/history-entries'
import { rememberReaction } from '../app/quick-reaction'
import { chooseDeletion, hideAnswered, ReactionStrip, saveAttachment, saveSticker, showInFolderItem } from '../history/history-widget'
import { EntityPanel } from '../history/entity-panel'
import { StickerSheetPlace } from '../history/sticker-sheet-target'
import type { LocalOutgoing } from '../../../shared/delivery'
import { showMediaViewer } from '../media/media-viewer'
import { useInquiryStrip } from './inquiry-strip'
import { showAttachmentBox } from '../boxes/send-files-box'
import { showInquiryAutoDeleteBox } from '../boxes/auto-delete-box'
import { DeferredButton, showDeferredList, showScheduleBox } from '../history/deferred-send'
import type { DeferredItem } from '../../../shared/deferred-send'
import { autoDeleteSummary } from '../../../shared/chat-auto-delete'
import { InquiryVoiceBar, type InquiryVoiceSend } from './inquiry-voice'
import { RecordButton, useRecordChoice, type HeldRef } from '../history/record-button'
import { showsRecordButton } from '../history/record-availability'
import { RoundVideoRecorder, type RoundVideoTarget } from '../history/round-video-record'
import { restingPlace, useResting } from '../history/resting-recording'
import { useInquiryPending, useInquirySendState, type PendingEntry } from './inquiry-sends'
import { tr } from '../../../shared/i18n'
import { windowReading } from '../app/reading-window'
import { useShortcut } from '../app/shortcuts'
import { selectionBarButtons, selectionBarShown } from '../../../shared/message-selection'
import { messageMenu, type MessageMenuRows } from '../../../shared/message-menu-order'
import { SelectionBar } from '../history/selection-bar'
import { linkLabel, useShownConnection } from '../app/connection'
const noScheduled: DeferredItem[] = []

function InquiryList({ accountUid, channelId }: { accountUid: string; channelId: string }) {
  const [requestId] = useState(() => crypto.randomUUID()), [asked, setAsked] = useState(0)
  useEffect(() => {
    void window.morse.openInquiryList(accountUid, { requestId, channelId }).catch(reason => controller.toast(errorText(reason, tr('문의 목록을 불러오지 못했습니다.')), 'error'))
    return () => { void window.morse.closeInquiryList(accountUid, requestId).catch(() => {}) }
  }, [accountUid, channelId, requestId, asked])
  const list = useDesktop(state => { const value = state?.channelInquiries?.list; return value?.requestId === requestId ? value : null })
  // iOS MorseChannelInquiryFolderViewController: the channel's discussion room is the folder's first row —
  // the room has no row of its own in the chat list, and this is the way into it from there.
  const discussion = useDesktop(state => state?.dialogs.find(dialog => ownedChannelDiscussion(dialog, accountUid) === channelId) ?? null)
  const room = discussion ? <button type="button" className="inquiry-row" onClick={() => controller.openChat(discussion.id)}>
    <PeerAvatar id={discussion.id} name={discussion.title} image={discussion.avatar} size={42} surface="dialogs" />
    <span className="inquiry-row-body">
      <span className="inquiry-row-line"><strong className="ellipsis">{tr('토론방')}</strong><time>{discussion.topCleared ? '' : dialogTime(positionTime(discussion.top))}</time></span>
      <span className="inquiry-row-line"><span className="inquiry-row-preview ellipsis">{discussion.preview || tr('메시지 없음')}</span>
        {discussion.unreadCount > 0 && <span className="inquiry-row-badge">{rowUnreadText(discussion.unreadCount)}</span>}</span>
    </span>
  </button> : null
  if (!list || (list.status === 'loading' && !list.items.length)) return room ? <div className="inquiry-list">{room}</div> : <div className="empty-state"><Spinner size={22} /></div>
  if (list.status === 'error') return <ReadFailed text={list.message || tr('문의 목록을 불러오지 못했습니다.')} again={() => setAsked(count => count + 1)} />
  if (!list.items.length && !room) return <div className="empty-state">{tr('아직 받은 1:1 문의가 없습니다.')}</div>
  return <div className="inquiry-list">{room}{list.items.map(item => <InquiryListRow key={item.id} accountUid={accountUid} channelId={channelId} item={item} />)}</div>
}
// iOS MorseInquiryListUIKitCell (1f27102b): an inquiry's row marks a message of mine that did not go beside the name,
// and a clock under the time while one is on its way, as a chat's row does.
function InquiryListRow({ accountUid, channelId, item }: { accountUid: string; channelId: string; item: import('../../../shared/channel-inquiries').InquirySummary }) {
  const sends = useInquirySendState(accountUid, item.id)
  // B495: the owner's row offers «문의 삭제» as the asking side's row in the chat list does (inquiry-delete.ts).
  return <button type="button" className="inquiry-row" onClick={() => showInquiryThread(channelId, item.id)}
    onContextMenu={event => { event.preventDefault(); popupMenu.open(pointFor(event, event.currentTarget), [
      { label: tr('문의 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void deleteInquiryRoom(accountUid, item.id, item.peerName) } }]) }}>
    <UserAvatar uid={item.peerUid} name={item.peerName} size={42} image={item.photo} />
    <span className="inquiry-row-body">
      <span className="inquiry-row-line"><strong className="ellipsis">{item.peerName}</strong>
        {sends.failed && <CircleAlert size={14} className="dialog-row-failed" aria-label={tr('보내지 못한 메시지가 있습니다')} />}<time>{item.cleared ? '' : dialogTime(item.lastMessageAt)}</time></span>
      <span className="inquiry-row-line"><span className="inquiry-row-preview ellipsis">{item.lastMessage || tr('메시지')}</span>
        {sends.sending && <SendingClock size={12} className="dialog-row-sending" label={tr('보내는 중')} />}
        {item.unread > 0 && <span className="inquiry-row-badge">{rowUnreadText(item.unread)}</span>}</span>
    </span>
  </button>
}

function EditMessageBox({ initial, words, kept, close, save }: { initial: string; words: BoxWords; kept: KeptWords; close(): void; save(text: string): Promise<void> }) {
  const [value, setValue] = useState(kept.text ?? initial), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const box = useBoxWords(words, value, initial, busy, kept), end = (): void => { box.end(); close() }
  async function submit(): Promise<void> {
    if (busy || !value.trim()) return
    if (value === initial) { end(); return }
    setBusy(true)
    try { await save(value); end() }
    catch (reason) { setError(errorText(reason, tr('메시지를 편집하지 못했습니다.'))) }
    finally { setBusy(false) }
  }
  return <Box title={tr('메시지 편집', [], 'one')} width={400} onClose={() => words.leave()} buttons={<>
    <button className="button flat" disabled={busy} onClick={end}>{tr('취소')}</button>
    <button className="button flat" disabled={busy || !value.trim()} onClick={() => { void submit() }}>{tr('저장')}</button>
  </>}>
    <TextField label={tr('메시지')} value={value} maxLength={maxInquiryText} multiline rows={4} autoFocus invalid={Boolean(error)} onChange={next => { setValue(next); box.typed(next); setError('') }} onSubmit={() => { void submit() }} />
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

// An inquiry room is drawn with the chat's own message view (HistoryView::Message) - text, photos, videos,
// video messages, voice messages and files alike - so it looks and behaves exactly as a chat does. iOS sends
// all of them here (ChannelInquiryChatView). A location or an event keeps its title as the message text.
// A message being sent, drawn as a chat draws one of its own on the way (MessageView with its outgoing state, B409).
// One that did not go stays where it was, marked, until it is sent again or deleted (HistoryMessage failed state,
// iOS «다시 보내기»); only the message's own id goes again, so the server keeps one copy of it.
function inquiryLocal(entry: PendingEntry, inquiryId: string): LocalOutgoing {
  // The room's own order is when each was written (B90 keeps that order for a chat's outbox the same way).
  return { id: entry.id, chatId: inquiryId, sequence: entry.at, text: entry.text, createdAt: entry.at, state: entry.failed !== undefined ? 'failed' : entry.sent ? 'sent' : 'queued',
    reason: entry.failed ?? '', busy: entry.failed === undefined && !entry.sent, retryable: entry.failed !== undefined, ...(entry.media ? { media: entry.media } : {}) }
}
const attachWindowMs = 900 * 1000

// One inquiry room: messages from both sides and the reply composer.
function InquiryThread({ accountUid, channelId, inquiryId, fromList, oneColumn }: { accountUid: string; channelId: string; inquiryId: string; fromList: boolean; oneColumn?: boolean }) {
  const [requestId] = useState(() => crypto.randomUUID())
  useEffect(() => {
    void window.morse.openInquiryThread(accountUid, { requestId, inquiryId }).catch(reason => controller.toast(errorText(reason, tr('문의를 열지 못했습니다.')), 'error'))
    return () => { void window.morse.closeInquiryThread(accountUid, requestId).catch(() => {}) }
  }, [accountUid, inquiryId, requestId])
  const thread = useDesktop(state => { const value = state?.channelInquiries?.thread; return value?.requestId === requestId ? value : null })
  // P2 gaps-81 C5 (iOS ChannelInquiryChatView.swift:4760-4766): the header's second line says the connection first, as a chat's does.
  const shownConnection = useShownConnection(), connectionText = shownConnection !== 'ready' ? linkLabel(shownConnection) : ''
  // B493: the room was deleted while open — it closes, and only it (ui.ts closeInquiryRoom).
  const gone = thread?.gone === true
  useEffect(() => { if (gone) controller.closeInquiryRoom(inquiryId) }, [gone, inquiryId])
  // The channel's own picture, the one its row in the chat list already holds.
  const channelPhoto = useDesktop(state => state?.inquiryRows?.find(row => row.channelId === channelId)?.photo ?? null)
  const enterToSend = useDesktop(state => state?.preferences.enterToSend ?? true)
  const [text, setText] = useState(''), [picking, setPicking] = useState(false)
  // #713: what is typed here is written down as a chat's draft is, so leaving the room, the lock or a quit does not take it.
  const typed = useRef(''), keeper = useMemo(() => new FieldDraftKeeper(draft => window.morse.saveFieldDraft(accountUid, 'inquiry', inquiryId, draft)), [accountUid, inquiryId])
  // #1145: with the message they answer, as a chat's draft has its reply; it is chosen again once the room shows it.
  const [replyLeft, setReplyLeft] = useState<string | null>(null), replyLeftRef = useRef<string | null>(null); replyLeftRef.current = replyLeft
  const write = (next: string): void => {
    const answers = replyRef.current?.id ?? replyLeftRef.current ?? ''
    typed.current = next; setText(next); keeper.change(next.trim() || answers ? { messageId: answers, text: next } : null)
  }
  const draftRead = useRef(false)
  useEffect(() => {
    let live = true
    void window.morse.fieldDraft(accountUid, 'inquiry', inquiryId).then(draft => {
      if (live && draft && !keeper.touched) { keeper.loaded(draft); typed.current = draft.text; setText(draft.text); setReplyLeft(draft.messageId || null) }
    }).catch(() => {}).finally(() => { if (live) { draftRead.current = true; if (replyRef.current) write(typed.current) } })
    const release = keeper.hold(), empty = (): void => { replyRef.current = replyLeftRef.current = null; setReplyTo(null); setReplyLeft(null); write('') }
    clearedFields.add(empty)
    return () => { live = false; clearedFields.delete(empty); release() }
  }, [accountUid, inquiryId, keeper])
  const pending = useInquiryPending(accountUid, inquiryId)
  const [entities, setEntities] = useState(false)
  // P2 gaps-47 E2: the emoji panel stays once opened, hidden while closed (its place and search kept).
  const [entitiesSeen, setEntitiesSeen] = useState(false)
  useEffect(() => { if (entities) setEntitiesSeen(true) }, [entities])
  // The message this send answers, as a chat's composer keeps its reply.
  const [replyTo, setReplyTo] = useState<InquiryMessageItem | null>(null)
  // A recorder holds the send it was given, so what it answers is read from here and never from that older frame.
  const replyRef = useRef<InquiryMessageItem | null>(null); replyRef.current = replyTo
  // A selection of messages, as a chat keeps one: null while nothing is being selected.
  const [selection, setSelection] = useState<string[] | null>(null)
  const [recording, setRecording] = useState<false | 'voice' | 'video'>(false)
  // #869: what the app's lock took this room's recording bar away from is there again with the room.
  const place = restingPlace(accountUid, 'inquiry', inquiryId), resting = useResting(place)
  useEffect(() => { if (resting && !recording) { held.current = undefined; setRecording(resting.kind) } }, [resting, recording])
  // Telegram's record button, as in a chat: a click switches voice and video, a held press records (B401).
  const record = useRecordChoice()
  const held = useRef<HeldRef | undefined>(undefined), composeArea = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null)
  const barred = useInquiryBlocked(accountUid, thread), person = { channelId, uid: thread?.peerUid ?? '', name: thread?.title || tr('알 수 없는 사용자') }
  const items = thread?.items ?? [], ready = thread?.status === 'ready', pinnedIds = thread?.pinnedIds ?? []
  const waiting = pending.filter(entry => !items.some(item => item.id === entry.id))
  // B372: the room follows its end as a chat does (EndFollower, keep-bottom.ts): read at the bottom it follows a message
  // that arrives and a picture that is measured, a send from here takes it there, and read further up it keeps its
  // place with «최근 메시지로 이동». The newest message is watched rather than the count: the room keeps its newest 300
  // (channel-inquiries.ts), so past that a new message leaves the count as it was.
  const follower = useRef(new EndFollower()).current
  follower.reaches(!thread?.newerAvailable)
  const [away, setAway] = useState(false)
  const newest = items.at(-1)?.id ?? null, shown = items.length > 0 || waiting.length > 0
  // Review 16:1x (inquiry-entry.ts): decided once, on the first page of this open — the first unread under its bar, or
  // the end. Before the follower below, so the room stands there and the follower knows it is not at its end.
  const entry = useRef<{ id: string | null; placed: boolean } | null>(null)
  // Self-review 6 F5: decided on the first ready page even when it is empty — a message that comes while the room is open
  // is not its entry.
  // Plan 2026-11-15-inquiry-older-pages S2: a room waiting for the page around its first unread decides on that page;
  // one whose first unread could not be read opens at its end.
  const shownReady = ready && !thread?.entryWait
  if (entry.current === null && shownReady && thread) entry.current = { id: !thread.entryEnd && thread.unread > 0 && items.length ? inquiryFirstUnread(items, thread.readTill, thread.unread, !thread.newerAvailable) : null, placed: false }
  // Review 08:1x (reports/desktop/2026-11-16-around-fail.md §3): a room that opened at its end because its first unread
  // could not be read finds it once it is live again (main entryFound) — it stands there under its bar, as an unread entry
  // opens (a chat's #5-D late openAt).
  const foundSeq = useRef(0)
  let refound = false
  if (thread?.entryFound && thread.entryFound.seq !== foundSeq.current && shownReady) {
    foundSeq.current = thread.entryFound.seq
    entry.current = { id: thread.entryFound.id, placed: false }
    refound = true
  }
  const unreadEntryId = entry.current?.id ?? null
  // Review 22:4x (inquiry-entry.ts inquiryBarAfterOpen): after that, a room with no bar puts one over the first message that
  // comes while it is not read — the window behind or under a layer, or the list away from its end — as tdesktop's sublist
  // does; one read at its end in front gets none. The window's place is the follower's before this change is laid out.
  // B621 L6: a layer over the room (a viewer, a dialog) — tdesktop marks nothing read while one is shown (MainWindow::
  // markingAsRead, !_layer), as a chat does (visibleReadEnabled layers).
  const layers = useUi(state => state.layers.length)
  // Self-review 9 F1: what is new comes after the room's newest at its open — the first ready page (the live page) even
  // when the room then waits for the page around its first unread, whose own newest is older.
  const openedAt = useRef<ReadCursor | null | undefined>(undefined)
  if (openedAt.current === undefined && ready && thread) openedAt.current = inquiryNewestPlace(items)
  const bar = useRef<InquiryBar | null>(null)
  // Review 12:1x P2: a room stood at its read position (entryFound read) has no bar there; what comes after its open may get one.
  if (refound) bar.current = thread?.entryFound?.read ? inquiryBarAtEntry(null, items, openedAt.current ?? null) : null
  if (bar.current === null && entry.current) bar.current = inquiryBarAtEntry(entry.current.id, items, openedAt.current ?? null)
  // Self-review 16 F3: not while main still decides where the room's first unread is (its end shown, held 'waiting' or
  // 'network') — a bar put over a message that came meanwhile moved to the first unread once found, or went and came back
  // with the read position's entry. The first bar of the visit is the found one.
  const deciding = thread?.entryHeld === 'waiting' || thread?.entryHeld === 'network'
  if (bar.current && shownReady && thread && !deciding) {
    // Review 11:1x ①: a person away from the computer is not reading (markingAsRead's !isIdle) — what comes meanwhile is
    // under the bar. The view below is still given while away, as under a menu: main keeps it and reads with it once back.
    const reading = follower.following && !thread.newerAvailable && layers === 0 && windowReading()
    bar.current = inquiryBarAfterOpen(bar.current, items, thread.readTill, reading, !thread.newerAvailable)
  }
  const barId = bar.current?.id ?? null
  useLayoutEffect(() => {
    const element = list.current, at = entry.current
    if (!element || !at || at.placed || !at.id) return
    const row = [...element.querySelectorAll<HTMLElement>('[data-inquiry-message]')].find(item => item.dataset.inquiryMessage === at.id)
    if (!row) return
    at.placed = true
    element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top
    setAway(follower.scrolled(element) > 480)
  }, [newest, unreadEntryId])
  // Self-review 6 F2 (inquiry-place.ts): the place the room is read at, kept while its rows are away (a lock, a user
  // switch, a failed watch) and stood at again when they return — before the follower below.
  const rowsShown = Boolean(thread) && !(thread!.status === 'loading' && !items.length) && thread!.status !== 'error' && !thread!.entryWait && shown
  const rowsShownNow = useRef(rowsShown); rowsShownNow.current = rowsShown
  const keptPlace = useRef<KeptPlace | null>(null), rowsWere = useRef(false), rowsLost = useRef(false)
  useLayoutEffect(() => {
    const element = list.current
    if (!rowsShown) { if (rowsWere.current) rowsLost.current = true; rowsWere.current = false; return }
    rowsWere.current = true
    if (!element || !rowsLost.current) return
    rowsLost.current = false
    const place = keptPlace.current
    // Kept at its end, it goes back there with the follower.
    const row = place && [...element.querySelectorAll<HTMLElement>('[data-inquiry-message]')].find(item => item.dataset.inquiryMessage === place.id)
    if (!place || !row) return
    element.scrollTop += placeShift(place, row.getBoundingClientRect().top, element.getBoundingClientRect().top)
    setAway(follower.scrolled(element) > 480)
  }, [rowsShown])
  // Plan 2026-11-15-inquiry-older-pages S1: the page before the room's oldest message, read within 400 px of the top as a
  // chat reads up (history-widget.tsx loadOlder; tdesktop ListWidget::checkMoveToOtherViewer preloads within two screens).
  // The rows that come in above leave the top row where it was (tdesktop refreshRows → saveScrollState ·
  // restoreScrollState, history_view_list_widget.cpp:815-829 · :1383-1406).
  const onTop = useRef<KeptPlace | null>(null), paging = useRef(false), prepending = useRef(false)
  // S2: the page after the room's newest message in a window that does not reach it, read within a screen of its bottom
  // (tdesktop loadAfter; a chat's loadNewer). It is added below with the view kept where it is.
  const loadNewer = (): void => {
    if (paging.current || !thread?.newerAvailable || thread.status !== 'ready' || thread.entryWait) return
    paging.current = true
    void window.morse.inquiryNewer(accountUid, { requestId, inquiryId })
      .catch(reason => controller.toast(errorText(reason, tr('다음 메시지를 불러오지 못했습니다.')), 'error'))
      .finally(() => { paging.current = false })
  }
  const loadOlder = (): void => {
    if (paging.current || !thread?.hasMore || thread.status !== 'ready' || thread.entryWait) return
    paging.current = true; prepending.current = true
    void window.morse.inquiryOlder(accountUid, { requestId, inquiryId })
      .catch(reason => { prepending.current = false; controller.toast(errorText(reason, tr('이전 메시지를 불러오지 못했습니다.')), 'error') })
      .finally(() => { paging.current = false })
  }
  const oldest = items[0]?.id ?? null
  useLayoutEffect(() => {
    const element = list.current, above = onTop.current
    if (!element || !prepending.current) return
    prepending.current = false
    const row = above && [...element.querySelectorAll<HTMLElement>('[data-inquiry-message]')].find(item => item.dataset.inquiryMessage === above.id)
    if (!above || !row) return
    element.scrollTop += placeShift(above, row.getBoundingClientRect().top, element.getBoundingClientRect().top)
  }, [oldest])
  const onListScroll = (): void => {
    const element = list.current
    // No rows on screen (the spinner, a notice): the scroll clamping to 0 is not where the room is read.
    if (!element || !rowsShownNow.current) return
    const distance = follower.scrolled(element)
    setAway(distance > 480)
    const place = placeOnTop([...element.querySelectorAll<HTMLElement>('[data-inquiry-message]')].map(row => {
      const box = row.getBoundingClientRect()
      return { id: row.dataset.inquiryMessage ?? '', top: box.top, bottom: box.bottom }
    }), element.getBoundingClientRect().top)
    // Review 19:5x (O2): kept at its very end only (keep-bottom.ts atEnd), where the follower takes it back.
    keptPlace.current = endReached(distance) ? null : place
    onTop.current = place
    if (element.scrollTop < 400) void loadOlder()
    else if (distance < element.clientHeight) void loadNewer()
  }
  useLayoutEffect(() => { const element = list.current; if (element) follower.changed(element, waiting.length) }, [newest, waiting.length])
  // Self-review 9 P3 (review 17:4x ④): read down to the room's newest (newer()), the end is reached with no scroll — where the
  // list is read is looked at again, so a message that comes next to a room read at its end follows it without a bar.
  const reachedEnd = !thread?.newerAvailable
  useLayoutEffect(() => { const element = list.current; if (element && reachedEnd && rowsShownNow.current) setAway(follower.scrolled(element) > 480) }, [reachedEnd])
  // Review 14:4x: a search result opened here (main read around it if the window did not hold it) stands in the middle of
  // the list and is marked for a moment, as a chat's search result is (focusMessageId); after the follower, so a window
  // that reached the newest is not taken back to its end.
  const [focused, setFocused] = useState<string | null>(null)
  const mark = (id: string): (() => void) => {
    setFocused(id)
    const timer = setTimeout(() => setFocused(current => current === id ? null : current), 1600)
    return () => clearTimeout(timer)
  }
  const focus = thread?.focus
  useLayoutEffect(() => {
    const element = list.current
    if (!element || !focus) return
    const row = [...element.querySelectorAll<HTMLElement>('[data-inquiry-message]')].find(item => item.dataset.inquiryMessage === focus.id)
    if (!row) return
    if (entry.current) entry.current.placed = true
    row.scrollIntoView({ block: 'center' })
    setAway(follower.scrolled(element) > 480)
    return mark(focus.id)
  }, [focus?.seq])
  // S2: a message sent from a window that does not reach the newest takes the room to its end, where it goes (tdesktop
  // showAtEnd on a send).
  const sentCount = useRef(waiting.length)
  useEffect(() => {
    if (waiting.length > sentCount.current && thread?.newerAvailable) toLatest()
    sentCount.current = waiting.length
  }, [waiting.length])
  // Self-review 7 R2 (review 15:3x): «최근 메시지로 이동» or a send from such a window goes to the room's end — once the
  // live page is here, the room stands at its bottom (tdesktop showAtEnd: around the end, read again, then at the end).
  // The view's own scroll in between is not «at the end» (followsBottom with newerAvailable), so the room keeps the request.
  const toEnd = useRef(false)
  // Review 08:4x (as Android's ↓): ↓ is the person choosing the room's end — a room holding its reading lets it go (main
  // latest; at the live page already, said as the person's input at its end).
  const goDown = (): void => {
    const element = list.current
    if (thread?.newerAvailable) toLatest()
    else if (thread?.entryHeld) void window.morse.inquiryReadView(accountUid, { requestId, inquiryId }, { seenId: null, atBottom: true, person: true }).catch(() => {})
    if (element) follower.toBottom(element)
  }
  const toLatest = (): void => { toEnd.current = true; void window.morse.inquiryLatest(accountUid, { requestId, inquiryId }).catch(() => { toEnd.current = false }) }
  useLayoutEffect(() => {
    const element = list.current
    if (!toEnd.current || thread?.newerAvailable || !element) return
    toEnd.current = false
    follower.toBottom(element); setAway(false)
  }, [thread?.newerAvailable, newest])
  useLayoutEffect(() => {
    const element = list.current, inner = element?.querySelector<HTMLElement>('.inquiry-inner')
    if (!element || !inner) return
    const observer = new ResizeObserver(() => follower.follow(element))
    observer.observe(inner)
    return () => observer.disconnect()
  }, [shown])
  // B618 (reports/desktop/2026-11-13-b615-crosscheck.md F2): the room says what it shows — the lowest message from the
  // other side whose bubble bottom is on screen in the focused window, and whether it is at its end — and main reads it to
  // that (inquiryReadTarget), as a chat's visible-read does. Read further up, a message that arrives is not read.
  const shownItems = useRef(items); shownItems.current = items
  const newerNow = useRef(false); newerNow.current = Boolean(thread?.newerAvailable)
  // Review 08:1x (Q1): while main holds the room's reading (entryHeld), the person's own input is said — going down at its
  // end (a wheel, a key or a drag that ends there, or one more step down while there) lets the hold go; any other move
  // means the room is not taken to its first unread again. Once each.
  const readHeld = thread?.entryHeld ?? null
  useEffect(() => {
    const element = list.current
    if (!element || !readHeld || !shownReady) return
    let input = 0, pressing = false, released = false, moved = readHeld === 'other'
    // Review 19:5x (O2): the end is the very end (keep-bottom.ts atEnd, tdesktop scrollTopMax) — a stop 1 px above it moved.
    const atEnd = (): boolean => !newerNow.current && endReached(element.scrollHeight - element.scrollTop - element.clientHeight)
    const say = (end: boolean): void => {
      if (end ? released : moved) return
      // Self-review 10 F1: letting go reads — main drops it from a window not in front, so it is not spent there.
      if (end && (!document.hasFocus() || document.visibilityState !== 'visible')) return
      if (end) released = true; else moved = true
      void window.morse.inquiryReadView(accountUid, { requestId, inquiryId }, { seenId: null, atBottom: end, person: true }).catch(() => { if (end) released = false; else moved = false })
    }
    const wheel = (event: WheelEvent): void => { input = performance.now(); if (event.deltaY > 0 && atEnd()) say(true); else if (event.deltaY < 0) say(false) }
    const key = (event: KeyboardEvent): void => {
      input = performance.now()
      if (['ArrowDown', 'PageDown', 'End', ' '].includes(event.key) && atEnd()) say(true)
      else if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) say(false)
    }
    // A press on the list itself is on its scroll bar (rows cover the rest); a touch drags it. Self-review 10 F5: the drag
    // counts for as long as it is held, however long.
    const press = (event: Event): void => { if (event.type === 'touchstart' || event.target === element) { input = performance.now(); pressing = true } }
    const lift = (): void => { if (pressing) { pressing = false; input = performance.now() } }
    const scroll = (): void => { if (pressing || performance.now() - input < 500) say(atEnd()) }
    element.addEventListener('wheel', wheel, { passive: true }); element.addEventListener('keydown', key)
    element.addEventListener('pointerdown', press, { passive: true }); element.addEventListener('touchstart', press, { passive: true })
    element.addEventListener('scroll', scroll, { passive: true })
    window.addEventListener('pointerup', lift); window.addEventListener('pointercancel', lift); window.addEventListener('touchend', lift); window.addEventListener('touchcancel', lift)
    return () => {
      element.removeEventListener('wheel', wheel); element.removeEventListener('keydown', key)
      element.removeEventListener('pointerdown', press); element.removeEventListener('touchstart', press)
      element.removeEventListener('scroll', scroll)
      window.removeEventListener('pointerup', lift); window.removeEventListener('pointercancel', lift); window.removeEventListener('touchend', lift); window.removeEventListener('touchcancel', lift)
    }
  }, [accountUid, requestId, inquiryId, readHeld, shownReady])
  // B621 L6: `layers` (above) — nothing is read under a layer.
  useEffect(() => {
    const element = list.current
    if (!element || !shownReady) return
    let sent = '', frame = 0
    const look = (): void => {
      // Self-review 3 M2: main lets the view go when the window stops being one to read in; it is given again on focus.
      if (document.visibilityState !== 'visible' || !document.hasFocus()) sent = ''
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (document.visibilityState !== 'visible' || !document.hasFocus() || element.clientHeight <= 0) return
        const box = element.getBoundingClientRect(), top = Math.max(0, box.top), bottom = Math.min(window.innerHeight, box.bottom)
        if (bottom <= top) return
        const byId = new Map(shownItems.current.map(item => [item.id, item]))
        // B621 L6: under a layer the room shows nothing — no message seen, not at its end.
        const covered = layers > 0
        let seen: InquiryMessageItem | null = null
        if (!covered) for (const row of element.querySelectorAll<HTMLElement>('[data-inquiry-message]')) {
          const item = byId.get(row.dataset.inquiryMessage ?? ''), bubble = row.querySelector<HTMLElement>('.bubble')
          // Review 18:1x (가): this side's own messages too (main inquiryReadTarget); a row on its way is not in `items`.
          if (!item || item.system || !bubble) continue
          const bounds = bubble.getBoundingClientRect()
          if (bounds.height <= 0 || bounds.bottom > bottom || bounds.bottom <= top + 1) continue
          const left = Math.max(box.left, bounds.left, 0), right = Math.min(box.right, bounds.right, window.innerWidth)
          if (right <= left) continue
          const hit = document.elementFromPoint((left + right) / 2, bounds.bottom - 2)
          if (!hit || !bubble.contains(hit)) continue
          // Self-review 4 D2: the server's order — whole milliseconds, then the id (the room's rows are in it).
          if (!seen || Math.floor(item.createdAt ?? 0) >= Math.floor(seen.createdAt ?? 0)) seen = item
        }
        // S2: a window that does not reach the newest is not at the room's end.
        // Review 19:5x (O2): read to the newest only at the very end (keep-bottom.ts atEnd); further up, what is shown.
        const atBottom = !covered && !newerNow.current && endReached(element.scrollHeight - element.scrollTop - element.clientHeight)
        const key = `${seen?.id ?? ''}|${atBottom}`
        if (key === sent) return
        sent = key
        void window.morse.inquiryReadView(accountUid, { requestId, inquiryId }, { seenId: seen?.id ?? null, atBottom }).catch(() => { sent = '' })
      })
    }
    const resize = new ResizeObserver(look)
    resize.observe(element)
    element.addEventListener('scroll', look, { passive: true })
    const forget = (): void => { sent = '' }
    window.addEventListener('focus', look); window.addEventListener('blur', forget); document.addEventListener('visibilitychange', look)
    look()
    return () => {
      cancelAnimationFrame(frame); resize.disconnect(); element.removeEventListener('scroll', look)
      window.removeEventListener('focus', look); window.removeEventListener('blur', forget); document.removeEventListener('visibilitychange', look)
    }
    // B621 L5 · L6: a message gone (the one seen may be) or a layer opened or closed — look again at once.
  }, [accountUid, requestId, inquiryId, shownReady, newest, items.length, layers])
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    // B286: measured on a copy, so the field never collapses to one line on the way (field-height.ts).
    const height = `${fieldHeight(element, 224)}px`
    if (element.style.height !== height) element.style.height = height
  }, [text])

  // The composer empties in the frame the message leaves, reply and all (HistoryWidget::send → cancelReply), and the
  // message is the device queue's from then on: drawn as on its way until the room shows it, sent again by itself
  // under its id, and kept through a restart. Only one the queue could not take comes back to the composer.
  // Review 12:3x: «무음 전송» from the send button's menu, as a chat's (iOS ChannelInquiryChatView onSilent).
  async function send(silent = false): Promise<void> {
    const value = text.trim()
    if (!value || !ready) return
    const answering = takeReply()
    write('')
    try { await trackWrite(window.morse.sendInquiryMessage(accountUid, { requestId, inquiryId, messageId: crypto.randomUUID().toUpperCase(), text: value, ...(answering ? { replyToId: answering.id } : {}), ...(silent ? { silent: true } : {}) })) }
    catch (reason) {
      // Before what was typed since (channel-comments-panel.tsx).
      restoreReply(answering); write(typed.current ? `${value}\n${typed.current}` : value)
      controller.toast(errorText(reason, tr('메시지를 보내지 못했습니다.')), 'error')
    }
  }
  // One the server refused stays where it was, marked, until it is sent again under its id or deleted (HistoryMessage
  // failed state, iOS «다시 보내기»).
  function pendingMenu(entry: PendingEntry, point: { x: number; y: number }): void {
    if (entry.sent) return
    popupMenu.open(point, [
      entry.failed !== undefined && { label: tr('다시 보내기'), icon: <RotateCcw size={18} />, onSelect: () => {
        void window.morse.retryInquirySend(accountUid, entry.id).catch(reason => controller.toast(errorText(reason, tr('메시지를 보내지 못했습니다.')), 'error'))
      } },
      // #465: one on its way is cancelled, as a chat's is (history-widget openLocalMenu).
      { label: entry.failed !== undefined ? tr('삭제') : tr('전송 취소'), icon: <Trash2 size={18} />, danger: true, onSelect: () => {
        void window.morse.discardInquirySend(accountUid, entry.id).catch(reason => controller.toast(errorText(reason, tr('메시지를 삭제하지 못했습니다.')), 'error'))
      } },
    ])
  }
  // iOS MorseEntityKeyboard insertEmoji: at the caret, replacing a selection.
  function insertEmoji(emoji: string): void {
    const element = field.current
    const start = element?.selectionStart ?? text.length, end = element?.selectionEnd ?? text.length
    const next = text.slice(0, start) + emoji + text.slice(end)
    if (next.length > maxInquiryText) return
    write(next)
    requestAnimationFrame(() => { const target = field.current; if (target) { target.focus(); target.setSelectionRange(start + emoji.length, start + emoji.length) } })
  }
  // A sticker of this device's library, or one of an installed set, sent into the room as into a chat.
  async function sendSticker(send: () => Promise<'queued'>): Promise<void> {
    setEntities(false)
    if (!ready) return
    try { await send() }
    catch (reason) { controller.toast(errorText(reason, tr('스티커를 보내지 못했습니다.')), 'error') }
  }
  // Answering a message of this room: the composer keeps it and the field takes the caret, as a chat does.
  function beginReply(item: InquiryMessageItem): void {
    if (!ready || item.system || barred) return
    setSelection(null); setReplyTo(item)
    requestAnimationFrame(() => field.current?.focus())
  }
  // What this send answers, taken away from the composer in the same frame; a send that fails gives it back,
  // unless the composer is already answering something else by then.
  function takeReply(): InquiryMessageItem | null {
    const answering = replyRef.current
    if (answering) { replyRef.current = null; setReplyTo(null) }
    return answering
  }
  const restoreReply = (answering: InquiryMessageItem | null): void => {
    if (answering && !replyRef.current) { replyRef.current = answering; setReplyTo(current => current ?? answering) }
  }
  // The quote above a message leads to the message it answers, as pressing a chat's quote does.
  function showMessage(messageId?: string): void {
    if (!messageId) return
    const row = list.current?.querySelector(`[data-inquiry-message="${messageId}"]`)
    if (row) row.scrollIntoView({ block: 'center' })
  }
  // «예약 전송»: the text is queued on the server for this room and the composer clears, as in a chat.
  async function sendLater(scheduledAt: number, silent = false): Promise<void> {
    const value = text.trim()
    if (!value || !ready) return
    try {
      await trackWrite(window.morse.scheduleInquiryMessage(accountUid, { requestId, inquiryId, messageId: crypto.randomUUID().toUpperCase(), text: value, scheduledAt, ...(silent ? { silent: true as const } : {}) }))
      if (typed.current.trim() === value) write('')
      controller.toast(tr('메시지가 예약됐어요'))
    } catch (reason) { controller.toast(errorText(reason, tr('메시지를 예약하지 못했습니다.')), 'error') }
  }
  // ChannelInquiryChatView photo send: one picked file, re-encoded to JPEG before it leaves.
  async function sendPhoto(): Promise<void> {
    if (!ready || picking) return
    setPicking(true)
    let answering: InquiryMessageItem | null = null
    try {
      const picked = await window.morse.pickInquiryPhoto(accountUid)
      if (!picked) return
      const bytes = await prepareChannelPostPhoto(picked, new AbortController().signal)
      answering = takeReply()
      await trackWrite(window.morse.sendInquiryPhoto(accountUid, { requestId, inquiryId, messageId: crypto.randomUUID().toUpperCase(), caption: '', ...(answering ? { replyToId: answering.id } : {}) }, bytes))
    } catch (reason) {
      // The picture could not be read, prepared or handed to the queue: nothing was sent.
      restoreReply(answering)
      controller.toast(errorText(reason, tr('사진을 보내지 못했습니다.')), 'error')
    } finally { setPicking(false) }
  }
  // ChannelInquiryChatView also sends videos and files: picked in the main process, then the same send
  // box a chat uses, which reads a video's length, size and thumbnail before it goes.
  async function sendAttachment(mode: 'video' | 'file'): Promise<void> {
    if (!ready || picking) return
    setPicking(true)
    let draft
    try { draft = await window.morse.pickInquiryAttachment(accountUid, { requestId, inquiryId }, mode) }
    catch (reason) { controller.toast(errorText(reason, tr('첨부를 준비하지 못했습니다.')), 'error'); return }
    finally { setPicking(false) }
    if (!draft) return
    const picked = draft
    showAttachmentBox(picked, {
      silent: true,
      send: async (caption, itemIds, video, options) => {
        const answering = takeReply()
        try { await trackWrite(window.morse.sendInquiryAttachment(accountUid, { requestId, inquiryId, messageId: crypto.randomUUID().toUpperCase(), draftId: picked.id, itemId: itemIds[0]!, caption, ...(answering ? { replyToId: answering.id } : {}), ...(options?.silent ? { silent: true } : {}) }, video)) }
        catch (reason) { restoreReply(answering); throw reason }
      },
      // #1145: closed unsent, its words are the room's, as a chat's are the chat's (send-files-box.tsx); after what stands in the field already.
      giveBack: async back => { if (back?.trim()) { write(typed.current.trim() ? `${typed.current}\n${back}` : back); await keeper.flush() } },
      discard: () => { void window.morse.discardInquiryAttachment(accountUid, picked.id).catch(() => {}) }
    })
  }
  // ChannelInquiryChatView.uploadAndSendVideo(isCircle: true): a video message goes to the room when sent.
  const roundVideo: RoundVideoTarget = {
    surface: 'inquiry', place,
    begin: captureId => window.morse.beginInquiryRoundVideo(accountUid, { requestId, inquiryId, captureId }),
    activate: captureId => window.morse.activateInquiryVoice(accountUid, { requestId, inquiryId, captureId }),
    rest: captureId => window.morse.restRoundVideo(accountUid, { id: captureId, chatId: inquiryId }),
    send: async (captureId, bytes, facts) => {
      const answering = takeReply()
      try { await trackWrite(window.morse.sendInquiryRoundVideo(accountUid, { requestId, inquiryId, captureId, messageId: captureId.toUpperCase(), duration: facts.duration, thumb: facts.thumb, ...(answering ? { replyToId: answering.id } : {}) }, bytes)) }
      catch (reason) { restoreReply(answering); throw reason }
    }
  }
  const endRecording = (): void => { held.current = undefined; setRecording(false) }
  // ChannelInquiryChatView.uploadAndSendVoice: the previewed recording goes to the room; a retry keeps its message id.
  async function sendVoice(voice: InquiryVoiceSend): Promise<void> {
    const answering = takeReply()
    try { await trackWrite(window.morse.sendInquiryVoice(accountUid, { requestId, inquiryId, messageId: voice.messageId, duration: voice.duration, waveform: voice.waveform, captureId: voice.captureId, sha256: voice.sha256, ...(voice.silent ? { silent: true } : {}), ...(answering ? { replyToId: answering.id } : {}) })) }
    catch (reason) { restoreReply(answering); throw reason }
  }
  // A reaction shows at once, as a chat's does (message-overlay toggleReaction), and gives way to the room's own
  // copy once that copy has changed; a refused one goes back.
  const [reacting, setReacting] = useState<Record<string, { base: string; reactions: ChatMessage['reactions'] }>>({})
  useEffect(() => { setReacting(current => {
    const next = Object.fromEntries(Object.entries(current).filter(([id, entry]) => JSON.stringify(items.find(item => item.id === id)?.reactions ?? []) === entry.base))
    return Object.keys(next).length === Object.keys(current).length ? current : next
  }) }, [items])
  function react(item: InquiryMessageItem, emoji: string): void {
    if (item.system || !ready) return
    const shown = reacting[item.id]?.reactions ?? item.reactions ?? []
    const selected = new Set(shown.filter(reaction => reaction.selected).map(reaction => reaction.emoji)), adding = !selected.has(emoji)
    if (adding) selected.add(emoji); else selected.delete(emoji)
    if (selected.size > 20) { controller.toast(tr('반응은 20개까지 선택할 수 있습니다.'), 'error'); return }
    if (adding) rememberReaction(accountUid, emoji)
    const me = { uid: accountUid, name: tr('나') }
    const reactions = shown.map(reaction => reaction.emoji === emoji ? { ...reaction, selected: adding, count: Math.max(0, reaction.count + (adding ? 1 : -1)),
      users: adding ? [me, ...(reaction.users ?? []).filter(user => user.uid !== accountUid)] : reaction.users?.filter(user => user.uid !== accountUid) } : reaction).filter(reaction => reaction.count > 0)
    if (adding && !shown.some(reaction => reaction.emoji === emoji)) reactions.push({ emoji, count: 1, selected: true, users: [me] })
    const base = JSON.stringify(item.reactions ?? [])
    setReacting(current => ({ ...current, [item.id]: { base, reactions } }))
    void trackWrite(window.morse.reactInquiryMessage(accountUid, { requestId, inquiryId, messageId: item.id, reactions: [...selected].sort() })).catch(reason => {
      setReacting(current => { const next = { ...current }; delete next[item.id]; return next })
      controller.toast(errorText(reason, tr('반응을 적용하지 못했습니다.')), 'error')
    })
  }
  // #444 (privacy): to the person who asked, the operator is the channel — on reactions too.
  const voice = useMemo(() => thread?.role === 'subscriber' ? { id: channelId, name: thread.title || tr('채널'), photo: channelPhoto?.status === 'ready' ? channelPhoto.url : null } : null,
    [thread?.role, thread?.title, channelId, channelPhoto])
  // HistoryWidget's layout: a date above a new day, and messages from one side within 15 minutes joined.
  const rows = useMemo(() => items.map((item, index) => {
    const previous = items[index - 1], next = items[index + 1], time = item.createdAt ?? 0
    const joins = (a: InquiryMessageItem | undefined, b: InquiryMessageItem | undefined): boolean => Boolean(a && b && a.own === b.own &&
      a.createdAt !== null && b.createdAt !== null && sameDay(a.createdAt, b.createdAt) && b.createdAt - a.createdAt < attachWindowMs)
    const layout: MessageLayout = { date: !previous || !sameDay(previous.createdAt ?? 0, time), unread: false, top: joins(previous, item), bottom: joins(item, next), name: false, photo: false, gutter: false, roomOnly: false, direct: true }
    const message = inquiryChatMessage(item, inquiryId), reactions = reacting[item.id]?.reactions ?? message.reactions
    return { item, message: { ...message, reactions: voice ? channelReactors(reactions, accountUid, voice) : reactions }, layout }
  }), [items, inquiryId, reacting, voice, accountUid])
  const strip = useInquiryStrip(rows, thread)
  // The room's rows and those on their way in the chat's one order (history-entries.ts).
  const rowById = new Map(rows.map(row => [row.item.id, row])), waitingById = new Map(waiting.map(entry => [entry.id, entry]))
  const ordered = historyEntries(rows.map(row => row.message), waiting.map(entry => inquiryLocal(entry, inquiryId)),
    raw => { const row = rowById.get(raw.id)!; return { kind: 'message', key: raw.id, message: row.message, own: row.item.own, time: row.item.createdAt ?? 0 } })
  function attachMenu(point: { x: number; y: number }): void {
    popupMenu.open(point, [
      { label: tr('사진'), icon: <ImageIcon size={18} />, onSelect: () => { void sendPhoto() } },
      { label: tr('동영상'), icon: <Film size={18} />, onSelect: () => { void sendAttachment('video') } },
      { label: tr('파일'), icon: <FileIcon size={18} />, onSelect: () => { void sendAttachment('file') } }
    ])
  }
  async function edit(item: InquiryMessageItem): Promise<void> {
    const kept = await keptWords(accountUid, 'inquiry-edit', inquiryId, item.id)
    showWordsBox((close, words) => <EditMessageBox initial={item.text} words={words} kept={kept} close={close}
      save={next => trackWrite(window.morse.editInquiryMessage(accountUid, { requestId, inquiryId, messageId: item.id, text: next, base: item.text }))} />)
  }
  // A room deletes as a chat does: the sender may take a message back from both sides, anyone may drop it from
  // this device only (iOS deleteMessage hideForMe).
  async function remove(items: InquiryMessageItem[]): Promise<void> {
    if (!items.length) return
    const choice = await chooseDeletion(items.length, items.every(item => item.own), true)
    if (!choice) return
    setSelection(null)
    try {
      if (choice === 'me') { hideAnswered(await trackWrite(window.morse.hideInquiryMessages(accountUid, inquiryId, items.map(item => item.id)))); return }
      // #866: all of them leave at once; several that fail are said once, as in a chat.
      const failed = (await Promise.allSettled(items.map(item => trackWrite(window.morse.deleteInquiryMessage(accountUid, { requestId, inquiryId, messageId: item.id }))))).filter(one => one.status === 'rejected')
      if (failed.length === 1) throw failed[0]!.reason
      if (failed.length) controller.toast(tr('메시지를 삭제하지 못했습니다.'), 'error')
    } catch (reason) { controller.toast(errorText(reason, tr('메시지를 삭제하지 못했습니다.')), 'error') }
  }
  async function clear(): Promise<void> {
    if (!await confirmBox({ title: tr('대화 기록 모두 삭제'), text: tr('이 문의의 모든 메시지를 양쪽 모두에게서 삭제합니다. 되돌릴 수 없어요.'), confirm: tr('모두 삭제'), danger: true })) return
    try {
      const result = await trackWrite(window.morse.clearInquiryHistory(accountUid, { requestId, inquiryId }))
      controller.toast(result === 'done' ? tr('대화 기록을 삭제했습니다.') : tr('삭제 결과를 확인하고 있습니다. 잠시 후 대화를 확인해 주세요.'))
    } catch (reason) { controller.toast(errorText(reason, tr('대화 기록을 삭제하지 못했습니다.')), 'error') }
  }
  // «모두에게 고정»: both sides of the room see it, as in a chat (AppState.pinMessageForAll).
  async function setPinned(item: InquiryMessageItem, pinned: boolean): Promise<void> {
    try {
      await trackWrite(window.morse.pinInquiryMessage(accountUid, { requestId, inquiryId, messageId: item.id, pinned }))
      controller.toast(pinned ? tr('메시지를 고정했습니다.') : tr('고정을 해제했습니다.'))
    } catch (reason) { controller.toast(errorText(reason, pinned ? tr('메시지를 고정하지 못했습니다.') : tr('고정을 해제하지 못했습니다.')), 'error') }
  }
  // B343b: «번역» as a chat's menu has it, from the one function and path (translationMenuEntry), under the room's key.
  const translationRoute = useDesktop(state => state?.translationRoute)
  // B-menu-now: opened at once with what is known; the room's latest messages ask their language answer beforehand.
  const openMenu = (item: InquiryMessageItem, point: { x: number; y: number }): void => {
    showMenu(item, point, translationMenuEntry(accountUid, inquiryQueueChatId(inquiryId), inquiryChatMessage(item, inquiryId), 'inquiry', translationRoute, false),
      translateOtherEntry(accountUid, inquiryQueueChatId(inquiryId), inquiryChatMessage(item, inquiryId), false))
  }
  const textKey = items.slice(-100).map(item => `${item.id}:${item.text?.length ?? 0}`).join(',')
  useEffect(() => {
    if (ready) learnTranslationGates(accountUid, inquiryQueueChatId(inquiryId), items.slice(-100).map(item => inquiryChatMessage(item, inquiryId)), 'inquiry', translationRoute)
  }, [ready, textKey, accountUid, inquiryId, translationRoute])
  const showMenu = (item: InquiryMessageItem, point: { x: number; y: number }, translate: MenuEntry, otherLanguage: MenuEntry = null): void => {
    const pinned = pinnedIds.includes(item.id)
    // The attachment this message can hand over, as a chat hands one over (Telegram «Save As…»).
    const savable = (item.attachments ?? []).find(part => part.available && !part.blind)
    const message = inquiryChatMessage(item, inquiryId)
    const rows: MessageMenuRows<MenuEntry> = {
      copy: item.text ? { label: tr('텍스트 복사'), icon: <Copy size={18} />, onSelect: () => { const copied = copyText(shownWords(item)); controller.toast(copied ? tr('텍스트를 복사했습니다.') : tr('텍스트를 복사하지 못했습니다.'), copied ? 'default' : 'error') } } : null,
      translate,
      translateOther: otherLanguage,
      pin: !item.system && ready ? { label: pinned ? tr('고정 해제') : tr('모두에게 고정'), icon: pinned ? <PinOff size={18} /> : <Pin size={18} />, onSelect: () => { void setPinned(item, !pinned) } } : null,
      // MorseStickerPreview: a sticker received here can be kept in this device's library, as in a chat.
      favourite: item.kind === 'sticker' && savable ? { label: tr('즐겨찾기에 추가'), icon: <Star size={18} />, onSelect: () => { void saveSticker(accountUid, inquiryId, message) } } : null,
      save: savable && item.kind !== 'sticker' ? { label: item.kind === 'voice' ? tr('파일로 저장') : tr('저장'), icon: <Download size={18} />, onSelect: () => { void saveAttachment(accountUid, inquiryId, message, savable.index) } } : null,
      showInFolder: savable ? showInFolderItem(accountUid, inquiryId, message, savable.index) : null,
      // Telegram forwards by re-sending the content: a room's message goes into a chat the same way a chat's does.
      forward: ready && canForwardMessage(message) ? { label: tr('전달'), icon: <Forward size={18} />, onSelect: () => showShareBox(accountUid, [message], { kind: 'inquiry', inquiryId }) } : null,
      // #1179: nothing is written here while its person is blocked («차단 해제» stands in the field's place).
      reply: !item.system && ready && !barred ? { label: tr('답장'), icon: <Reply size={18} />, onSelect: () => beginReply(item) } : null,
      select: !item.system && ready ? { label: tr('선택'), icon: <CheckCheck size={18} />, onSelect: () => toggleSelected(item) } : null,
      edit: item.own && item.kind === 'text' && !forwardedCopy(item) && ready ? { label: tr('편집'), icon: <Pencil size={18} />, onSelect: () => { void edit(item) } } : null,
      delete: !item.system && ready ? { label: tr('삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void remove([item]) } } : null
    }
    popupMenu.open(point, [...messageMenu(rows)], { header: !item.system && ready ? <ReactionStrip accountUid={accountUid} mine={(reacting[item.id]?.reactions ?? item.reactions ?? []).filter(entry => entry.selected).map(entry => entry.emoji)}
      onPick={emoji => { popupMenu.close(); react(item, emoji) }} /> : undefined })
  }
  // The newest pinned message rides above the room, as PinnedBar does above a chat.
  const pinnedItem = pinnedIds.length ? items.find(item => item.id === pinnedIds[pinnedIds.length - 1]) ?? null : null
  // A message that is gone (deleted, expired, hidden) is no longer the one being answered.
  // A room not read now (the lock, the line) has no messages, and takes none away.
  useEffect(() => { if (ready) setReplyTo(current => current && items.some(item => item.id === current.id) ? current : null) }, [items, ready])
  useEffect(() => {
    if (!replyLeft || !ready || thread?.entryWait) return
    const item = items.find(value => value.id === replyLeft)
    setReplyLeft(null)
    if (item && !item.system) setReplyTo(current => current ?? item)
  }, [replyLeft, ready, items, thread?.entryWait])
  const answered = useRef<string | null>(null)
  useEffect(() => {
    const id = replyTo?.id ?? null
    if (answered.current === id) return
    answered.current = id
    if (draftRead.current) write(typed.current)
  }, [replyTo?.id])
  // The selection in the room's own order, and what may be done with it.
  const selected = selection === null ? [] : items.filter(item => selection.includes(item.id))
  const toggleSelected = (item: InquiryMessageItem): void => setSelection(current => current === null ? [item.id]
    : current.includes(item.id) ? current.filter(id => id !== item.id) : current.length < maxForwardMessages ? [...current, item.id] : current)
  const canForwardSelected = selected.length > 0 && selected.every(item => canForwardMessage(inquiryChatMessage(item, inquiryId)))
  const canDeleteSelected = selected.length > 0 && selected.every(item => !item.system)
  // Review 20:4x: the same selection bar as a chat's (tdesktop TopBarWidget); none to do, no bar.
  const barButtons = selectionBarButtons({ forward: canForwardSelected, delete: canDeleteSelected }, selected.length)
  const barShown = selectionBarShown(selection !== null, selected.length, barButtons)
  // Esc clears the selection before the window closes the side column (main-window.tsx, priority 0), as in a chat.
  useShortcut(30, command => {
    if (command === 'back' && selection !== null) { setSelection(null); return true }
    return false
  })


  // Review 12:5x: a set's sheet opened in this room — from its sticker panel or a sticker bubble — sends into this room.
  const sheetPlace = useMemo(() => ({ kind: 'inquiry' as const, requestId, inquiryId }), [requestId, inquiryId])
  const back = (): void => { if (fromList) showInquiryThread(channelId, null); else controller.closeInquiry() }
  const swipe = useSwipeBack(list, back)
  return <StickerSheetPlace.Provider value={sheetPlace}><section className="side-panel channel-comments-panel inquiry-panel" aria-label={tr('1:1 문의')}>
    <SwipeBack frames={swipe} />
    <header className="top-bar">
      {barShown ? <SelectionBar buttons={barButtons}
        onForward={() => { showShareBox(accountUid, selected.map(item => inquiryChatMessage(item, inquiryId)), { kind: 'inquiry', inquiryId }); setSelection(null) }}
        onDelete={() => { void remove(selected) }} onCancel={() => setSelection(null)} /> : <>
      {fromList ? <button className="icon-button" aria-label={tr('문의 목록으로')} onClick={() => showInquiryThread(channelId, null)}><ArrowLeft size={20} /></button>
        : oneColumn ? <button className="icon-button" aria-label={tr('뒤로')} onClick={() => controller.closeInquiry()}><ArrowLeft size={20} /></button> : null}
      {/* A room is a conversation, and says at the top who it is with, as a chat's own bar does: the person
          who asked when this account owns the channel, and the channel itself when it does not. */}
      {/* ChannelInquiryChatView.handleProfileTap: the side that is asking reaches the channel from here.
          The owner's side names a person, who has no screen of their own here yet, so it stays a label. */}
      {thread?.role === 'owner'
        ? <button type="button" className="top-bar-peer" onClick={() => controller.toggleRight('info')}>
          <UserAvatar uid={thread.peerUid} name={thread.title} size={40} image={thread.photo} />
          <span className="top-bar-title"><strong className="ellipsis">{thread.title}</strong><span className="ellipsis">{connectionText || tr('연락처 정보')}</span></span>
        </button>
        : <button type="button" className="top-bar-peer" onClick={() => controller.openChannelInfo(channelId)}>
          <Avatar name={thread?.title || tr('채널')} url={channelPhoto?.status === 'ready' ? channelPhoto.url : null} size={40} kind="channel" />
          <span className="top-bar-title"><strong className="ellipsis">{thread?.title || tr('1:1 문의')}</strong><span className="ellipsis">{connectionText || tr('채널 정보')}</span></span>
        </button>}
      <button className="icon-button" aria-label={tr('더 보기', [], 'menu')} disabled={!ready} onClick={event => popupMenu.open(pointFor(event, event.currentTarget), [
        // Review 14:4x: the room's own search, beside it as a chat's (history-widget.tsx «대화 안 검색»).
        { label: tr('대화 안 검색'), icon: <Search size={18} />, onSelect: () => controller.searchInquiry(channelId, inquiryId) },
        { label: thread?.autoDeleteSeconds ? autoDeleteSummary(thread.autoDeleteSeconds) : tr('자동 삭제'), icon: <Timer size={18} />,
          onSelect: () => showInquiryAutoDeleteBox(accountUid, { requestId, inquiryId }, { seconds: thread?.autoDeleteSeconds ?? 0 }) },
        'separator',
        // #626: in the owner's room, while the switch is on; the bar in the field's place undoes it too.
        barred !== null && { label: barred ? tr('차단 해제') : tr('차단'), icon: <ShieldOff size={18} />, danger: !barred, onSelect: () => { void (barred ? unblockInquiryPerson : blockInquiryPerson)(accountUid, person) } },
        { label: tr('대화 기록 모두 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void clear() } },
        // B495: the room itself, for both sides (inquiry-delete.ts).
        { label: tr('문의 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void deleteInquiryRoom(accountUid, inquiryId, thread?.title || tr('1:1 문의')) } }
      ])}><EllipsisVertical size={20} /></button>
      <button className="icon-button" aria-label={tr('문의 닫기')} onClick={() => controller.closeInquiry()}><X size={20} /></button>
      </>}
    </header>
    {pinnedItem && <button type="button" className="pinned-bar" aria-label={tr('고정된 메시지로 이동')}
      onClick={() => list.current?.querySelector(`[data-inquiry-message="${pinnedItem.id}"]`)?.scrollIntoView({ block: 'center' })}>
      <span className="pinned-bar-line" aria-hidden="true" />
      <span className="pinned-bar-text">
        <span className="pinned-bar-label"><Pin size={12} />{tr('모두에게 고정', [], 'label')}{pinnedIds.length > 1 && <small>{pinnedIds.length}</small>}</span>
        <span className="ellipsis">{shownWords(pinnedItem) || pinnedItem.label || tr('메시지')}</span>
      </span>
    </button>}
    <div className="inquiry-list-area">
    {/* Self-review 10 P1 (review 19:0x ②): focusable as a chat's list is (history-scroll), so a key that moves it reaches the
        room's own input (PageDown · End · arrows), as tdesktop's keys scroll the history (history_widget.cpp:9263-9270). */}
    <div ref={list} className="channel-comments-list inquiry-messages" onScroll={onListScroll} tabIndex={-1}>
      {!thread || (thread.status === 'loading' && !items.length) || thread.entryWait ? <div className="empty-state"><Spinner size={22} /></div>
        : thread.status === 'error' ? <div className="empty-state">{thread.message || tr('문의를 열지 못했습니다.')}</div>
          : !items.length && !waiting.length ? <div className="empty-state">{thread.role === 'subscriber' ? tr('채널 운영자에게 궁금한 점을 남겨 보세요.') : tr('아직 메시지가 없습니다.')}</div>
            : <div className="inquiry-inner">
              {/* B409: one list for the room's messages and those on their way, the same key and view for both, so a
                  message the server confirms keeps its row (tdesktop HistoryItem::setRealId); its order is the chat's own
                  (historyEntries — B409-4: one that failed keeps its place, those on their way are last). */}
              {ordered.map(entry => { if (entry.kind === 'message') { const { item, message, layout } = rowById.get(entry.key)!; return <div key={item.id} className="history-row inquiry-thread-row" data-inquiry-message={item.id}>
                {layout.date && <div className="history-date"><span className="service-pill">{serviceDate(item.createdAt ?? 0)}</span></div>}
                {barId === item.id && <div className="history-unread-bar">{tr('새 메시지', [], 'divider')}</div>}
                <MessageView accountUid={accountUid} chatId={inquiryId} message={message} own={item.own} layout={layout} pinned={pinnedIds.includes(item.id)} read={inquiryReadMark(item, thread.outboxRead)}
                  selecting={selection !== null} selected={selection?.includes(item.id) === true} highlighted={focused === item.id}
                  autoTranslate={false} translationRoom={inquiryQueueChatId(inquiryId)} onMenu={(_message, point) => openMenu(item, point)} onReply={() => beginReply(item)} onJumpReply={() => showMessage(item.replyToId)}
                  onToggle={() => toggleSelected(item)} onReaction={(_message, emoji) => react(item, emoji)}
                  onOpenMedia={(opened, index) => showMediaViewer(accountUid, inquiryId, opened, index, item.own ? tr('나') : thread?.title ?? '', strip,
                    { removable: shown => ready && items.some(one => one.id === shown.id && !one.system), remove: shown => { void remove(items.filter(one => one.id === shown.id)) } },
                    { show: shown => { showMessage(shown.id); mark(shown.id) }, origin: { kind: 'inquiry', inquiryId } })} />
              </div> }
              const local = entry.item, pendingEntry = waitingById.get(entry.key)!
              return <div key={local.id} className="history-row inquiry-thread-row">
                {false}
                <MessageView accountUid={accountUid} chatId={inquiryId} message={localChatMessage(local, accountUid)} own layout={{ date: false, unread: false, top: false, bottom: false, name: false, photo: false, gutter: false, roomOnly: false }}
                  read="sent" selecting={selection !== null} selected={false} highlighted={false} autoTranslate={false} translationRoom={inquiryQueueChatId(inquiryId)}
                  onMenu={() => {}} onReply={() => {}} onJumpReply={() => {}} onToggle={() => {}} onReaction={() => {}} onOpenMedia={() => {}}
                  outgoing={{ item: local, onMenu: (_item, point) => pendingMenu(pendingEntry, point) }} />
              </div> })}
            </div>}
    </div>
    {away && <button className="history-down" aria-label={withUnread(tr('최근 메시지로 이동'), thread?.unread ?? 0)} onClick={goDown}><ArrowDown size={22} />{(thread?.unread ?? 0) > 0 && <span>{unreadCounterText(thread!.unread)}</span>}</button>}
    </div>
    <div className="compose" ref={composeArea}>
      {replyTo && (!barred || recording !== false) && <div className="compose-bar">
        <Reply size={20} className="compose-bar-icon" />
        <div className="compose-bar-text"><strong>{tr('{0}에게 답장', [replyTo.own ? tr('나') : thread?.title || tr('상대방')])}</strong>
          <span className="ellipsis">{shownWords(replyTo) || replyTo.label || tr('메시지')}</span></div>
        <button className="icon-button small" aria-label={tr('답장 해제')} onClick={() => setReplyTo(null)}><X size={18} /></button>
      </div>}
      {thread?.entryHeld === 'network' && <p className="compose-hint" role="status">{tr('안 읽은 메시지를 불러오지 못했습니다. 연결되면 다시 찾습니다.')}</p>}
      {thread?.entryHeld === 'failed' && <p className="compose-hint" role="status">{tr('안 읽은 메시지를 불러오지 못했습니다.')}</p>}
      {recording === 'voice' ? <InquiryVoiceBar accountUid={accountUid} requestId={requestId} inquiryId={inquiryId} resume={resting?.kind === 'voice' ? resting : undefined} held={held.current} onSend={sendVoice} onClose={endRecording} />
        : recording === 'video' ? <RoundVideoRecorder target={roundVideo} resume={resting?.kind === 'video' ? resting : undefined} held={held.current} onClose={endRecording} />
        : barred ? <InquiryUnblockBar accountUid={accountUid} person={person} /> : <div className="compose-row">
        <button className="icon-button" aria-label={tr('첨부')} title={tr('사진·동영상·파일 보내기')} disabled={!ready || picking} onClick={event => attachMenu(pointFor(event, event.currentTarget))}>
          {picking ? <Spinner size={18} /> : <Plus size={20} />}
        </button>
        <textarea ref={field} className="compose-field" rows={1} value={text} maxLength={maxInquiryText} disabled={!ready} placeholder={tr('메시지 입력')} aria-label={tr('문의 메시지 작성')}
          onChange={event => write(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter' || composingKey(event.nativeEvent)) return
            const modifier = event.metaKey || event.ctrlKey
            if (enterToSend ? !event.shiftKey && !modifier && !event.altKey : modifier) { event.preventDefault(); void send() }
          }} />
        {/* N-36: the room's scheduled messages, only while nothing is typed (TI ChatInterfaceInputContexts.swift:210). */}
        {!text.trim() && <DeferredButton items={thread?.scheduled ?? noScheduled} open={() => showDeferredList(
          () => useDesktop(state => { const value = state?.channelInquiries?.thread; return value?.requestId === requestId ? value.scheduled : null }) ?? noScheduled,
          { drop: async item => { await trackWrite(window.morse.cancelInquiryScheduled(accountUid, { requestId, inquiryId, messageId: item.id })) } })} />}
        <button type="button" className={`icon-button compose-entities${entities ? ' active' : ''}`} data-entity-toggle aria-label={tr('이모지와 스티커')} aria-expanded={entities}
          disabled={!ready} onClick={() => setEntities(value => !value)}><Smile size={22} /></button>
        {(entities || entitiesSeen) && <EntityPanel accountUid={accountUid} open={entities} place={sheetPlace} onEmoji={insertEmoji} focusField={() => field.current?.focus()}
          onSticker={(item, silent) => { void sendSticker(() => window.morse.sendInquirySticker(accountUid, { requestId, inquiryId, messageId: crypto.randomUUID().toUpperCase(), ...(silent ? { silent: true } : {}) }, item.id)) }}
          onPackSticker={(setId, itemId, silent) => { void sendSticker(() => window.morse.sendInquiryPackSticker(accountUid, { requestId, inquiryId, messageId: crypto.randomUUID().toUpperCase(), ...(silent ? { silent: true } : {}) }, setId, itemId)) }}
          onClose={() => setEntities(false)} silent />}
        {/* Telegram's send button turns into the microphone while there is nothing typed. */}
        {text.trim() || !showsRecordButton(record.availability) ? <button className="compose-send" aria-label={tr('보내기')} disabled={!ready || !text.trim()} onClick={() => { void send() }}
          onContextMenu={event => { event.preventDefault(); if (ready) popupMenu.open(pointFor(event, event.currentTarget), [
            { label: tr('무음 전송'), icon: <BellOff size={18} />, onSelect: () => { void send(true) } },
            { label: tr('예약 전송'), icon: <Clock size={18} />, onSelect: () => showScheduleBox((at, silent) => { void sendLater(at, silent) }) }
          ]) }}><Send size={20} /></button>
          : <RecordButton choice={record} disabled={!ready || picking} area={() => composeArea.current}
            onHold={next => { held.current = next; setRecording(record.mode) }} />}
      </div>}
    </div>
  </section></StickerSheetPlace.Provider>
}

// iOS ChannelInquiryChatView.handleProfileTap for an owner: the person who asked, from the room's own copy
// of their name and picture. Their profile itself cannot be read until they are a contact — firestore.rules
// canReadUserProfile — so until then this is what iOS calls the stub, with the way to add them.
export function InquiryPeerPanel({ accountUid, inquiryId }: { accountUid: string; inquiryId: string }) {
  const thread = useDesktop(state => { const value = state?.channelInquiries?.thread; return value?.inquiryId === inquiryId && value.role === 'owner' ? value : null })
  const peerUid = thread?.peerUid ?? ''
  const inContacts = useDesktop(state => Boolean(peerUid && state?.contacts?.items.some(item => item.uid === peerUid)))
  // #626 §4-1: from here a person is blocked by the channel alone; null while that is not offered, and all is as it was.
  const barred = useInquiryBlocked(accountUid, thread)
  const channelBlock = barred === null || !thread ? null : { barred, toggle: () => { void (barred ? unblockInquiryPerson : blockInquiryPerson)(accountUid, { channelId: thread.channelId, uid: peerUid, name: thread.title || tr('알 수 없는 사용자') }) } }
  const [adding, setAdding] = useState(false)
  async function add(): Promise<void> {
    if (adding) return
    // Pressing a button never does nothing: if the room no longer names the person, it says so.
    if (!peerUid) { controller.toast(tr('상대를 확인할 수 없습니다.'), 'error'); return }
    setAdding(true)
    try {
      const result = await trackWrite(window.morse.addInquiryContact(accountUid, { id: crypto.randomUUID(), inquiryId, uid: peerUid }))
      controller.toast(result.outcome === 'added' ? tr('{0}님을 연락처에 추가했습니다.', [thread?.title ?? '']) : result.outcome === 'exists' ? tr('이미 연락처에 있습니다.') : result.message,
        result.outcome === 'rejected' ? 'error' : 'default')
    } catch (reason) { controller.toast(errorText(reason, tr('연락처에 추가하지 못했습니다.')), 'error') }
    finally { setAdding(false) }
  }
  const panel = useRef<HTMLElement>(null), swipe = useSwipeBack(panel, () => controller.setRight(null))
  return <section ref={panel} className="side-panel" aria-label={tr('연락처 정보')}>
    <SwipeBack frames={swipe} />
    <header className="top-bar">
      <strong className="side-title">{tr('연락처 정보')}</strong>
      <button className="icon-button" aria-label={tr('정보 닫기')} onClick={() => controller.setRight(null)}><X size={20} /></button>
    </header>
    <div className="side-panel-body">
      {!thread || !peerUid ? <div className="empty-state">{tr('상대를 확인할 수 없습니다.')}</div>
        : inContacts ? <ContactProfile key={peerUid} accountUid={accountUid} uid={peerUid} fromChat={false} channelBlock={channelBlock} />
          : <>
            <div className="info-cover">
              <UserAvatar uid={peerUid} name={thread.title} size={88} image={thread.photo} />
              <h2 className="selectable">{thread.title}</h2>
              <span>{tr('연락처에 없는 사용자')}</span>
            </div>
            <div className="info-section">
              <ActionRow icon={adding ? <Spinner size={20} /> : <UserPlus size={20} />} label={tr('연락처에 추가')} disabled={adding} onClick={() => { void add() }} />
            </div>
            <div className="info-section">
              {channelBlock && <ActionRow icon={<ShieldOff size={20} />} label={channelBlock.barred ? tr('차단 해제') : tr('차단')} danger={!channelBlock.barred} onClick={channelBlock.toggle} />}
              <ActionRow icon={<Flag size={20} />} label={tr('사용자 신고')} danger
                onClick={() => showReportBox(accountUid, { type: 'user', targetId: peerUid }, tr('사용자 신고', [], 'title'), channelBlock ? null : { uid: peerUid, userId: '', displayName: thread.title })} />
            </div>
          </>}
    </div>
  </section>
}

export function ChannelInquiryPanel({ accountUid, channelId, thread, fromList, oneColumn }: { accountUid: string; channelId: string; thread: string | null; fromList: boolean; oneColumn?: boolean }) {
  return thread ? <InquiryThread key={thread} accountUid={accountUid} channelId={channelId} inquiryId={thread} fromList={fromList} oneColumn={oneColumn} />
    : <InquiryListPanel accountUid={accountUid} channelId={channelId} oneColumn={oneColumn} />
}
function InquiryListPanel({ accountUid, channelId, oneColumn }: { accountUid: string; channelId: string; oneColumn?: boolean }) {
  const panel = useRef<HTMLElement>(null), swipe = useSwipeBack(panel, () => controller.closeInquiry())
  return <section ref={panel} className="side-panel channel-comments-panel inquiry-panel" aria-label={tr('1:1 문의')}>
    <SwipeBack frames={swipe} />
    <header className="top-bar">
      {oneColumn && <button className="icon-button" aria-label={tr('뒤로')} onClick={() => controller.closeInquiry()}><ArrowLeft size={20} /></button>}
      <strong className="side-title">{tr('1:1 문의')}</strong>
      <button className="icon-button" aria-label={tr('문의 닫기')} onClick={() => controller.closeInquiry()}><X size={20} /></button>
    </header>
    <InquiryList accountUid={accountUid} channelId={channelId} />
  </section>
}
