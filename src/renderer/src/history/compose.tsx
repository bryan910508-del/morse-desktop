import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fieldHeight } from './field-height'
import { Check, File as FileIcon, Forward, Image as ImageIcon, Mic, Pencil, Reply, Send, X, Languages, Plus, BellOff, Wifi, Clock, CalendarPlus, ChartNoAxesColumn, Smile, NotebookPen } from 'lucide-react'
import type { ChatMessage, DialogSummary } from '../../../shared/model'
import type { OutgoingSnapshot } from '../../../shared/delivery'
import type { ReplyBinding, ReplyDraftSnapshot } from '../../../shared/reply-draft'
import { noteOfWire, noteWire } from '../../../shared/note-message'
import { heldNote, holdNote, useHeldNote, type HeldNote } from './held-note'
import { composeBarJumps, largePasteText } from '../../../shared/compose-reach'
import { draftTextLimit } from '../../../shared/validation'
import type { VoiceDraftRecord } from '../../../shared/voice-draft'
import { sendsOnEnter } from '../../../shared/shortcuts'
import { textBesideFiles } from '../../../shared/insert-text'
import { replyStepKey } from '../../../shared/reply-step'
import { outgoingText } from '../../../shared/validation'
import type { PressedSend } from './pressed-sends'
import { maxPhotoSelection } from '../../../shared/uploads'
import { desktop, useDesktop, useDesktopEvent } from '../app/store'
import { translateAllNote, translationUnavailableNote, translationAvailable } from '../../../shared/translation'
import { useTypingReport, typingIdleMs } from '../app/typing'
import { EntityPanel } from './entity-panel'
import { StickerPackItemView } from './sticker-pack-sheet'
import { singleEmoji, stickerSuggestions } from '../../../shared/sticker-suggest'
import { EmojiSuggestStrip, useEmojiSuggest } from './emoji-suggest'
import { canSendSilently, isSavedMessages } from '../../../shared/silent-send'
import { controller, useUi } from '../app/ui'
import { errorText } from '../app/format'
import { useSlow } from '../app/slow'
import { draftFlushers, trackWrite } from '../app/drafts'
import { FieldDraftKeeper } from '../app/field-draft'
import { useShortcut } from '../app/shortcuts'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { pasteFiles, pasteTextFile, pickFiles } from '../boxes/send-files-box'
import { registerComposerField } from './composer-text'
import { editMessage } from './message-overlay'
import { VoiceDraftBar, VoiceRecordBar } from './voice-record'
import { RecordButton, useRecordChoice, type HeldRef } from './record-button'
import { keyRecordsVoice, showsRecordButton } from './record-availability'
import { RoundVideoRecorder, type RoundVideoTarget } from './round-video-record'
import { restingPlace, useResting } from './resting-recording'
import { resetAutoTranslation } from '../app/translations'
import { chatDeferredActions, chatDeferredItems, DeferredButton, showDeferredList, showScheduleBox } from './deferred-send'
import type { DeferredItem } from '../../../shared/deferred-send'
import { showEventBox } from './event-box'
import { showRoomPollBox } from './poll-box'
import { pollRoomAllowed } from '../../../shared/poll-draft'
import { composeBar, dropNext, editTextChanged, type ForwardDraftView } from '../../../shared/forward-draft'
import { confirmBox } from '../ui/layers'
import { onlineSendOffered } from '../../../shared/forward-sheet'
import { showForwardOptionsBox } from '../boxes/forward-options-box'
import { language, tr } from '../../../shared/i18n'
import { translateTargetName } from '../../../shared/translate-target'
import { useRoomTarget } from '../app/translate-target'
import { showTranslateTargetBox } from './translate-target-box'
import { blockedPeerOf } from '../../../shared/account-tools'
import { setBlocked, useBlockedUids } from '../app/blocked-users'
import { autoDeleteTinyText } from '../dialogs/list-reach'
import { canChangeAutoDelete } from '../../../shared/chat-auto-delete'
import { autoDeleteToast, showChatAutoDeleteBox } from '../boxes/auto-delete-box'


// P2 gaps-22 ★13 (TTLButton, history_view_ttl_button.cpp:28-40 · TTLValidator::showToast, menu_ttl_validator.cpp:36-46): the field's
// timer opens the chat's auto-delete box for one who may change it, else says when its messages go.
function autoDeleteTimer(accountUid: string, dialog: DialogSummary): void {
  if (canChangeAutoDelete(dialog, accountUid)) showChatAutoDeleteBox(accountUid, dialog)
  else autoDeleteToast(dialog.autoDeleteSeconds ?? 0)
}

// HistoryView::ComposeControls: local draft saved on every change, immediate
// send into the durable outbox, reply/edit bars and the voice record bar.
const noDeferredItems: DeferredItem[] = []
// P2 gaps-28 ★3: the words of an edit the main process refused, kept until that edit opens again.
const restoredEdits = new Map<string, string>()
// #456: the words of an edit the queue refused, for the edit box that opens on the message again.
export function keepEditWords(messageId: string, words: string): void { restoredEdits.set(messageId, words) }

// #817: «전체번역» on says first what it does, and on the server's route where the words go (translateAllNote); off asks nothing.
async function turnAutoTranslation(on: boolean): Promise<void> {
  if (on && !await confirmBox({ title: tr('전체번역'), text: translateAllNote(desktop.value?.translationRoute), confirm: tr('확인') })) return
  if (on) resetAutoTranslation()
  await window.morse.updatePreferences({ autoTranslateChats: on }).catch(reason => controller.toast(errorText(reason, tr('전체번역 설정을 바꾸지 못했습니다.')), 'error'))
}
export function Compose({ accountUid, chatId, dialog, pending = false, outgoing, reply, editing, onCancelEdit, onEditAgain, onRemoveEdited, onTyped, onEditLast, onSent, onPressed, onPressSettled, onReplyStep, onScrollHistory, onJumpTo }: {
  accountUid: string; chatId: string; dialog: DialogSummary | null; pending?: boolean; outgoing: OutgoingSnapshot; reply: ReplyDraftSnapshot
  editing: ChatMessage | null; onCancelEdit(): void; onEditAgain(message: ChatMessage): void; onRemoveEdited(message: ChatMessage): void; onEditLast(): void; onSent(): void
  // #714: a new message is being made here — typed, recorded, or its words put back.
  onTyped?(): void
  // B306: the text is drawn in the history as the field empties (pressed-sends.ts); settled once the queue has answered.
  onPressed?(send: PressedSend): void; onPressSettled?(id: string, stored: boolean): void
  // P2 gaps-4 #3: Ctrl+↑/↓ (⌘ on macOS) moves the reply a message back or on; true when it did something.
  onReplyStep?(direction: -1 | 1): boolean
  // P2 gaps-13 #12: ↑ with a reply chosen scrolls the history (history_widget.cpp:9267-9273).
  onScrollHistory?(direction: -1 | 1): void
  // P2 gaps-6 ★3: shows a message of this chat (the edited one, the replied-to original).
  onJumpTo?(messageId: string): void
}) {
  const platform = useDesktop(snapshot => snapshot?.platform ?? 'unsupported')
  const enterToSend = useDesktop(snapshot => snapshot?.preferences.enterToSend ?? true)
  const spellCheck = useDesktop(snapshot => snapshot?.preferences.spellCheck ?? true)
  const focusToken = useUi(state => state.composerFocus)
  const [text, setText] = useState(''), [editText, setEditText] = useState('')
  const [loaded, setLoaded] = useState(false), [recording, setRecording] = useState<false | 'voice' | 'video'>(false)
  // Telegram's record button: a click switches between voice and video, a held press records (B401: in what the
  // computer can record, and not there at all without a microphone).
  const record = useRecordChoice()
  const held = useRef<HeldRef | undefined>(undefined), root = useRef<HTMLDivElement>(null)
  const [voiceDraft, setVoiceDraft] = useState<VoiceDraftRecord | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const latest = useRef(''), dirty = useRef(false), available = useRef(false), sending = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const replyRef = useRef(reply); replyRef.current = reply
  // F-forward: the forward waiting in this chat's field (main holds it, session.ts setForwardDraft); the newest read wins.
  const [forward, setForward] = useState<ForwardDraftView | null>(null)
  const forwardRef = useRef(forward); forwardRef.current = forward
  const forwardRead = useRef(0), forwardSending = useRef(false)
  const readForward = useCallback((): void => {
    const turn = ++forwardRead.current
    void window.morse.forwardDraft(accountUid, chatId).then(value => { if (forwardRead.current === turn) setForward(value) }).catch(() => {})
  }, [accountUid, chatId])
  useEffect(() => { setForward(null); readForward() }, [readForward])
  useDesktopEvent(event => { if (event.type === 'forward-draft-changed' && event.accountUid === accountUid && event.chatId === chatId) readForward() })
  // Contract F-forward «다름 5»: whether «예약 전송» · «온라인시 보내기» also queue the field's forward (forward_media_share on).
  const [forwardLater, setForwardLater] = useState(false)
  useEffect(() => {
    let live = true
    if (!forward) { setForwardLater(false); return }
    void window.morse.forwardScheduleAvailable(accountUid).then(on => { if (live) setForwardLater(on) }).catch(() => { if (live) setForwardLater(false) })
    return () => { live = false }
  }, [accountUid, Boolean(forward)])
  // #142 (review 12-01 11:4x): offered as Telegram-iOS offers it — an exact last seen, not online now (onlineSendOffered).
  // Review 11-23 13:4x: «온라인시 보내기» where the share box's rule takes it (onlineSendRefusal, tdesktop
  // CanScheduleUntilOnline) — a 1:1 with one other person, not an official account, not Saved Messages, last seen shown —
  // for the text and the field's forward alike; main checks it again (session.ts deferredTarget).
  const onlinePeer = dialog?.kind === 'direct' && dialog.participantUids.length === 2 ? dialog.participantUids.find(uid => uid !== accountUid) ?? null : null
  const onlinePresence = useDesktop(snapshot => onlinePeer ? snapshot?.presence[onlinePeer] ?? null : null)
  const onlineOk = Boolean(dialog) && onlineSendOffered({ chatId, kind: dialog!.kind, official: Boolean(dialog!.official), peerDeleted: Boolean(dialog!.peerDeleted), peerUid: onlinePeer, peer: onlinePresence }, `memo_${accountUid}`)
  // B51·B343: «전체번역» only where a translation can be made (this device, or the server while its switch is on);
  // elsewhere a saved «on» means nothing and the menu says why.
  const canTranslate = useDesktop(snapshot => translationAvailable(snapshot?.translationRoute))
  const autoTranslateChats = useDesktop(snapshot => snapshot?.preferences.autoTranslateChats ?? false) && canTranslate
  const translateTo = useRoomTarget(accountUid, chatId)
  const [focused, setFocused] = useState(false), [entities, setEntities] = useState(false)
  // P2 gaps-47 E2: the emoji panel stays once opened, hidden while closed (its place and search kept).
  const [entitiesSeen, setEntitiesSeen] = useState(false)
  useEffect(() => { if (entities) setEntitiesSeen(true) }, [entities])
  // P2 gaps-13 ★1 (history_widget.cpp:2291-2306 SendTyping · !_editMsgId): «typing» only for a few seconds after the person changed
  // the field — not for a chat opening with its draft, words given back by the send box, or an edit.
  const [keying, setKeying] = useState(false), keyingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(keyingTimer.current), [])
  // iOS MorseEntityKeyboard insertEmoji: at the caret, replacing a selection.
  function insertEmoji(emoji: string): void {
    const element = field.current
    const current = editing ? editText : latest.current
    const start = element?.selectionStart ?? current.length, end = element?.selectionEnd ?? current.length
    const next = current.slice(0, start) + emoji + current.slice(end)
    if (next.length > 30000) return
    change(next)
    requestAnimationFrame(() => { const target = field.current; if (target) { target.focus(); target.setSelectionRange(start + emoji.length, start + emoji.length) } })
  }
  // Review 11:4x S1: «무음 전송» from a sticker's menu sends it silently, and the forward in the field with it.
  async function sendSticker(stickerId: string, silent = false): Promise<void> {
    setEntities(false)
    const binding = replyRef.current.selection
    if (binding && replyRef.current.status !== 'ready') { controller.toast(tr('답장할 메시지를 불러오는 중이에요. 잠시 후 보내거나 답장을 취소해 주세요.'), 'error'); return }
    // The forward in the field follows the sticker (tdesktop SendExistingMedia → finishForwarding, api_sending.cpp:303-360).
    try { await trackWrite(window.morse.sendSticker(accountUid, chatId, crypto.randomUUID(), stickerId, binding, silent)); if (forwardRef.current) void sendForward(silent); onSent() }
    catch (reason) { controller.toast(errorText(reason, tr('처리하지 못했습니다. 다시 시도해 주세요.')), 'error') }
  }
  // A sticker of an installed set (Telegram's sticker pack tabs): fetched into this device's library, then sent.
  async function sendPackSticker(setId: string, itemId: string, silent = false): Promise<void> {
    setEntities(false)
    const binding = replyRef.current.selection
    if (binding && replyRef.current.status !== 'ready') { controller.toast(tr('답장할 메시지를 불러오는 중이에요. 잠시 후 보내거나 답장을 취소해 주세요.'), 'error'); return }
    try { await trackWrite(window.morse.sendPackSticker(accountUid, chatId, crypto.randomUUID(), setId, itemId, binding, silent)); if (forwardRef.current) void sendForward(silent); onSent() }
    catch (reason) { controller.toast(errorText(reason, tr('처리하지 못했습니다. 다시 시도해 주세요.')), 'error') }
  }

  const flush = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current)
    if (!dirty.current || !available.current) return
    dirty.current = false
    const value = latest.current
    try { await trackWrite(window.morse.saveDraft(accountUid, chatId, value)) }
    catch (error) { if (latest.current === value) dirty.current = true; throw error }
  }, [accountUid, chatId])

  useEffect(() => {
    let alive = true
    latest.current = ''; dirty.current = false; available.current = false
    setText(''); setLoaded(false); setRecording(false); setVoiceDraft(null)
    void window.morse.draft(accountUid, chatId).then(value => {
      if (!alive) return
      available.current = true
      if (!dirty.current) { latest.current = value; setText(value) }
      setLoaded(true)
    }).catch(() => { if (alive) setLoaded(true) })
    // A recording kept on this device takes the place of the field until it is sent or deleted.
    void window.morse.readVoiceDraft(accountUid, chatId).then(record => { if (alive && record.chatId === chatId) setVoiceDraft(record) }).catch(() => {})
    draftFlushers.add(flush)
    // B530: leaving the room sends its cloud draft at once (tdesktop setActiveChatEntry → saveCurrentDraftToCloud).
    return () => { alive = false; draftFlushers.delete(flush); void flush().catch(() => {}).finally(() => { void window.morse.pushDraft(accountUid, chatId).catch(() => {}) }) }
  }, [accountUid, chatId, flush])
  // #869: the video message the app's lock took this chat's recording bar away from is there again with the chat.
  const place = restingPlace(accountUid, 'chat', chatId), resting = useResting(place)
  useEffect(() => { if (resting && !recording) { held.current = undefined; setRecording(resting.kind) } }, [resting, recording])
  // B530: so does the window going away (hidden or minimized).
  useEffect(() => {
    const away = (): void => {
      if (document.visibilityState === 'hidden') void flush().catch(() => {}).finally(() => { void window.morse.pushDraft(accountUid, chatId).catch(() => {}) })
    }
    document.addEventListener('visibilitychange', away)
    return () => document.removeEventListener('visibilitychange', away)
  }, [accountUid, chatId, flush])
  // B530: another device's draft of this chat comes into the field while it is empty (Telegram Android
  // ChatActivity.applyDraftMaybe) or still holds the text last synced — that text is not this device's (contract §11 ⑧);
  // a deletion empties it only then too, so what was typed here since stays (§11 ②). A field being edited, sent or saved
  // keeps what it has.
  useDesktopEvent(event => {
    if (event.type !== 'cloud-draft-changed' || event.accountUid !== accountUid || event.chatId !== chatId) return
    if (editing || sending.current || dirty.current || !available.current) return
    const current = latest.current
    if (event.text ? current.trim() !== '' && current !== event.previous : event.previous === null || current !== event.previous || current === '') return
    latest.current = event.text; setText(event.text)
    // #315: the reply that comes with them is taken with them.
    if (event.offer) { void window.morse.takeCloudDraft(accountUid, chatId, event.text).catch(() => {}); return }
    dirty.current = true
    void flush().catch(() => {})
  })

  // #714: the edit's changed words are written down as they are typed, so another chat, the lock or a quit does not take them;
  // history-widget.tsx opens the edit with them again. An edit that ends, saved or cancelled, takes them with it.
  const editKeeper = useMemo(() => new FieldDraftKeeper(draft => window.morse.saveFieldDraft(accountUid, 'edit', chatId, draft)), [accountUid, chatId])
  useEffect(() => editKeeper.hold(), [editKeeper])
  const keepEdit = (message: ChatMessage, words: string): void => editKeeper.change(editTextChanged(message.text, words) ? { messageId: message.id, text: words } : null)
  const shownEdit = useRef<string | null>(null)
  useEffect(() => {
    if (!editing) { if (shownEdit.current) editKeeper.change(null); shownEdit.current = null; return }
    // #456: the same message, newer (history-widget.tsx editAgain): what is typed stays.
    if (shownEdit.current === editing.id) return
    shownEdit.current = editing.id
    const words = restoredEdits.get(editing.id) ?? editing.text
    setEditText(words); restoredEdits.delete(editing.id); keepEdit(editing, words)
    requestAnimationFrame(() => { const element = field.current; if (element) { element.focus(); element.setSelectionRange(element.value.length, element.value.length) } })
  }, [editing?.id, editing?.version])
  useEffect(() => { if (focusToken && loaded) field.current?.focus({ preventScroll: true }) }, [focusToken, loaded])
  const value = editing ? editText : text
  useTypingReport(accountUid, chatId, focused && loaded && !editing && keying && value.trim() !== '', value)
  const savedVoice = !editing && voiceDraft?.voice ? voiceDraft : null
  // B286: measured on a copy (field-height.ts), so the field never collapses to one line on the way.
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    const height = `${fieldHeight(element, 224)}px`
    if (element.style.height !== height) element.style.height = height
  }, [value, recording, savedVoice])

  // P2 gaps 11-27 #9 (tdesktop HistoryWidget::escape, history_widget.cpp:11028-11041): Esc asks before changed words go,
  // and the answer cancels the edit it was asked about only (tdesktop checks _editMsgId again). The bar's ✕ does not ask.
  const editingRef = useRef(editing)
  editingRef.current = editing
  async function confirmCancelEdit(id: string): Promise<void> {
    if (await confirmBox({ text: tr('편집을 취소할까요?'), confirm: tr('예'), cancel: tr('아니요') }) && editingRef.current?.id === id) onCancelEdit()
  }
  // P2 gaps-39 2-2 · 2-3 (history_widget.cpp:11024-11055 escape, from the field or the history :9254-9256 · history_inner_widget.cpp:4368-4369):
  // the edit, then the reply, then the forward waiting; else back (the chat closes, its draft kept). The reply goes first with words
  // typed too, as in 0.241.63 (review 12-25): tdesktop closes the chat there, and one who only wanted the reply off lost the room.
  useShortcut(20, command => {
    if (command !== 'back') return false
    const focus = document.activeElement
    if (focus !== field.current && focus !== document.body && !focus?.closest('.history-scroll')) return false
    if (editing) { if (editTextChanged(editing.text, editText)) void confirmCancelEdit(editing.id); else onCancelEdit(); return true }
    if (reply.selection) { void cancelReply(); return true }
    if (forward) { void cancelForward(); return true }
    return false
  })

  function change(next: string): void {
    if (editing) { setEditText(next); keepEdit(editing, next); return }
    setKeying(true); clearTimeout(keyingTimer.current); keyingTimer.current = setTimeout(() => setKeying(false), typingIdleMs)
    write(next)
  }
  // The new message's draft, also while a message is being edited.
  function write(next: string): void {
    latest.current = next; dirty.current = true; setText(next)
    onTyped?.()
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { void flush().catch(() => {}) }, 300)
  }
  // P2 gaps 11-27 #4 (tdesktop confirmSendingFiles, history_widget.cpp:7998-8033): the box a photo or a video opens takes
  // the field's words as its caption and empties the field; closed without sending, it puts them back.
  useEffect(() => registerComposerField(accountUid, chatId, {
    text: () => editing || sending.current || !available.current ? '' : latest.current,
    clear: () => change(''),
    restore: words => {
      if (latest.current.trim()) return
      // Over a message being edited they wait for its end (#442 D2).
      write(words)
      if (!editing) requestAnimationFrame(() => { const element = field.current; if (element) { element.focus(); element.setSelectionRange(words.length, words.length) } })
    }
  }))
  async function cancelReply(): Promise<void> {
    const selection = replyRef.current.selection
    if (!selection) return
    try { await trackWrite(window.morse.cancelReply(accountUid, chatId, selection.selectionId)) }
    catch (reason) { controller.toast(errorText(reason, tr('답장을 해제하지 못했습니다.')), 'error') }
  }
  // × in the forward bar takes it away at once (tdesktop cancelFieldAreaState, history_widget.cpp:10830-10831).
  async function cancelForward(): Promise<void> {
    try { await window.morse.clearForwardDraft(accountUid, chatId) }
    catch (reason) { controller.toast(errorText(reason, tr('처리하지 못했습니다. 다시 시도해 주세요.')), 'error') }
  }
  // The copies, queued after the text (ApiWrap::sendMessage → finishForwarding, apiwrap.cpp:3838-3856 · :3948-3951); the bar
  // empties once main has queued them. A send is a send: it goes to the end (R9).
  // A silent send sends them silently as well (the send's options go to finishForwarding).
  async function sendForward(silent = false): Promise<boolean> {
    if (forwardSending.current) return false
    forwardSending.current = true
    try { await trackWrite(window.morse.sendForwardDraft(accountUid, chatId, crypto.randomUUID(), undefined, silent)); return true }
    catch (reason) { controller.toast(errorText(reason, tr('메시지를 전달하지 못했습니다.')), 'error'); return false }
    finally { forwardSending.current = false }
  }
  // The bar: a left press opens tdesktop's options box (EditDraftOptions; history_widget.cpp:9186-9189), the other buttons
  // turn the option round at once (ForwardPanel::editToNextOption, :9191 · history_view_forward_panel.cpp:255-271).
  const openForwardOptions = (): void => {
    const current = forwardRef.current
    if (current) showForwardOptionsBox(accountUid, current)
  }
  const turnForwardOption = (): void => {
    const current = forwardRef.current
    if (!current) return
    void window.morse.setForwardDraftDrop(accountUid, chatId, dropNext(current.drop, current.captions > 0)).catch(reason => controller.toast(errorText(reason, tr('처리하지 못했습니다. 다시 시도해 주세요.')), 'error'))
  }
  // #1172: the note over the field, as its own message. One that could not be put in the queue stands there again.
  async function sendNote(chosen: HeldNote, binding: ReplyBinding | null, silent: boolean): Promise<boolean> {
    const id = crypto.randomUUID()
    holdNote(accountUid, chatId, null)
    onPressed?.({ id, chatId, text: chosen.words, ...noteOfWire(noteWire(chosen.note), accountUid), ...(binding ? { replyToId: binding.messageId } : {}), createdAt: Date.now() + (desktop.value?.serverClockOffset ?? 0) })
    try {
      await trackWrite(window.morse.sendText(accountUid, chatId, chosen.words, id, binding, silent, undefined, { title: chosen.note.title, body: chosen.note.body }))
      onPressSettled?.(id, true)
      return true
    } catch (reason) {
      onPressSettled?.(id, false)
      if (!heldNote(accountUid, chatId)) holdNote(accountUid, chatId, chosen)
      controller.toast(errorText(reason, tr('메시지를 보내지 못했습니다.')), 'error')
      return false
    }
  }
  async function send(options: { silent?: boolean } = {}): Promise<void> {
    if (editing) {
      const next = editText.trim()
      // P2 gaps-13 ★3 (history_widget.cpp:5596-5604): emptied, it asks to delete the message — the edit stays while the box is open.
      if (!next) { onRemoveEdited(editing); return }
      if (next === editing.text.trim()) { onCancelEdit(); return }
      try { outgoingText(next) } catch (reason) { controller.toast(errorText(reason, tr('보낼 수 없는 내용입니다.')), 'error'); return }
      // P2 gaps-28 ★3 (tdesktop history_widget.cpp:5626-5661): a change the main process refuses at once opens the edit again
      // with these words, unless another edit or message is under way; a later refusal from the queue stays a toast.
      const target = editing
      onCancelEdit()
      void editMessage(accountUid, target, next).then(saved => { if (saved || editingRef.current?.id === target.id) return; restoredEdits.set(target.id, next); if (!editingRef.current) onEditAgain(target) })
      return
    }
    const raw = latest.current
    // #1172: with words in the field as well, they go first as their own message and the note follows them.
    const note = heldNote(accountUid, chatId)
    if (!raw.trim() && note) {
      if (sending.current || !outgoing.canCompose || !available.current) return
      if (replyRef.current.selection && replyRef.current.status !== 'ready') { controller.toast(tr('답장할 메시지를 불러오는 중이에요. 잠시 후 보내거나 답장을 취소해 주세요.'), 'error'); return }
      if (!await sendNote(note, replyRef.current.selection, options.silent === true)) return
      if (forwardRef.current) void sendForward(options.silent === true)
      onSent()
      return
    }
    // F-forward: a forward waiting in the field is sent with the text, or alone (HistoryWidget isReadyToForward).
    const forwarding = forwardRef.current
    if (!raw.trim() && forwarding) {
      if (sending.current || !outgoing.canCompose) return
      if (await sendForward(options.silent === true)) onSent()
      return
    }
    try { outgoingText(raw) } catch { return }
    if (sending.current || !outgoing.canCompose || !available.current) return
    // Only a chosen reply waits for its original; a chat without one sends at once.
    const status = replyRef.current.status
    if (replyRef.current.selection && status !== 'ready') { controller.toast(tr('답장할 메시지를 불러오는 중이에요. 잠시 후 보내거나 답장을 취소해 주세요.'), 'error'); return }
    sending.current = true
    const binding = replyRef.current.selection, id = crypto.randomUUID()
    clearTimeout(timer.current)
    latest.current = ''; dirty.current = false; setText('')
    onPressed?.({ id, chatId, text: outgoingText(raw), ...(binding ? { replyToId: binding.messageId } : {}), createdAt: Date.now() + (desktop.value?.serverClockOffset ?? 0) })
    try {
      // The outbox clears the stored draft only when it still equals the sent text.
      await trackWrite(window.morse.saveDraft(accountUid, chatId, raw))
      await trackWrite(window.morse.sendText(accountUid, chatId, raw, id, binding, options.silent === true))
      onPressSettled?.(id, true)
      if (note && heldNote(accountUid, chatId) === note) await sendNote(note, null, options.silent === true)
      // The reply goes with the text only; the copies follow it, once the text is in the queue. Their preparation (a
      // picture to fetch) does not hold the field meanwhile.
      if (forwarding) void sendForward(options.silent === true)
      onSent()
    } catch (reason) {
      onPressSettled?.(id, false)
      // #1145: before what was typed since (channel-comments-panel.tsx), not in its place.
      const back = latest.current ? `${raw}\n${latest.current}` : raw
      latest.current = back; dirty.current = true; setText(back)
      controller.toast(errorText(reason, tr('메시지를 보내지 못했습니다.')), 'error')
    } finally { sending.current = false }
  }

  // Send menu «예약 전송» / «온라인시 보내기»: the text is queued on the server and the composer clears. With forward_media_share
  // on, the field's forward follows it into the queue (contract F-forward «다름 5», tdesktop finishForwarding after the
  // text); the field clears once all its copies are there.
  async function sendLater(kind: 'scheduled' | 'online', scheduledAt: number | null, silent = false): Promise<void> {
    const raw = latest.current, forwarding = Boolean(forwardRef.current) && forwardLater
    let hasText = true
    try { outgoingText(raw) } catch { hasText = false }
    // #1172: a scheduled note is its words alone (the first version shows notes in plain sends only).
    const note = !hasText && !forwarding ? heldNote(accountUid, chatId) : null
    if (!hasText && !forwarding && !note) return
    // Self-review F1: the forward is on its way (now or queued) — not a second time.
    if (forwarding && forwardSending.current) return
    const binding = replyRef.current.selection
    if (hasText && binding && replyRef.current.status !== 'ready') { controller.toast(tr('답장할 메시지를 불러오는 중이에요. 잠시 후 보내거나 답장을 취소해 주세요.'), 'error'); return }
    const clearText = (): void => {
      if (latest.current === raw) { clearTimeout(timer.current); latest.current = ''; dirty.current = false; setText(''); void trackWrite(window.morse.saveDraft(accountUid, chatId, '')).catch(() => {}) }
    }
    const done = (): void => controller.toast(kind === 'scheduled' ? tr('메시지가 예약됐어요') : tr('상대방이 접속하면 자동 전송돼요'))
    const messageId = crypto.randomUUID().toUpperCase()
    try {
      if (forwarding) {
        // Review 18:0x F4: one call — the copies are made first, then the text and the copies are written; a refusal
        // writes nothing, and the text and the field stay as they were.
        forwardSending.current = true
        try {
          const result = await trackWrite(window.morse.scheduleForwardDraft(accountUid, { chatId, kind, scheduledAt, silent, ...(hasText ? { text: { messageId, text: raw, reply: binding } } : {}) }))
          if (hasText) clearText()
          if (result === 'done') done(); else controller.toast(result.partial, 'error')
        } finally { forwardSending.current = false }
        return
      }
      await trackWrite(window.morse.sendDeferred(accountUid, { chatId, messageId, kind, text: note ? note.words : raw, scheduledAt, silent, reply: binding }))
      if (note) holdNote(accountUid, chatId, null); else clearText()
      done()
    } catch (reason) { controller.toast(errorText(reason, tr('메시지를 보내지 못했어요.')), 'error') }
  }
  // Right click on send (Telegram SendMenu; iOS send options): silent, when online, scheduled.
  const openSendMenu = (point: { x: number; y: number }): void => {
    if (editing || !loaded || !outgoing.canCompose || (!latest.current.trim() && !forwardRef.current && !heldNote(accountUid, chatId))) return
    // The server's queue takes the field's forward once forward_media_share is on (contract «다름 5»); before that, with
    // only a forward in the field, the menu offers the silent send alone.
    const text = latest.current.trim().length > 0 || heldNote(accountUid, chatId) !== null
    const later = Boolean(dialog) && (text || (Boolean(forwardRef.current) && forwardLater))
    // Review 13:2x P2: none in Saved Messages (tdesktop Type::Reminder) — then a menu with nothing in it does not open.
    if (!silentOk && !later) return
    // Review 13:2x 덧: in Saved Messages the scheduled row is a reminder (tdesktop lng_reminder_message); the queue is the same.
    const scheduleLabel = isSavedMessages(accountUid, chatId) ? tr('리마인더 설정') : tr('예약 전송')
    popupMenu.open(point, [
      silentOk && { label: tr('무음 전송'), icon: <BellOff size={18} />, onSelect: () => { void send({ silent: true }) } },
      // P2 gaps-39 3-1 (menu_send.cpp:747-768): silent, scheduled, then when online.
      later ? { label: scheduleLabel, icon: <Clock size={18} />, onSelect: () => showScheduleBox((at, silent) => { void sendLater('scheduled', at, silent) }, scheduleLabel) } : null,
      later && onlineOk ? { label: tr('온라인시 보내기'), icon: <Wifi size={18} />, onSelect: () => { void sendLater('online', null) } } : null
    ])
  }
  const secret = dialog?.kind === 'secret'
  // P2 gaps-22 ★13 (HistoryWidget::checkMessagesTTL, history_widget.cpp:9822-9837): auto-delete on shows its period by the field.
  const autoDeleteShort = dialog && !secret ? autoDeleteTinyText(dialog.autoDeleteSeconds) : null
  const silentOk = canSendSilently(accountUid, chatId)
  // Review 11-20 16:1x: a person this account blocked — «차단 해제» in the field's place (tdesktop history_widget.cpp
  // :4299-4300 · :7663 _unblock, «UNBLOCK» :3454-3458, unblockUser :459), by the profile's path. Every block or unblock
  // anywhere — this device or another — reaches main's listened list (self-review 11-20 18:4x), so the field and the button
  // follow at once.
  // Review 11-20 18:5x (#8): a 1:1 not made yet is the person's too — its first message is not sent.
  const pendingPeer = useDesktop(snapshot => snapshot?.pendingDirects.find(item => item.chatId === chatId)?.peerUid ?? null)
  const blockedPeer = blockedPeerOf(dialog, accountUid, useBlockedUids(accountUid), pendingPeer)
  // #173 preview lock: a 1:1 not made yet asks once whether it may start; only «refused» locks the field (Telegram locks it
  // before the send). Unknown or failed: as before, the send-time refusal stays.
  const [startRefused, setStartRefused] = useState(false)
  useEffect(() => {
    setStartRefused(false)
    if (!pendingPeer) return
    let alive = true
    void window.morse.directStart(accountUid, chatId).then(answer => { if (alive) setStartRefused(answer === 'refused') }, () => {})
    return () => { alive = false }
  }, [accountUid, chatId, pendingPeer])
  const [unblocking, setUnblocking] = useState(false)
  async function unblock(peer: string): Promise<void> {
    setUnblocking(true)
    try { await setBlocked(accountUid, { uid: peer, userId: '', displayName: dialog?.title ?? '' }, false); controller.toast(tr('차단을 해제했습니다.')) }
    catch (reason) { controller.toast(errorText(reason, tr('차단을 해제하지 못했습니다.')), 'error') }
    finally { setUnblocking(false) }
  }
  const blocked = secret ? tr('이 기기에서는 비밀 대화에 메시지를 보낼 수 없습니다.') : startRefused ? tr('이 사람은 연락처에 있는 사람에게서만 새 메시지를 받아요.') : outgoing.writingBlocked ? outgoing.message || tr('이 대화에는 지금 메시지를 보낼 수 없습니다.') : ''
  const canAttach = loaded && outgoing.canCompose && !editing && Boolean(dialog) && !secret && !blockedPeer && !startRefused
  // B548: pictures and files go into a new 1:1 not made yet as well (its first upload makes it); stickers, voice and the
  // scheduled sends still wait for the chat, as Android keeps them (DeferredMessage.kt:54).
  const canAttachFiles = loaded && outgoing.canCompose && !editing && Boolean(dialog || pending) && !secret && !blockedPeer && !startRefused
  const hasText = value.trim().length > 0
  // Review 12-05 14:34 ⓑ: Ctrl/⌘+R starts a locked voice recording here (keyRecordsVoice); otherwise the list reads the row
  // under the pointer (dialogs-widget.tsx).
  useShortcut(20, command => {
    if (command !== 'record-voice' || !keyRecordsVoice({ hasText, editing: Boolean(editing), forward: Boolean(forward), availability: record.availability, canAttach, loaded, recording: recording !== false, voiceDraft: voiceDraft !== null })) return false
    void flush().catch(() => {}); held.current = undefined; setRecording('voice')
    return true
  })
  // gaps-4 #11: tdesktop's stickers by emoji (field_autocomplete.cpp:2102-2117): the field holds one emoji and nothing else,
  // and stickers can go here — the installed sets' stickers of it, over the field; a press sends one and empties the field.
  const stickerPacks = useDesktop(snapshot => snapshot?.stickerPacks ?? null)
  // tdesktop «Suggest stickers by emoji» (settings_chat.cpp:1517-1523): off, the strip does not show.
  const suggestByEmoji = useDesktop(snapshot => snapshot?.preferences.suggestStickersByEmoji ?? true)
  const suggested = canAttach && !editing && suggestByEmoji ? stickerSuggestions(stickerPacks ?? [], singleEmoji(value) ?? '') : []
  // #90: emoji for the word being typed — «:word» or the whole field — over the field (emoji-suggest.tsx; tdesktop
  // SuggestionsController). The caret is followed so the query ends where it is.
  const [caret, setCaret] = useState(0)
  // Review 12-02 19:0x (D13): tdesktop «Suggest emoji» (settings_chat.cpp:1480-1490) — off, the strip does not ask.
  const suggestEmoji = useDesktop(snapshot => snapshot?.preferences.suggestEmoji ?? true)
  const emojiSuggest = useEmojiSuggest(value, caret, loaded && focused && suggestEmoji, (next, at) => {
    change(next); setCaret(at)
    requestAnimationFrame(() => { const target = field.current; if (target) { target.focus(); target.setSelectionRange(at, at) } })
  })
  const bar = composeBar({ editing: Boolean(editing), reply: Boolean(reply.selection), forward: Boolean(forward) })
  const shared = useHeldNote(accountUid, chatId)
  const deferredItems = useDesktop(snapshot => snapshot?.deferredMessages?.chatId === chatId ? snapshot.deferredMessages.items : null) ?? noDeferredItems
  // #1191 (contracts/1191-polls-on.md 3): a poll is made in a group, a channel's discussion room and the saved messages, while poll_making is on.
  const pollRoom = Boolean(dialog && pollRoomAllowed(dialog.kind, Boolean(dialog.discussion), isSavedMessages(accountUid, chatId)))
  const [pollMaking, setPollMaking] = useState(false)
  useEffect(() => {
    setPollMaking(false)
    if (!pollRoom) return
    let alive = true
    void window.morse.pollMakingOn(accountUid).then(on => { if (alive) setPollMaking(on === true) }, () => {})
    return () => { alive = false }
  }, [accountUid, chatId, pollRoom])
  const openAttach = (point: { x: number; y: number }): void => popupMenu.open(point, [
    { label: tr('사진 또는 동영상'), icon: <ImageIcon size={18} />, onSelect: () => { void pickFiles(accountUid, chatId, 'media', () => replyRef.current.selection) } },
    { label: tr('파일'), icon: <FileIcon size={18} />, onSelect: () => { void pickFiles(accountUid, chatId, 'file', () => replyRef.current.selection) } },
    // B548: a new 1:1 not made yet offers what its first upload can carry — the event and translation wait for the chat.
    !pending && { label: tr('일정 만들기'), icon: <CalendarPlus size={18} />, onSelect: () => showEventBox(accountUid, chatId) },
    !pending && canAttach && pollRoom && pollMaking && { label: tr('투표'), icon: <ChartNoAxesColumn size={18} />, onSelect: () => showRoomPollBox(accountUid, chatId, dialog?.broadcast === true, () => replyRef.current.selection) },
    !pending && !chatId.startsWith('memo_') && 'separator',
    // #119: the language this room is translated into (app/translate-target.ts); notes are not translated.
    !pending && !chatId.startsWith('memo_') && canTranslate && { label: tr('번역 언어: {0}', [translateTargetName(translateTo, language())]), icon: <Languages size={18} />, onSelect: () => showTranslateTargetBox(accountUid, chatId) },
    !pending && !chatId.startsWith('memo_') && { label: autoTranslateChats ? tr('전체번역 끄기') : tr('전체번역'), icon: <Languages size={18} />, onSelect: () => {
      if (!canTranslate) { controller.toast(translationUnavailableNote()); return }
      void turnAutoTranslation(!autoTranslateChats)
    } }
  ])
  const slowDraft = useSlow(!loaded), slowReply = useSlow(reply.status === 'loading')
  const replyText = reply.status === 'loading' ? slowReply ? tr('원본을 불러오는 중…') : '\u00a0' : reply.status === 'unavailable' ? tr('원본 메시지를 볼 수 없습니다. 답장을 해제해 주세요.') : reply.status === 'error' ? tr('원본을 확인하지 못했습니다.')
    // The bar shows the original's own preview, which already names its kind (ReplyContext.originalPreview).
    : reply.preview?.state === 'ready' ? reply.preview.text : ''

  const roundVideo: RoundVideoTarget = {
    surface: 'chat', place,
    begin: id => window.morse.beginRoundVideo(accountUid, { id, chatId }),
    activate: id => window.morse.activateVoiceCapture(accountUid, { id, chatId }),
    rest: id => window.morse.restRoundVideo(accountUid, { id, chatId }),
    send: async (id, bytes, facts) => {
      const current = replyRef.current
      if (current.status !== 'none' && current.status !== 'ready') throw new Error(tr('답장할 메시지를 불러오는 중이에요. 잠시 후 보내거나 답장을 취소해 주세요.'))
      await trackWrite(window.morse.sendRoundVideo(accountUid, { id, chatId, duration: facts.duration, thumb: facts.thumb, reply: current.selection }, bytes))
      onSent()
    }
  }
  const endRecording = (): void => { held.current = undefined; setRecording(false) }

  return <div className="compose" ref={root}>
    <EmojiSuggestStrip suggest={emojiSuggest} />
    {suggested.length > 0 && <div className="sticker-suggest" role="listbox" aria-label={tr('추천 스티커')}>{suggested.map(entry =>
      <button key={`${entry.pack.id}/${entry.item.id}`} type="button" role="option" aria-selected={false} className="sticker-suggest-item" title={entry.pack.title}
        onClick={() => { change(''); void sendPackSticker(entry.pack.id, entry.item.id) }}><StickerPackItemView pack={entry.pack} item={entry.item} /></button>)}</div>}
    {bar === 'edit' && editing ? <div className="compose-bar"><Pencil size={20} className="compose-bar-icon" />
      {/* P2 gaps-6 ★3 (history_widget.cpp:9174-9181): the edit bar shows the message being edited. */}
      <div className="compose-bar-text clickable" role="button" tabIndex={0} title={tr('메시지로 이동')} onClick={event => { if (composeBarJumps('edit', event)) onJumpTo?.(editing.id) }}
        onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onJumpTo?.(editing.id) } }}><strong>{tr('메시지 편집', [], 'one')}</strong><span className="ellipsis">{editing.text}</span></div><button className="icon-button small" aria-label={tr('편집 취소')} onClick={onCancelEdit}><X size={18} /></button></div>
      : bar === 'reply' && reply.selection ? <div className={`compose-bar${reply.status === 'unavailable' || reply.status === 'error' ? ' warning' : ''}`}>
        <Reply size={20} className="compose-bar-icon" />
        {/* P2 gaps-6 ★3 (history_widget.cpp:9183-9186): the reply bar shows the original with Ctrl/⌘ or another button. */}
        <div className="compose-bar-text" onClick={event => { if (reply.selection && composeBarJumps('reply', event)) onJumpTo?.(reply.selection.messageId) }}
          onAuxClick={event => { if (reply.selection && event.button === 1) onJumpTo?.(reply.selection.messageId) }}
          onContextMenu={event => { if (reply.selection) { event.preventDefault(); onJumpTo?.(reply.selection.messageId) } }}><strong>{reply.preview?.state === 'ready' ? tr('{0}에게 답장', [reply.preview.senderName]) : tr('답장')}</strong><span className="ellipsis">{replyText}</span></div>
        {reply.selection && <button className="icon-button small" aria-label={tr('답장 해제')} onClick={() => { void cancelReply() }}><X size={18} /></button>}
      </div>
      // F-forward: whose messages and what they are (ForwardPanel); a click opens the options, × takes it away.
      : bar === 'forward' && forward && <div className="compose-bar forward">
        <Forward size={20} className="compose-bar-icon" />
        <div className="compose-bar-text clickable" role="button" tabIndex={0} aria-label={tr('전달 옵션')} onClick={() => openForwardOptions()}
          onContextMenu={event => { event.preventDefault(); turnForwardOption() }} onAuxClick={event => { if (event.button === 1) turnForwardOption() }}
          onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openForwardOptions() } }}>
          <strong className="ellipsis">{forward.from}</strong><span className="ellipsis">{forward.text}</span>
        </div>
        <button className="icon-button small" aria-label={tr('전달 취소')} onClick={() => { void cancelForward() }}><X size={18} /></button>
      </div>}
    {shared && !editing && <div className="compose-bar note">
      <NotebookPen size={20} className="compose-bar-icon" />
      <div className="compose-bar-text"><strong className="ellipsis">{shared.note.title || tr('노트')}</strong>
        <span className="ellipsis">{shared.note.lines.length ? tr('체크 목록 {0}개 · 상대도 체크할 수 있어요', [shared.note.lines.length]) : shared.words.slice(shared.note.title.length).trim().slice(0, 200)}</span></div>
      <button className="icon-button small" aria-label={tr('노트 빼기')} onClick={() => holdNote(accountUid, chatId, null)}><X size={18} /></button>
    </div>}
    {!blocked && !blockedPeer && !outgoing.canCompose && outgoing.message && loaded && <p className="compose-hint" role="status">{outgoing.message}</p>}
    {/* The hunt of 12-27: a recording under way keeps its bar — and its stop — whatever takes the field's place meanwhile (the person blocked on
        another device, writing closed here). Behind «차단 해제» it was thrown away unasked, and the field's return began another by itself. */}
    {recording === 'voice' ? <VoiceRecordBar accountUid={accountUid} chatId={chatId} reply={() => replyRef.current} held={held.current} onSaved={setVoiceDraft} onClose={endRecording} />
      : recording === 'video' ? <RoundVideoRecorder target={roundVideo} resume={resting?.kind === 'video' ? resting : undefined} held={held.current} onClose={endRecording} />
      : blockedPeer ? <button type="button" className="compose-unblock" disabled={unblocking} onClick={() => { void unblock(blockedPeer) }}>{tr('차단 해제')}</button>
      : blocked ? <div className="compose-blocked" role="status">{blocked}</div>
        : savedVoice ? <VoiceDraftBar key={savedVoice.revision} accountUid={accountUid} chatId={chatId} record={savedVoice} reply={() => replyRef.current} onChange={setVoiceDraft} />
          : <div className="compose-row">
            <button className="icon-button" aria-label={tr('첨부')} disabled={!canAttachFiles} onClick={event => openAttach(pointFor(event, event.currentTarget))}><Plus size={24} /></button>
            <textarea ref={field} className="compose-field" rows={1} value={value} maxLength={30000} data-composer aria-label={tr('메시지 작성')} spellCheck={spellCheck}
              placeholder={slowDraft ? tr('초안을 불러오는 중…') : editing ? tr('메시지 편집', [], 'one') : tr('메시지 입력')} disabled={!loaded}
              onChange={event => { change(event.target.value); setCaret(event.target.selectionEnd) }} onSelect={event => setCaret(event.currentTarget.selectionEnd)} onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); void flush().catch(() => {}) }}
              onKeyDown={event => {
                if (emojiSuggest.key(event.nativeEvent)) { event.preventDefault(); return }
                if (sendsOnEnter(event.nativeEvent, platform, enterToSend)) { event.preventDefault(); if (!event.repeat) void send() }
                else if (replyStepKey(event.nativeEvent, platform, value) && !editing && onReplyStep?.(event.key === 'ArrowUp' ? -1 : 1)) event.preventDefault()
                else if (event.key === 'ArrowUp' && !editing && !value && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) { event.preventDefault(); if (reply.selection) onScrollHistory?.(-1); else onEditLast() }
              }}
              // A picture on the clipboard is sent like a dropped one; text and a message being edited paste as usual.
              onPaste={event => {
                const files = Array.from(event.clipboardData?.files ?? []).filter(file => file.type.startsWith('image/') || file.type.startsWith('video/'))
                // P2 gaps-6 #5 (tdesktop CheckLargeTextPaste): text the field would cut goes as «message.txt» instead.
                const large = !files.length && canAttachFiles && !editing ? largePasteText(event.currentTarget.value, event.currentTarget.selectionStart, event.currentTarget.selectionEnd, event.clipboardData?.getData('text/plain') ?? '', draftTextLimit) : null
                if (large !== null) { event.preventDefault(); void pasteTextFile(accountUid, chatId, large, () => replyRef.current.selection); return }
                // P2 gaps-59 P1 (history_widget.cpp:7986-7991 · :7837-7849): a picture alone, where nothing attaches, says so.
                if (files.length && (!canAttachFiles || editing) && !event.clipboardData?.getData('text/plain')) { event.preventDefault(); controller.toast(tr('지금은 이 대화에 첨부할 수 없습니다')); return }
                if (!files.length || !canAttachFiles || editing) return
                event.preventDefault()
                // P2 gaps-63 P2 (history_widget.cpp:645-648): the text beside the picture goes into the field at the caret — the box takes it as the caption, and gives it back if closed unsent.
                const pastedText = textBesideFiles(event.clipboardData?.getData('text/plain') ?? '', Array.from(event.clipboardData?.files ?? []).map(file => file.name))
                if (pastedText) insertEmoji(pastedText)
                void pasteFiles(accountUid, chatId, files.slice(0, maxPhotoSelection), () => replyRef.current.selection)
              }} />
            {/* N-36: the room's queued messages, only while nothing is typed (TI ChatInterfaceInputContexts.swift:210). */}
            {!hasText && !editing && (dialog || pending) && !secret && <DeferredButton items={deferredItems} open={() => showDeferredList(chatDeferredItems(chatId), chatDeferredActions(accountUid, chatId))} />}
            {autoDeleteShort && dialog && <button type="button" className="icon-button compose-ttl" aria-label={tr('자동 삭제')} title={tr('자동 삭제')} onClick={() => autoDeleteTimer(accountUid, dialog)}>{autoDeleteShort}</button>}
            <button type="button" className={`icon-button compose-entities${entities ? ' active' : ''}`} data-entity-toggle aria-label={tr('이모지와 스티커')} aria-expanded={entities}
              disabled={!loaded} onClick={() => setEntities(value => !value)}><Smile size={22} /></button>
            {(entities || entitiesSeen) && <EntityPanel accountUid={accountUid} open={entities} place={{ kind: 'chat', chatId }} onEmoji={insertEmoji} onSticker={(item, silent) => { if (!editing && canAttach) void sendSticker(item.id, silent) }}
              onPackSticker={(setId, itemId, silent) => { if (!editing && canAttach) void sendPackSticker(setId, itemId, silent) }} focusField={() => field.current?.focus()} onClose={() => setEntities(false)} silent={silentOk} />}
            {hasText || editing || forward || shared || !showsRecordButton(record.availability)
              ? <button className="compose-send" aria-label={editing ? tr('편집 저장') : tr('보내기')} disabled={!loaded || (!editing && (!outgoing.canCompose || (!hasText && !forward && !shared)))} onClick={() => { void send() }}
                onContextMenu={event => { event.preventDefault(); openSendMenu(pointFor(event, event.currentTarget)) }}>{editing ? <Check size={22} /> : <Send size={20} />}</button>
              : <RecordButton choice={record} disabled={!canAttach} area={() => root.current}
                onHold={next => { onTyped?.(); void flush().catch(() => {}); held.current = next; setRecording(record.mode) }} />}
          </div>}
  </div>
}
