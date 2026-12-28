import { useState } from 'react'
import { Bell, BellOff, Clock, Wifi } from 'lucide-react'
import { defaultScheduleAheadMs, maxScheduleAheadMs, minScheduleAheadMs, type DeferredItem, type DeferredWhen } from '../../../shared/deferred-send'
import { canSendSilently, isSavedMessages } from '../../../shared/silent-send'
import { serverDoes } from '../../../shared/server-parts'
import { onlineSendOffered } from '../../../shared/forward-sheet'
import { desktop, useDesktop, dialogById } from '../app/store'
import { controller } from '../app/ui'
import { duration as formatDuration, errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { Box, confirmBox } from '../ui/layers'
import { pointFor, popupMenu, type MenuEntry } from '../ui/popup-menu'
import { locale, tr } from '../../../shared/i18n'
import { shownWords } from '../../../shared/event-date'
import { copyText } from '../app/clipboard'

const pad = (value: number): string => String(value).padStart(2, '0')

// Contract attach-schedule (tdesktop SendFilesBox takes the chat's sendMenuDetails, send_files_box.cpp:772-783 ·
// :1060-1064; the voice's send button the same menu): an attachment's send menu has the field's rows — «무음 전송», and in a
// chat that exists and is not secret «예약 전송» (Saved Messages: «리마인더 설정») and, outside Saved Messages,
// «온라인시 보내기» — run with the silence and the queue's kind and time (absent: now). Review 11:3x Q3: a new 1:1 not made
// yet too (never secret) — its upload makes the room before the queue is written.
// 2-18 release review R1: «온라인시 보내기» where the field offers it (compose.tsx onlineOk — onlineSendRefusal, tdesktop
// CanScheduleUntilOnline, history_view_schedule_box.cpp:299-307): a 1:1 with one other person, not official, not withdrawn,
// last seen shown. A new 1:1 not made yet keeps it (its one peer; main checks it again, session.ts queuedSend).
// #142 (review 12-01 11:4x): offered as Telegram-iOS offers it — an exact last seen, not online now (onlineSendOffered).
function onlineAllowed(accountUid: string, chatId: string): boolean {
  const snapshot = desktop.value, dialog = snapshot?.dialogs.find(each => each.id === chatId)
  if (!dialog) return Boolean(snapshot?.pendingDirects.some(item => item.chatId === chatId))
  const peer = dialog.kind === 'direct' && dialog.participantUids.length === 2 ? dialog.participantUids.find(uid => uid !== accountUid) ?? null : null
  return onlineSendOffered({ chatId, kind: dialog.kind, official: Boolean(dialog.official), peerDeleted: Boolean(dialog.peerDeleted), peerUid: peer,
    peer: peer ? snapshot?.presence[peer] ?? null : null }, `memo_${accountUid}`)
}
export function attachmentSendRows(accountUid: string, chatId: string, schedulable: boolean, run: (silent: boolean, later?: DeferredWhen) => void): MenuEntry[] {
  const dialog = desktop.value?.dialogs.find(each => each.id === chatId), saved = isSavedMessages(accountUid, chatId)
  const later = serverDoes.queuedAttachments && schedulable && (dialog ? dialog.kind !== 'secret' : Boolean(desktop.value?.pendingDirects.some(item => item.chatId === chatId)))
  const label = saved ? tr('리마인더 설정') : tr('예약 전송')
  return [
    canSendSilently(accountUid, chatId) && { label: tr('무음 전송'), icon: <BellOff size={18} />, onSelect: () => run(true) },
    // P2 gaps-39 3-1 (menu_send.cpp:747-768): silent, scheduled, then when online.
    later && { label, icon: <Clock size={18} />, onSelect: () => showScheduleBox((at, silent) => run(silent, { kind: 'scheduled', scheduledAt: at }), label) },
    later && !saved && onlineAllowed(accountUid, chatId) && { label: tr('온라인시 보내기'), icon: <Wifi size={18} />, onSelect: () => run(false, { kind: 'online', scheduledAt: null }) }
  ]
}
// The word the field says once a queued send is in (sendLater).
export function queuedToast(later: DeferredWhen): void {
  controller.toast(later.kind === 'scheduled' ? tr('메시지가 예약됐어요') : tr('상대방이 접속하면 자동 전송돼요'))
}
// Review 11:3x Q6: told once when a scheduled attachment went up past its time and goes at once (session queuedLate).
desktop.on(event => { if (event.type === 'queued-late' && event.accountUid === desktop.value?.activeAccountUid) controller.toast(tr('예약 시각이 지나 바로 보내요')) })
function localInput(ms: number): string {
  const date = new Date(ms)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// SchedulePickerView (iOS "예약 전송"): a date and time from now to a year ahead. Review 17:2x ②: silent as tdesktop's
// ScheduleBox sends it (history_view_schedule_box.cpp @42f8a36d4) — the bell in the title row (NotifyToggleButton
// :210-237 · :427-432, saying what the recipient gets), «무음 전송» on 완료's menu (Type::SilentOnly :394-418), or Ctrl
// held on 완료 (:326-328; ⌘ here too). The reminder's box (Saved Messages) is the same box.
function ScheduleBox({ close, onPick, title }: { close(): void; onPick(at: number, silent: boolean): void; title: string }) {
  const [value, setValue] = useState(() => { const next = new Date(Date.now() + defaultScheduleAheadMs); next.setSeconds(0, 0); return localInput(next.getTime()) })
  const [error, setError] = useState('')
  const [silent, setSilent] = useState(false)
  const confirm = (chosen: boolean): void => {
    const at = new Date(value).getTime()
    if (!Number.isFinite(at) || at < Date.now() + minScheduleAheadMs || at > Date.now() + maxScheduleAheadMs) { setError(tr('지금 이후 1년 안의 시간을 골라 주세요.')); return }
    close(); onPick(at, chosen)
  }
  const bell = <button type="button" className={`icon-button small schedule-silent${silent ? ' active' : ''}`} aria-pressed={silent} aria-label={tr('무음 전송')}
    title={tr('무음 전송')} onClick={() => setSilent(value => !value)}>{silent ? <BellOff size={18} /> : <Bell size={18} />}</button>
  return <Box title={title} width={360} onClose={close} actions={bell} buttons={<>
    <button className="button flat" onClick={close}>{tr('취소')}</button>
    <button className="button flat" onClick={event => confirm(silent || event.ctrlKey || event.metaKey)}
      onContextMenu={event => { event.preventDefault(); popupMenu.open(pointFor(event, event.currentTarget), [{ label: tr('무음 전송'), icon: <BellOff size={18} />, onSelect: () => confirm(true) }]) }}>{tr('완료')}</button>
  </>}>
    <p className="box-note">{tr('원하는 시간에 자동으로 전송돼요')}</p>
    <p className="box-note" aria-live="polite">{silent ? tr('받는 사람에게 소리 없이 알림이 가요') : tr('받는 사람에게 알림이 가요')}</p>
    <input className="text-input schedule-input" type="datetime-local" aria-label={tr('보낼 날짜와 시간')} value={value} min={localInput(Date.now() + minScheduleAheadMs)} max={localInput(Date.now() + maxScheduleAheadMs)}
      onChange={event => { setValue(event.target.value); setError('') }} data-autofocus />
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}
// title: «리마인더 설정» in Saved Messages (review 13:2x 덧, tdesktop lng_remind_title), else «예약 전송».
export function showScheduleBox(onPick: (at: number, silent: boolean) => void, title = tr('예약 전송')): void {
  controller.showLayer(close => <ScheduleBox close={close} onPick={onPick} title={title} />)
}

// N-36 (contracts/N-36-scheduled-messages-list.md): the queued messages of a room, in a box titled as Telegram's
// scheduled messages section (TI «Scheduled Messages», ChatController.swift:10717). Under a head for each day («{날짜} 예약»)
// or «상대가 접속하면 전송», a row is the text's first line and its state; pressing it offers what the state allows (§1-3).
// Finished ones (sent, cancelled) are not listed: a sent message is in the chat.
// copyAllowed (P2 gaps-11 #17): whether a queued message's words may be copied — not in a protected room; none said, no copy.
export interface DeferredActions { drop(item: DeferredItem): Promise<void>; retry?(item: DeferredItem): Promise<void>; copyAllowed?(): boolean }
const dayFormat = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' })
const timeFormat = new Intl.DateTimeFormat(locale(), { timeStyle: 'short' })
export function deferredStateText(item: DeferredItem): string {
  return item.status === 'failed' ? tr('보내지 못했어요') : item.status === 'late' ? tr('예약 시각이 지나 바로 보내요') : item.status === 'checking' ? tr('확인 중') : tr('대기 중')
}
// N-36 §1-4 덧 11-24 (review 11-24 18:2x, the words the review decided; as Android shows them): why the server refused a
// «send when online». notDirect names the menu row by its own words. No reason, or one this app does not know: nothing
// more — the row says «보내지 못했어요» as before.
export function deferredRefusalText(item: DeferredItem): string {
  if (item.status !== 'failed' || !item.refusal) return ''
  return item.refusal === 'recipientHidden' ? tr('상대의 접속 시간을 볼 수 없어 보내지 못했어요')
    : item.refusal === 'recipientGone' ? tr('삭제된 계정이라 보내지 못했어요')
      : tr('이 대화에서는 «{0}»를 쓸 수 없어요', [tr('온라인시 보내기')])
}
export function deferredHead(item: DeferredItem): string {
  return item.kind === 'online' ? tr('상대가 접속하면 전송') : item.scheduledAt ? tr('{0} 예약', [dayFormat.format(item.scheduledAt)]) : tr('예약 전송')
}
const firstLine = (text: string): string => text.split('\n').find(line => line.trim())?.trim() ?? ''
// Review 04:4x: a voice queued on iOS is named by its word and length, as tdesktop names a voice (data_media_types.cpp:1284
// lng_in_dlg_audio) with its length (overview_layout.cpp:1037) — «음성 메시지 1:12», the length as the voice bubble writes it.
// A queued photo, video, file or sticker (iOS, or a forward's copy — contract F-forward «다름 5») is named by its kind, as
// tdesktop's list names media (a file by its name); its text may be its object's address and is not shown.
const mediaWords = { image: '사진', video: '동영상', file: '파일', sticker: '스티커' } as const
export function deferredTitle(item: DeferredItem): string {
  if (item.voice) return `${tr('음성 메시지')} ${formatDuration(item.voice.seconds)}`
  // 2 단계: an album is named by its photos, as the field names it (tdesktop lng_in_dlg_album).
  if (item.media) return item.media.name || (item.media.count && item.media.count > 1 ? tr('사진 {0}장', [item.media.count]) : tr(mediaWords[item.media.kind]))
  return firstLine(item.text) || tr('메시지')
}

// #963: an event waiting to go says its date as its bubble will.
const deferredWords = (item: DeferredItem): string => shownWords({ kind: 'text', text: item.text, event: item.event })
function DeferredRow({ item, actions }: { item: DeferredItem; actions: DeferredActions }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const refusal = deferredRefusalText(item)
  const cancel = async (): Promise<void> => {
    if (!await confirmBox({ title: tr('예약된 메시지'), text: (refusal ? `${refusal}\n` : '') + tr('아직 대기 중인 메시지만 취소할 수 있어요. 이미 보냈다면 취소로 지워지지 않아요.'), confirm: tr('취소'), cancel: tr('닫기'), danger: true })) return
    setBusy(true)
    try { await actions.drop(item); controller.toast(tr('예약이 취소됐어요')) }
    catch (reason) { controller.toast(errorText(reason, tr('예약을 취소하지 못했어요')), 'error'); setBusy(false) }
  }
  const retry = async (): Promise<void> => {
    if (!actions.retry) return
    setBusy(true)
    try { await actions.retry(item) }
    catch (reason) { controller.toast(errorText(reason, tr('메시지를 보내지 못했어요.')), 'error') }
    finally { setBusy(false) }
  }
  const when = item.kind === 'scheduled' && item.scheduledAt ? `${timeFormat.format(item.scheduledAt)} · ` : ''
  return <div className={`deferred-row${open ? ' open' : ''}`}>
    <button type="button" className="deferred-row-main" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {item.forwarded && <span className="deferred-forwarded">{tr('전달된 메시지')}</span>}
      <strong className="ellipsis">{deferredTitle(item)}</strong>
      {/* P2 gaps-37 ④ (history_view_bottom_info.cpp:301-312 · :745-749): a silent one's mark. */}
      <small className={item.status === 'failed' ? 'error' : undefined}>{item.silent && <BellOff size={13} className="deferred-silent" aria-label={tr('무음 전송')} />}{when}{deferredStateText(item)}</small>
      {refusal && <small className="deferred-refusal">{refusal}</small>}
    </button>
    {/* P2 gaps-11 #17 (the scheduled section's bubble and «Copy», history_view_context_menu.cpp:1883): opened, the whole text. */}
    {open && item.text && !item.media && !item.voice && <p className="deferred-row-text selectable">{deferredWords(item)}</p>}
    {open && <div className="deferred-row-actions">
      {item.retry && actions.retry && <button type="button" className="button flat" disabled={busy} onClick={() => { void retry() }}>{tr('다시 시도', [], 'deferred')}</button>}
      {item.text && !item.media && !item.voice && actions.copyAllowed?.() && <button type="button" className="button flat" disabled={busy} onClick={() => controller.toast(copyText(deferredWords(item)) ? tr('텍스트를 복사했습니다.') : tr('복사하지 못했습니다.'))}>{tr('텍스트 복사')}</button>}
      <button type="button" className="button flat danger" disabled={busy} onClick={() => { void cancel() }}>{tr('취소')}</button>
    </div>}
  </div>
}
function DeferredListBox({ useItems, actions, close }: { useItems(): DeferredItem[]; actions: DeferredActions; close(): void }) {
  const items = useItems()
  const groups: { head: string; items: DeferredItem[] }[] = []
  for (const item of items) {
    const head = deferredHead(item), last = groups.at(-1)
    if (last?.head === head) last.items.push(item); else groups.push({ head, items: [item] })
  }
  return <Box title={tr('예약된 메시지')} width={420} className="plain-headings" onClose={close} buttons={<button className="button flat" onClick={close}>{tr('닫기')}</button>}>
    {items.length ? <div className="deferred-list">{groups.map(group => <section key={group.head} className="deferred-group">
      <div className="section-label">{group.head}</div>
      {group.items.map(item => <DeferredRow key={`${item.kind}:${item.id}`} item={item} actions={actions} />)}
    </section>)}</div>
      : <div className="empty-state">{tr('예약된 메시지가 없어요')}</div>}
  </Box>
}
export function showDeferredList(useItems: () => DeferredItem[], actions: DeferredActions): void {
  controller.showLayer(close => <DeferredListBox useItems={useItems} actions={actions} close={close} />)
}

// TI's scheduled messages button in the input panel: shown only while the room has something queued, nothing is typed
// and nothing is being forwarded (ChatInterfaceInputContexts.swift:210 `isTextEmpty && hasScheduledMessages && !hasForward`;
// pressed, ChatTextInputPanelNode.swift:6020-6021). A dot marks a message that could not be sent.
export function DeferredButton({ items, open }: { items: readonly DeferredItem[]; open(): void }) {
  if (!items.length) return null
  const failed = items.some(item => item.status === 'failed')
  return <button type="button" className="icon-button compose-deferred" aria-label={failed ? tr('예약된 메시지 · 보내지 못한 메시지가 있어요') : tr('예약된 메시지')}
    title={tr('예약된 메시지')} onClick={open}>
    <Clock size={22} aria-hidden="true" />
    {failed && <span className="compose-deferred-dot" aria-hidden="true" />}
  </button>
}
export const chatDeferredItems = (chatId: string) => (): DeferredItem[] =>
  useDesktop(snapshot => snapshot?.deferredMessages?.chatId === chatId ? snapshot.deferredMessages.items : null) ?? noItems
const noItems: DeferredItem[] = []
export function chatDeferredActions(accountUid: string, chatId: string): DeferredActions {
  return {
    drop: async item => { await trackWrite(window.morse.cancelDeferred(accountUid, chatId, item.kind, item.id)) },
    retry: async item => { await trackWrite(window.morse.retryDeferred(accountUid, chatId, item.kind, item.id)) },
    copyAllowed: () => dialogById(desktop.value, chatId)?.contentProtected !== true
  }
}
