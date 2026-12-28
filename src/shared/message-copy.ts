import { locale, tr } from './i18n'
import { messageKindLabel } from './message-kinds'
import { shownWords } from './event-date'
import type { ChatMessage } from './model'
import { postCardText } from './post-card'

// B53 (Telegram R-65, HistoryInner::getSelectedText): chosen messages copy as one text in chat order, each as
// «[short date time] name: words» on its own line; a single message copies as its words alone. A message without words
// gives its kind's name and caption the way Telegram's clipboardText does («[ 사진 ]», the caption on the next line).
// What «텍스트 복사» leaves out — an end-to-end encrypted or a system message, or a call's line (#420) — is left out here as well.
type Copyable = Pick<ChatMessage, 'kind' | 'text' | 'caption' | 'encrypted' | 'system' | 'position' | 'circular'> & Partial<Pick<ChatMessage, 'attachments' | 'poll' | 'event' | 'edited' | 'postCard'>>
// P2 gaps-32 ★A1 (SelectedCopyAlbumLabel, history_item_text.cpp:220-242): an album says how many it holds. P2 gaps-88 C2 (toPreview,
// data_media_types.cpp:1285-1290): one file is named by its own name.
function itemLabel(message: Copyable): string {
  const parts = message.attachments ?? [], kind = messageKindLabel(message.kind, message.circular)
  if (parts.length < 2) return (message.kind === 'file' && parts[0]?.name?.trim()) || kind
  const count = (of: string): number => parts.filter(part => part.kind === of).length
  if (count('file') === parts.length) return tr('파일 {0}개', [parts.length])
  if (count('image') === parts.length) return tr('사진 {0}장', [parts.length])
  return count('image') && count('image') + count('video') === parts.length ? tr('사진·동영상 {0}개', [parts.length]) : kind
}
// P2 gaps-88 C3 (MediaFile::clipboardText, data_media_types.cpp:1377-1399): a voice message's words are its transcript as shown, then its caption.
const itemWords = (message: Copyable, transcript: string): string => [message.kind === 'voice' ? transcript.trim() : '', message.caption?.trim() ?? ''].filter(Boolean).join('\n')
export function messageCopyText(message: Copyable, transcript = ''): string {
  if (message.encrypted || message.system || message.kind === 'call') return ''
  // #993: a post shared as a card is named; its words are not shown, so none are copied.
  if (message.postCard) return `[ ${postCardText()} ]`
  if (message.kind === 'text') return shownWords(message)
  // P2 gaps-88 C4 (MediaPoll::clipboardText, data_media_types.cpp:2451-2466): the question, and a line for each option.
  if (message.kind === 'poll' && message.poll) return [`[ ${messageKindLabel('poll')} : ${message.poll.question.trim()} ]`, ...message.poll.options.map(option => `- ${option}`)].join('\n')
  const label = itemLabel(message), words = itemWords(message, transcript)
  return label ? (words ? `[ ${label} ]\n${words}` : `[ ${label} ]`) : words
}
// Decide-67 X5 (history_inner_widget.cpp:4153-4159 → HistoryItemText → HistoryItemMainText, history_item_text.cpp:83-97): one message
// alone copies as its item text — a photo, video, file or voice its caption only (MediaPhoto / MediaFile clipboardText,
// data_media_types.cpp:995-997 · :1377-1399), nothing without one; an album keeps its label (gaps-32 ★A1).
const captionOnly: ReadonlySet<string> = new Set(['image', 'video', 'file', 'voice'])
function aloneCopyText(message: Copyable, transcript: string): string {
  if (!message.encrypted && !message.system && captionOnly.has(message.kind) && (message.attachments?.length ?? 0) < 2) return itemWords(message, transcript)
  return messageCopyText(message)
}
// transcriptOf: a voice message's transcript as shown under it, else ''.
export function selectedMessagesText<T extends Copyable>(messages: T[], nameOf: (message: T) => string, transcriptOf: (message: T) => string = () => ''): string {
  const order = (a: Copyable, b: Copyable) => a.position.seconds - b.position.seconds || a.position.nanoseconds - b.position.nanoseconds || (a.position.id < b.position.id ? -1 : a.position.id > b.position.id ? 1 : 0)
  const parts = [...messages].sort(order).flatMap(message => { const text = messageCopyText(message, transcriptOf(message)); return text ? [{ message, text }] : [] })
  if (parts.length <= 1) return parts[0] ? aloneCopyText(parts[0].message, transcriptOf(parts[0].message)) : ''
  const when = new Intl.DateTimeFormat(locale(), { dateStyle: 'short', timeStyle: 'short' })
  return parts.map(({ message, text }) => `[${when.format(new Date(message.position.seconds * 1000))}] ${nameOf(message)}: ${text}`).join('\n')
}
