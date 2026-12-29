import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { PeerRowName } from '../ui/official-mark'
import { BellOff, CheckSquare, Clock, Search, Wifi, X } from 'lucide-react'
import type { ChatMessage } from '../../../shared/model'
import type { ForwardProgress, ForwardTarget } from '../../../shared/forward'
import type { InquiryForwardRoom } from '../../../shared/channel-inquiries'
import { maxForwardTargets, maxInquiryForwardTargets } from '../../../shared/forward'
import { searchFold } from '../../../shared/search'
import { controller } from '../app/ui'
import { desktop, useDesktop, useDesktopEvent } from '../app/store'
import { waitFor } from '../app/contacts'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { Box } from '../ui/layers'
import { RoundCheck, Spinner } from '../ui/controls'
import { SelfAvatar, SelfName, savedChatId, savedMatches, useOwnFace } from '../app/self-row'
import { DialogAvatar } from '../ui/user-avatar'
import { Avatar } from '../ui/avatar'
import { tr } from '../../../shared/i18n'
import { forwardOpensDraft, type ForwardDraftView } from '../../../shared/forward-draft'
import { blockedChoice, forwardSheetRows } from '../../../shared/forward-sheet'
import { forwardToRooms } from '../../../shared/forward-rooms'
import { blockedUidsNow } from '../app/blocked-users'
import { pointFor, popupMenu } from '../ui/popup-menu'
import { showScheduleBox } from '../history/deferred-send'
import { clearsSearch, pickClearsSearch } from '../ui/search-keys'
import { composingKey } from '../../../shared/shortcuts'
import { trimChatInput } from '../../../shared/validation'
import { peerSearchKey } from './peer-keys'
import { pickStep } from './contacts-box'
import { ShareComment } from './share-comment'

// Saved Messages is offered before its room exists, as Telegram's list always holds it; the room
// the server makes on first use is made here, the way the notes screen makes it before opening.
export async function savedChatReady(accountUid: string): Promise<void> {
  const savedId = savedChatId(accountUid), there = (): true | null => desktop.value?.dialogs.some(dialog => dialog.id === savedId) ? true : null
  if (there()) return
  await window.morse.prepareMemoChat(accountUid)
  await waitFor(there, 15000, tr('저장한 메시지를 준비하는 데 시간이 걸리고 있습니다. 잠시 후 다시 시도해 주세요.'))
}

// Where the messages come from: a chat, or an open inquiry room, which the queue names by its client id.
export type ShareOrigin = { kind: 'chat' } | { kind: 'inquiry'; inquiryId: string }
const sourceChatId = (message: ChatMessage, origin: ShareOrigin): string => origin.kind === 'inquiry' ? `sub_inq_${origin.inquiryId}` : message.chatId

// What the box forwards: messages picked in a chat or a room, or the forward waiting in a chat's field («받는 이 바꾸기»,
// tdesktop draft_options.cpp:1053-1060 → ShowForwardMessagesBox with the draft's messages and option).
// done (P2 gaps-35 S3): told once the forward is made — the chat holds it, or the copies are sent or queued — never on cancel.
type ShareItems = { kind: 'messages'; messages: ChatMessage[]; origin: ShareOrigin; done?: () => void } | { kind: 'draft'; draft: ForwardDraftView }

// ShareBox: pick chats up to what the device queue holds (maxForwardTargets); messages are re-sent as the user's own.
// written: whether the comment holds words — then a click beside the box keeps it (share_box.cpp:315-321 setCloseByOutsideClick).
function ShareBox({ accountUid, items, written, close }: { accountUid: string; items: ShareItems; written: { current: boolean }; close(): void }) {
  const messages = items.kind === 'messages' ? items.messages : []
  const origin: ShareOrigin = items.kind === 'messages' ? items.origin : { kind: 'chat' }
  const first = messages[0]
  const draft = items.kind === 'draft' ? items.draft : null
  const inquiry = origin.kind === 'inquiry'
  const count = draft ? draft.count : messages.length
  const sourceOf = { chatId: draft ? draft.sourceChatId : first!.chatId }
  const savedId = savedChatId(accountUid), ownName = useOwnFace(accountUid).name
  const [targets, setTargets] = useState<ForwardTarget[] | null>(null)
  const [rooms, setRooms] = useState<InquiryForwardRoom[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [selectedRooms, setSelectedRooms] = useState<string[]>([])
  // P2 gaps-10 #15 (window_peer_menu.cpp:3266-3307 · :3532-3578): one press goes to that chat — it opens with the forward in
  // its field, nothing sent (submit → forwardOpensDraft) — and several are chosen after «채팅 선택» from the right button, or a
  // press with Shift, Ctrl or ⌘. An inquiry room is always chosen (it is sent to, not drafted).
  // An inquiry's own message goes at once wherever it goes (forwardOpensDraft), so chats are chosen for it from the start and «전달» sends: one press never does.
  // several: begun by «채팅 선택» at the foot (the phones' «선택»), or by such a message — it stays with nothing chosen yet.
  const [picking, setPicking] = useState(inquiry), [chosenOne, setChosenOne] = useState(false)
  const [several, setSeveral] = useState(inquiry)
  const [query, setQuery] = useState('')
  // #355 (share-comment.tsx): the words written here go before what is forwarded, with the send's silence or time.
  const [comment, setComment] = useState(''), words = picking ? trimChatInput(comment) : '', commented = words ? { comment: words } : {}
  written.current = Boolean(words)
  // P2 gaps-67 F1: the row chosen with ↑↓ (peer-keys.ts).
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [operationId] = useState(() => crypto.randomUUID())
  // #837: pressed again, the box sends the same thing, not another copy: the ids of the chats' messages are kept, and once the chats have theirs a later
  // press is another operation. The rooms' ids come from the operation (main inquiry-copy-id.ts).
  const chatsOperation = useRef(operationId), copies = useRef(new Map<string, string[]>())
  const copyIds = (chatId: string): string[] => { let ids = copies.current.get(chatId); if (!ids) { ids = messages.map(() => crypto.randomUUID()); copies.current.set(chatId, ids) } return ids }
  const [progress, setProgress] = useState<ForwardProgress | null>(null)
  // A draft's messages are read again in main, and may hold media to prepare.
  const media = Boolean(draft) || messages.some(message => message.kind !== 'text')
  useDesktopEvent(event => { if (event.type === 'forward-progress' && event.accountUid === accountUid && event.progress.operationId === chatsOperation.current) setProgress(event.progress) })
  useEffect(() => {
    let current = true
    if (draft) {
      // The draft's targets are the chats; an inquiry room is reached from the open room's own menu.
      void window.morse.forwardDraftTargets(accountUid, draft.chatId).then(list => { if (current) setTargets(list) })
        .catch(reason => { if (current) { setTargets([]); setError(errorText(reason, tr('전달할 대화를 불러오지 못했습니다.'))) } })
      return () => { current = false }
    }
    const source = { chatId: sourceChatId(first!, origin), messageId: first!.id, version: first!.version }
    void (inquiry ? window.morse.inquiryForwardTargets(accountUid, source) : window.morse.forwardTargets(accountUid, source))
      .then(list => { if (current) setTargets(list) }).catch(reason => { if (current) { setTargets([]); setError(errorText(reason, tr('전달할 대화를 불러오지 못했습니다.'))) } })
    // A 1:1 inquiry room takes a forwarded message too; a room that cannot be listed simply is not offered.
    void window.morse.inquiryForwardRooms(accountUid, source).then(list => { if (current) setRooms(list) }).catch(() => { if (current) setRooms([]) })
    return () => { current = false }
  }, [accountUid, first?.chatId, first?.id, first?.version, inquiry, draft?.chatId])
  const shown = useMemo(() => (targets ?? []).map(target => target.chatId === savedId ? { ...target, title: ownName } : target)
    .filter(target => !query || (target.chatId === savedId ? savedMatches(query, ownName) : searchFold(target.title).includes(searchFold(query)))), [targets, query, savedId, ownName])
  const shownRooms = useMemo(() => rooms.filter(room => !query || searchFold(room.title).includes(searchFold(query))), [rooms, query])
  // peerListPartitionRows(isSelf): Saved Messages leads the whole list, above the inquiry rooms as well.
  const saved = useMemo(() => shown.find(target => target.chatId.startsWith('memo_')) ?? null, [shown])
  const others = useMemo(() => shown.filter(target => target !== saved), [shown, saved])
  // P2 gaps-10 #16 (PeerListBox addSelectItem, peer_list_box.cpp:363-377 · :134-140): the chats chosen as chips; ✕ takes one off.
  const chips = [...selected.map(chatId => ({ id: chatId, title: chatId === savedId ? ownName : (targets ?? []).find(target => target.chatId === chatId)?.title ?? tr('대화'), remove: () => toggle(chatId, true) })),
    ...selectedRooms.map(inquiryId => ({ id: `room:${inquiryId}`, title: rooms.find(room => room.inquiryId === inquiryId)?.title ?? tr('1:1 문의'), remove: () => toggleRoom(inquiryId, true) }))]
  const chosen = selected.length + selectedRooms.length
  // The rows' keys as drawn: Saved Messages, the inquiry rooms, the chats.
  const order = [...(saved ? [saved.chatId] : []), ...shownRooms.map(room => `room:${room.inquiryId}`), ...others.map(target => target.chatId)]
  // Contract «다름 6»: the send menu's rows (tdesktop ShareBox::sendMenuDetails). The queue takes copies once
  // forward_media_share is on; «온라인시 보내기» needs the one 1:1's last seen shown, watched while it is chosen.
  const [scheduleOn, setScheduleOn] = useState(false)
  // Self-review ②: a schedule stopped partway queued some copies — then only the schedule again (its ids: only what is
  // missing) or «취소»; «전달» · «무음 전송» would send those copies a second time.
  const [queuedSome, setQueuedSome] = useState(false)
  useEffect(() => {
    let current = true
    void window.morse.forwardScheduleAvailable(accountUid).then(on => { if (current) setScheduleOn(on) }).catch(() => {})
    return () => { current = false }
  }, [accountUid])
  // Review 09:5x ①: every chosen 1:1's last seen is watched while it is chosen (tdesktop all_of CanScheduleUntilOnline).
  const targetOf = (chatId: string): ForwardTarget | undefined => targets?.find(target => target.chatId === chatId)
  const directKey = selected.filter(chatId => chatId !== savedId && targetOf(chatId)?.kind === 'direct' && !targetOf(chatId)?.official).join(',')
  const directChosen = useMemo(() => directKey ? directKey.split(',') : [], [directKey])
  useEffect(() => {
    if (!directChosen.length) return
    void window.morse.sharePresencePeers(accountUid, directChosen).catch(() => {})
    return () => { void window.morse.sharePresencePeers(accountUid, []).catch(() => {}) }
  }, [accountUid, directChosen])
  const dialogs = useDesktop(snapshot => snapshot?.dialogs ?? null), presence = useDesktop(snapshot => snapshot?.presence ?? null)
  const peerOf = (chatId: string) => {
    const peer = directChosen.includes(chatId) ? dialogs?.find(dialog => dialog.id === chatId)?.participantUids.find(uid => uid !== accountUid) : undefined
    return peer ? presence?.[peer] ?? null : null
  }
  const rows = forwardSheetRows({ chats: selected.map(chatId => ({ chatId, kind: targetOf(chatId)?.kind ?? 'group', peer: peerOf(chatId), official: Boolean(targetOf(chatId)?.official) })),
    rooms: selectedRooms.length, savedId, fromInquiry: inquiry, scheduleOn })
  // Contract Y1 (15:5x): a 1:1 with a person this account blocked is refused before anything is written, with the reason
  // the profile's «메시지 보내기» gives (info-panel startChat) — send now, silent, the schedule box and the queue alike.
  // Self-review 11-20 18:4x #1: the list is main's listened one, read when pressed; not read yet, the write waits for it
  // and says why when it does not come — a 1:1 is never written to on an unknown list.
  const peerUidOf = (chatId: string): string | null => dialogs?.find(dialog => dialog.id === chatId)?.participantUids.find(uid => uid !== accountUid) ?? null
  const refuseBlocked = async (): Promise<boolean> => {
    const chats = selected.map(chatId => ({ chatId, kind: targetOf(chatId)?.kind ?? 'group', peerUid: peerUidOf(chatId) }))
    if (chats.some(chat => chat.kind === 'direct' && chat.chatId !== savedId)) {
      try { await waitFor(() => blockedUidsNow(accountUid) ? true : null, 10000, tr('차단 목록을 불러오지 못했습니다.')) }
      catch (reason) { setError(errorText(reason, tr('차단 목록을 불러오지 못했습니다.'))); return true }
    }
    const blocked = blockedChoice(chats, savedId, blockedUidsNow(accountUid))
    if (blocked) setError(tr('차단한 사용자입니다. 차단을 해제한 뒤 메시지를 보낼 수 있어요.'))
    return blocked
  }
  // Review 09:5x ④ (D3): a send now from this box began putting copies in — no schedule from it after, so they are not
  // queued a second time (self-review ② the other way).
  const [sentNow, setSentNow] = useState(false)
  const toggle = (chatId: string, keep = false): void => { if (pickClearsSearch(!selected.includes(chatId), keep)) setQuery(''); setSelected(current => current.includes(chatId) ? current.filter(id => id !== chatId)
    : chosen < maxForwardTargets ? [...current, chatId] : current) }
  const toggleRoom = (inquiryId: string, keep = false): void => { if (pickClearsSearch(!selectedRooms.includes(inquiryId), keep)) setQuery(''); setSelectedRooms(current => current.includes(inquiryId) ? current.filter(id => id !== inquiryId)
    : chosen < maxForwardTargets && selectedRooms.length < maxInquiryForwardTargets ? [...current, inquiryId] : current) }
  function choose(chatId: string, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): void {
    if (picking || event.shiftKey || event.ctrlKey || event.metaKey) { setPicking(true); toggle(chatId, event.shiftKey); return }
    setSelected([chatId]); setSelectedRooms([]); setChosenOne(true)
  }
  function pickKey(key: string, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): void {
    if (key.startsWith('room:')) { setPicking(true); toggleRoom(key.slice(5), event.shiftKey) } else choose(key, event)
  }
  // P2 gaps-67 F2 (window_peer_menu.cpp:3266-3280): with nothing chosen one press opens that chat again.
  useEffect(() => { if (!chosen && picking && !busy && !several) setPicking(false) }, [chosen, picking, busy, several])
  // The words go with their field: one press opens a chat then, and must not send words nobody sees.
  useEffect(() => { if (!picking) setComment('') }, [picking])
  useEffect(() => { if (picked) document.querySelector<HTMLElement>(`.share-box [data-key="${CSS.escape(picked)}"]`)?.scrollIntoView({ block: 'nearest' }) }, [picked])
  useEffect(() => {
    if (!chosenOne || selected.length !== 1 || selectedRooms.length) return
    setChosenOne(false); void submit()
  }, [chosenOne, selected, selectedRooms])
  const pickMenu = (chatId: string) => (event: ReactMouseEvent<HTMLButtonElement>) => { event.preventDefault(); popupMenu.open(pointFor(event, event.currentTarget), [
    { label: tr('채팅 선택'), icon: <CheckSquare size={18} />, onSelect: () => { setPicking(true); if (!selected.includes(chatId)) toggle(chatId, true) } }
  ]) }
  // P2 gaps-35 S3 (history_widget.cpp:10966-10978 → window_peer_menu.cpp:3573-3574 · :3673-3674): the success callback — the
  // chosen messages behind the box are let go only now.
  const forwarded = (): void => { if (items.kind === 'messages') items.done?.() }
  async function submit(silent = false): Promise<void> {
    if (busy || !chosen || queuedSome) return
    // Busy while the list is waited for, so a second press meanwhile goes nowhere.
    setBusy(true); setError('')
    if (await refuseBlocked()) return setBusy(false)
    // «받는 이 바꾸기» from the options box carries the option not saved there (draft_options.cpp:1050-1060): the draft
    // takes it now, before it moves or goes. A box closed without a choice leaves the draft's own option.
    // Self-review ≈12-31 F5: busy before the write, so a second press meanwhile goes nowhere.
    setBusy(true); setError('')
    try { if (draft) await window.morse.setForwardDraftDrop(accountUid, draft.chatId, draft.drop) }
    catch (reason) { setError(errorText(reason, tr('메시지를 전달하지 못했습니다.'))); setBusy(false); return }
    // F-forward: one chat chosen — that chat opens with the forward in its field, and the person sends it
    // (window_peer_menu.cpp:3532-3563 → MainWidget::setForwardDraft, which opens the chat at its unread). Nothing is sent here.
    // tdesktop's send menu submits with its options (share_box.cpp:586-600): «무음 전송» goes at once, to one chat too.
    // #355: with words written the forward goes at once to one chat too, as from tdesktop's box of several (DefaultForwardCallback).
    if (!silent && !words && forwardOpensDraft({ chats: selected, rooms: selectedRooms.length, savedId, sourceChatId: sourceOf.chatId, fromInquiry: inquiry })) {
      const target = selected[0]!
      setBusy(true); setError('')
      try {
        if (draft) await window.morse.moveForwardDraft(accountUid, draft.chatId, target)
        else await window.morse.setForwardDraft(accountUid, target, messages.map(message => ({ chatId: message.chatId, messageId: message.id, version: message.version })))
        close(); forwarded()
        controller.openChat(target)
      } catch (reason) { setError(errorText(reason, tr('메시지를 전달하지 못했습니다.'))) }
      finally { setBusy(false) }
      return
    }
    setBusy(true); setError('')
    try {
      if (selected.length) { await forwardToChats(silent); chatsOperation.current = crypto.randomUUID(); copies.current.clear() }
      if (selectedRooms.length) setSentNow(true)
      const { missed, why } = await forwardToRooms(messages.length, selectedRooms, (index, inquiryIds) => trackWrite(window.morse.forwardToInquiries(accountUid, { id: `${operationId}-${index}`,
        source: { chatId: sourceChatId(messages[index]!, origin), messageId: messages[index]!.id, version: messages[index]!.version }, inquiryIds, ...(index === 0 ? commented : {}) })), reason => errorText(reason, tr('메시지를 전달하지 못했습니다.')))
      if (missed.length) {
        // Only what is left stays chosen: pressed again, the chats and rooms that have it get nothing more.
        const went = chosen - missed.length
        setSelected([]); setSelectedRooms(missed)
        setError(went ? [tr('대화 {0}곳에 전달했고, {1}곳에는 전달하지 못했어요.', [went, missed.length]), why].filter(Boolean).join(' ') : why || tr('메시지를 전달하지 못했습니다.'))
        return
      }
      // Saved Messages alone, sent at once from another chat, says where it went (lng_share_message_to_saved_messages).
      const toSaved = selected.length === 1 && !selectedRooms.length && selected[0] === savedId
      controller.toast(toSaved ? tr('저장한 메시지로 전달했습니다.') : chosen === 1 ? tr('메시지를 전달했습니다.') : tr('{0}개 대화에 전달했습니다.', [chosen]))
      close(); forwarded()
    } catch (reason) { setError(errorText(reason, tr('메시지를 전달하지 못했습니다.'))) }
    finally { setBusy(false) }
  }
  // The chats go through the delivery queue, as every forward into a chat does.
  async function savedReady(): Promise<void> { if (selected.includes(savedId)) await savedChatReady(accountUid) }
  async function forwardToChats(silent: boolean): Promise<void> {
    await savedReady()
    setSentNow(true)
    // The draft's messages are read again in main and sent from there; the draft leaves its chat once they are queued.
    if (draft) { await trackWrite(window.morse.sendForwardDraft(accountUid, draft.chatId, chatsOperation.current, selected, silent, words || undefined)); return }
    // A silent forward goes as a batch, which carries the silence to each copy (prepareForwardBatch).
    if (messages.length > 1 || silent) {
      const batch = { id: chatsOperation.current, sources: messages.map(message => ({ chatId: sourceChatId(message, origin), messageId: message.id, version: message.version })),
        targets: selected.map(chatId => ({ chatId, messageIds: copyIds(chatId) })), ...(silent ? { silent: true as const } : {}), ...commented }
      await trackWrite(inquiry ? window.morse.forwardInquiryBatch(accountUid, batch) : window.morse.forwardBatch(accountUid, batch))
    } else {
      const request = { id: chatsOperation.current, source: { chatId: sourceChatId(first!, origin), messageId: first!.id, version: first!.version }, targets: selected.map(chatId => ({ chatId, messageId: copyIds(chatId)[0]! })), ...commented }
      await trackWrite(inquiry ? (media ? window.morse.forwardInquiryMedia(accountUid, request) : window.morse.forwardInquiryText(accountUid, request))
        : media ? window.morse.forwardMedia(accountUid, request) : window.morse.forwardText(accountUid, request))
    }
  }
  // «예약 전송» · «리마인더 설정» · «온라인시 보내기»: the copies go into each chat's queue (main scheduleForwardSheet); the box
  // closes once all are there, and stays with the reason when refused. Pressed again, the same copies (the box's ids).
  async function scheduleSheet(kind: 'scheduled' | 'online', scheduledAt: number | null, silent: boolean): Promise<void> {
    if (busy || !selected.length || sentNow) return
    setBusy(true); setError('')
    if (await refuseBlocked()) return setBusy(false)
    setBusy(true); setError('')
    try {
      if (draft) await window.morse.setForwardDraftDrop(accountUid, draft.chatId, draft.drop)
      await savedReady()
      const result = await trackWrite(window.morse.scheduleForwardSheet(accountUid, { id: operationId, kind, scheduledAt, silent, targets: selected, ...commented,
        items: draft ? { draftChatId: draft.chatId } : { sources: messages.map(message => ({ chatId: message.chatId, messageId: message.id, version: message.version })) } }))
      if (result !== 'done') { setQueuedSome(true); setError(result.partial); return }
      controller.toast(kind === 'scheduled' ? tr('메시지가 예약됐어요') : tr('상대방이 접속하면 자동 전송돼요'))
      close(); forwarded()
    } catch (reason) { setError(errorText(reason, tr('메시지를 보내지 못했어요.'))) }
    finally { setBusy(false) }
  }
  const openSendMenu = (point: { x: number; y: number }): void => {
    if (busy || !chosen || (!(rows.silent && !queuedSome) && !(rows.schedule && !sentNow) && !(rows.online && !sentNow))) return
    const label = rows.schedule === 'reminder' ? tr('리마인더 설정') : tr('예약 전송')
    popupMenu.open(point, [
      rows.silent && !queuedSome && { label: tr('무음 전송'), icon: <BellOff size={18} />, onSelect: () => { void submit(true) } },
      // P2 gaps-39 3-1 (menu_send.cpp:747-768): silent, scheduled, then when online.
      rows.schedule && !sentNow && { label, icon: <Clock size={18} />, onSelect: () => { void refuseBlocked().then(blocked => { if (!blocked) showScheduleBox((at, silent) => { void scheduleSheet('scheduled', at, silent) }, label) }) } },
      rows.online && !sentNow && { label: tr('온라인시 보내기'), icon: <Wifi size={18} />, onSelect: () => { void scheduleSheet('online', null, false) } }
    ])
  }
  const cancel = (): void => {
    if (busy && media) void window.morse.cancelForward(accountUid, chatsOperation.current).catch(() => {})
    close()
  }
  return <Box title={count > 1 ? tr('메시지 {0}개 전달', [count]) : tr('전달')} width={400} className="share-box" buttons={<>
    <button className="button flat" onClick={cancel}>{tr('취소')}</button>
    {picking || chosen || busy ? <button className="button flat" disabled={busy || !chosen || queuedSome} onClick={() => { void submit() }}
      onContextMenu={event => { event.preventDefault(); openSendMenu(pointFor(event, event.currentTarget)) }}>{busy && <Spinner size={14} />}{chosen ? tr('전달 ({0})', [chosen]) : tr('전달')}</button>
      : <button className="button flat" onClick={() => { setSeveral(true); setPicking(true) }}>{tr('채팅 선택')}</button>}
  </>}>
    {chips.length > 0 && <div className="peer-chips">{chips.map(chip => <button key={chip.id} type="button" className="peer-chip" disabled={busy} onClick={chip.remove}>
      <span className="ellipsis">{chip.title}</span><X size={12} /></button>)}</div>}
    <label className="search-field"><Search size={16} /><input value={query} placeholder={tr('대화 검색')} data-autofocus onChange={event => { setQuery(event.target.value); setPicked(null) }} onKeyDown={event => {
      if (clearsSearch(event.key, query)) { event.preventDefault(); event.stopPropagation(); setQuery(''); setPicked(null); return }
      const action = peerSearchKey(event.key, query, picked, order, chips.length, composingKey(event.nativeEvent))
      if (action?.kind === 'step') { event.preventDefault(); setPicked(pickStep(order, picked, action.step)) }
      else if (action?.kind === 'remove-last' && !busy) { event.preventDefault(); chips[chips.length - 1]!.remove() }
      else if (action?.kind === 'choose') { event.preventDefault(); if (!busy) pickKey(action.key, event) } }} /></label>
    <div className="peer-list" aria-busy={targets === null}>
      {targets === null ? <div className="empty-state"><Spinner size={22} /></div> : !shown.length && !shownRooms.length ? <div className="empty-state">{query ? tr('검색 결과가 없습니다.') : tr('전달할 수 있는 대화가 없습니다.')}</div>
        : <>{saved && <button type="button" className={`peer-row${picked === saved.chatId ? ' selected' : ''}`} data-key={saved.chatId} aria-pressed={selected.includes(saved.chatId)} disabled={busy || (!selected.includes(saved.chatId) && chosen >= maxForwardTargets)} onClick={event => choose(saved.chatId, event)} onContextMenu={pickMenu(saved.chatId)}>
          <SelfAvatar accountUid={accountUid} size={42} />
          <span className="peer-row-text"><strong className="peer-row-name"><SelfName name={saved.title} /></strong><small>{tr('저장한 메시지')}</small></span>
          {picking && <RoundCheck checked={selected.includes(saved.chatId)} />}
        </button>}
        {shownRooms.map(room => {
          const checked = selectedRooms.includes(room.inquiryId)
          return <button key={room.inquiryId} type="button" className={`peer-row${picked === `room:${room.inquiryId}` ? ' selected' : ''}`} data-key={`room:${room.inquiryId}`} aria-pressed={checked} disabled={busy || (!checked && (chosen >= maxForwardTargets || selectedRooms.length >= maxInquiryForwardTargets))} onClick={event => { setPicking(true); toggleRoom(room.inquiryId, event.shiftKey) }}>
            <Avatar name={room.title} size={42} />
            <span className="peer-row-text"><strong className="ellipsis">{room.title}</strong><small>{tr('1:1 문의')}</small></span>
            {picking && <RoundCheck checked={checked} />}
          </button>
        })}
        {others.map(target => {
          const checked = selected.includes(target.chatId)
          return <button key={target.chatId} type="button" className={`peer-row${picked === target.chatId ? ' selected' : ''}`} data-key={target.chatId} aria-pressed={checked} disabled={busy || (!checked && chosen >= maxForwardTargets)} onClick={event => choose(target.chatId, event)} onContextMenu={pickMenu(target.chatId)}>
            <DialogAvatar chatId={target.chatId} name={target.title} size={42} />
            <span className="peer-row-text"><PeerRowName name={target.title} official={target.official} /><small>{target.kind === 'group' ? target.memberCount ? tr('멤버 {0}명', [target.memberCount]) : tr('그룹', [], 'kind') : tr('개인 대화')}</small></span>
            {picking && <RoundCheck checked={checked} />}
          </button>
        })}</>}
    </div>
    {picking && chosen > 0 && <ShareComment value={comment} disabled={busy || queuedSome} change={setComment} send={() => { void submit() }} />}
    {busy && progress && <p className="box-note" role="status">{progress.phase === 'saving' ? tr('전달 내용을 저장하고 있습니다…') : tr('첨부 준비 중 {0} / {1}', [progress.current, progress.count])}</p>}
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

function showBox(accountUid: string, items: ShareItems): void {
  const written = { current: false }
  controller.showLayer(close => <ShareBox accountUid={accountUid} items={items} written={written} close={close} />, { keepOnOutsideClick: () => written.current })
}
export function showShareBox(accountUid: string, messages: ChatMessage[], origin: ShareOrigin = { kind: 'chat' }, done?: () => void): void {
  if (!messages.length) return
  showBox(accountUid, { kind: 'messages', messages, origin, done })
}
// «받는 이 바꾸기» in the forward bar's options.
export function showForwardDraftBox(accountUid: string, draft: ForwardDraftView): void {
  showBox(accountUid, { kind: 'draft', draft })
}
