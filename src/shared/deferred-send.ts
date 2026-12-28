import { replyBinding, type ReplyBinding } from './reply-draft'
import { draftText, identifier, object, outgoingText } from './validation'
import { tr } from './i18n'

// MorseDeferredOutgoingRequest: "예약 전송" (scheduledMessages) and "온라인시 보내기"
// (pendingOnlineMessages). The server sends the queued text at the time or when the peer is online.
export type DeferredKind = 'scheduled' | 'online'
export interface DeferredSendRequest { chatId: string; messageId: string; kind: DeferredKind; text: string; scheduledAt: number | null; silent: boolean; reply: ReplyBinding | null }
// N-36 §1-3: what a queued message shows. «checking» — on its way to the server, or its result is not known (then it may be
// sent again under the same id); «waiting» — in the server's queue; «failed» — the server could not send it.
// late (review 11:3x Q6): an attachment whose time passed while it went up, written as it was — the server sends it at once.
export type DeferredStatus = 'checking' | 'waiting' | 'failed' | 'late'
// voice: a voice queued on iOS (≈12-31 R4-b: type "voice", its length in whole seconds). media: a photo, video, file or
// sticker queued (iOS, or a forward's copy — contract F-forward «다름 5»), named by its kind; its text is not shown (a
// photo's is its object's address). forwarded: a forward's copy.
// count: an album's photos (2 단계, «사진 N장»).
export type DeferredMedia = { kind: 'image' | 'video' | 'file' | 'sticker'; name?: string; count?: number }
// N-36 §1-4 덧 11-24 (review 11-24 18:0x · 18:2x): why the server refused a «send when online» — its receipt's refusalReason
// (MorseIOS talky-scheduled-online-messages.js onlineSendRefusal): the peer's last seen hidden from the sender, the peer
// withdrew, or not a private chat's peer.
export type OnlineRefusal = 'recipientHidden' | 'recipientGone' | 'notDirect'
export const onlineRefusals: readonly OnlineRefusal[] = ['recipientHidden', 'recipientGone', 'notDirect']
// silent (P2 gaps-37 ④, history_view_bottom_info.cpp:301-312): the message goes without a sound — marked in the list.
export interface DeferredItem { id: string; kind: DeferredKind; text: string; event?: import('./event-date').EventFields; scheduledAt: number | null; status: DeferredStatus; retry: boolean; silent?: true; voice?: { seconds: number }; media?: DeferredMedia; forwarded?: true; refusal?: OnlineRefusal }
export interface DeferredMessagesSnapshot { chatId: string; items: DeferredItem[] }
// late (review 11:3x Q6) is a note on a row the server's queue holds as waiting — never over its own state: a refusal the
// server records (failed) shows as failed (night queue 11-26 Desktop 1, iOS lateMessageIds).
export function withLate(items: DeferredItem[], late: ReadonlySet<string>): DeferredItem[] {
  return late.size ? items.map(item => item.status === 'waiting' && late.has(item.id) ? { ...item, status: 'late' as const } : item) : items
}

// Telegram limits scheduled messages to a year ahead.
export const maxScheduleAheadMs = 365 * 24 * 60 * 60 * 1000
// Review 09:5x ② (D1): tdesktop's schedule box opens at DefaultScheduleTime() = now + 600 s (history_view_schedule_box.cpp:295-296)
// and takes nothing below now + kMinimalSchedule, 10 s (ui/boxes/choose_date_time.cpp:34 · :147-149 · :278).
export const defaultScheduleAheadMs = 600 * 1000
export const minScheduleAheadMs = 10 * 1000
// The account's own check of a scheduled time (D2): after now, within the year.
export function scheduleWindow(at: number | null): void {
  if (at === null || at <= Date.now() || at > Date.now() + maxScheduleAheadMs) throw new Error(tr('예약 시간은 지금 이후 1년 안으로 골라 주세요.'))
}

// How a queued send goes: its queue, its time (a scheduled one only) and whether it is silent.
// Contract attach-schedule: when an attachment goes into the server's queue (the queue's kind and time).
export interface DeferredWhen { kind: DeferredKind; scheduledAt: number | null }
// Absent: sent now. Present: the same check a queued text takes (deferredWhen), without its silence (the send carries it).
export function attachmentLater(raw: unknown): DeferredWhen | undefined {
  if (raw === undefined || raw === null) return undefined
  const value = object(raw), { kind, scheduledAt } = deferredWhen({ ...value, silent: false })
  if (Object.keys(value).some(key => key !== 'kind' && key !== 'scheduledAt')) throw new Error(tr('보내는 방식을 다시 선택해 주세요.'))
  return { kind, scheduledAt }
}
export function deferredWhen(value: Record<string, unknown>): { kind: DeferredKind; scheduledAt: number | null; silent: boolean } {
  if (value.kind !== 'scheduled' && value.kind !== 'online') throw new Error(tr('보내는 방식을 다시 선택해 주세요.'))
  if (typeof value.silent !== 'boolean') throw new Error(tr('보내는 방식을 다시 선택해 주세요.'))
  let scheduledAt: number | null = null
  if (value.kind === 'scheduled') {
    if (typeof value.scheduledAt !== 'number' || !Number.isSafeInteger(value.scheduledAt)) throw new Error(tr('예약 시간을 다시 선택해 주세요.'))
    scheduledAt = value.scheduledAt
  }
  return { kind: value.kind, scheduledAt, silent: value.silent }
}
export function deferredSendRequest(raw: unknown): DeferredSendRequest {
  const value = object(raw)
  return { chatId: identifier(value.chatId), messageId: identifier(value.messageId), ...deferredWhen(value), text: draftText(value.text), reply: replyBinding(value.reply) }
}
// Contract F-forward «다름 5»: the field's forward queued with the text — at the same time (each copy a millisecond later),
// to the same person, as silently as the text.
// text: the composer's text, written in the same call after every copy is made (review 18:0x F4: all or nothing).
export interface ForwardScheduleText { messageId: string; text: string; reply: ReplyBinding | null }
export interface ForwardScheduleRequest { chatId: string; kind: DeferredKind; scheduledAt: number | null; silent: boolean; text?: ForwardScheduleText }
// 'done': the text (if any) and every copy are queued, the field is cleared. partial: the text is queued, a copy's write
// failed — the composer clears the text and keeps the forward (scheduling it again writes only what is missing).
export type ForwardScheduleResult = 'done' | { partial: string }
export function forwardScheduleRequest(raw: unknown): ForwardScheduleRequest {
  const value = object(raw)
  let text: ForwardScheduleText | undefined
  if (value.text !== undefined) {
    const given = object(value.text)
    outgoingText(given.text)
    text = { messageId: identifier(given.messageId), text: draftText(given.text), reply: replyBinding(given.reply) }
  }
  return { chatId: identifier(value.chatId), ...deferredWhen(value), ...(text ? { text } : {}) }
}
export function deferredKind(raw: unknown): DeferredKind {
  if (raw !== 'scheduled' && raw !== 'online') throw new Error(tr('예약된 메시지를 다시 확인해 주세요.'))
  return raw
}
