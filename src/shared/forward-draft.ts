import { positionAt, type ChatMessage, type MessageKind } from './model'
import { chatTarget, forwardSource, maxForwardTargets, type ForwardDrop, type ForwardSource } from './forward'
import { tr } from './i18n'
import { maxForwardMessages } from './forward-batch'
import { forwardedText } from './event-date'

// F-forward (contracts/F-forward-draft.md «검토 정함 2»): a forward into one chat waits in that chat's field until the
// person sends it — tdesktop's forward draft (MainWidget::setForwardDraft, mainwidget.cpp:600-625; Data::ForwardDraft,
// data_types.h:401-409). Several chats, Saved Messages from elsewhere and the inquiry rooms are sent at once, as before.

export { forwardDrop, type ForwardDrop } from './forward'
// history_view_draft_options.cpp:1020-1024: showing the names shows the captions too; :1043-1047: hiding the captions
// hides the names, showing them again keeps the names hidden.
export const dropAfterNames = (drop: ForwardDrop | null): ForwardDrop | null => drop ? null : 'names'
export const dropAfterCaptions = (drop: ForwardDrop | null): ForwardDrop => drop === 'namesAndCaptions' ? 'names' : 'namesAndCaptions'

// What one message of the draft shows in the field's bar: its original sender (HistoryItem::originalSender) and its
// preview.
// dropped: a message whose copy goes with no header whatever the option — one's own note out of Saved Messages
// (tdesktop computeDropForwardedInfo, history_item.cpp:4022-4027; the server's morse-forward-info.js:84-85).
export interface ForwardDraftItem { sender: string; kind: MessageKind; text: string; caption: string; circular?: true; dropped?: true }
export interface ForwardDraftView {
  chatId: string; sourceChatId: string; revision: number
  count: number; senders: number; captions: number; drop: ForwardDrop | null
  from: string; text: string
}
const kindLabel = ({ kind, circular }: ForwardDraftItem): string => circular && kind === 'video' ? tr('영상 메시지') : kind === 'image' ? tr('사진') : kind === 'video' ? tr('동영상') : kind === 'voice' ? tr('음성 메시지')
  : kind === 'sticker' ? tr('스티커') : kind === 'file' ? tr('파일') : tr('메시지')
// ForwardPanel::updateTexts (history_view_forward_panel.cpp:124-198): the senders — one, two, or the first and how many
// more — or «names removed»; then one message's preview (its caption only while captions are kept), or how many.
export function forwardDraftView(chatId: string, sourceChatId: string, revision: number, items: readonly ForwardDraftItem[], drop: ForwardDrop | null): ForwardDraftView {
  const names = [...new Set(items.map(item => item.sender))]
  const captions = items.filter(item => item.kind !== 'text' && item.caption.trim() !== '').length
  // history_view_forward_panel.cpp:164: names hidden, or only messages whose header goes anyway (HasOnlyDroppedForwardedInfo).
  const from = drop || (items.length > 0 && items.every(item => item.dropped)) ? tr('보낸 이 이름 숨김') : names.length > 2 ? tr('{1} 외 {0}명', [names.length - 1, names[0]]) : names.length === 2 ? tr('{0}, {1}', [names[0], names[1]]) : names[0] ?? ''
  const one = items.length === 1 ? items[0]! : null
  const text = !one ? tr('전달할 메시지 {0}개', [items.length])
    : one.kind === 'text' ? one.text : drop !== 'namesAndCaptions' && one.caption.trim() ? one.caption : kindLabel(one)
  return { chatId, sourceChatId, revision, count: items.length, senders: names.length, captions, drop, from, text: text.replace(/\s+/g, ' ').trim() }
}

// The share box's choice (window_peer_menu.cpp:3532-3563): one chat chosen → that chat's field; Saved Messages chosen
// from another chat → sent at once (ForwardToSelf, :3536-3541); several → sent at once (DefaultForwardCallback, :3591).
// An inquiry room is sent to at once (review 00:0x decision 1), and so is a forward out of one: its message is read only
// while that room is open (session.ts inquiryForwardSource), so it cannot wait in another chat's field.
export function forwardOpensDraft(choice: { chats: readonly string[]; rooms: number; savedId: string; sourceChatId: string; fromInquiry: boolean }): boolean {
  if (choice.fromInquiry || choice.rooms || choice.chats.length !== 1) return false
  return choice.chats[0] !== choice.savedId || choice.sourceChatId === choice.savedId
}

// #53 ⑤: as many as one forward takes (forward-batch.ts maxForwardMessages).
export const maxForwardDraftMessages = maxForwardMessages
export function forwardDraftSources(raw: unknown): ForwardSource[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > maxForwardDraftMessages) throw new Error(tr('메시지는 {0}개, 전달 대상은 {1}개까지 선택해 주세요.', [maxForwardDraftMessages, maxForwardTargets]))
  const sources = raw.map(forwardSource)
  if (new Set(sources.map(source => source.messageId)).size !== sources.length || sources.some(source => source.chatId !== sources[0]!.chatId) ||
      !chatTarget(sources[0]!.chatId)) throw new Error(tr('같은 대화의 서로 다른 메시지를 선택해 주세요.'))
  return sources
}

// The one bar above the field: the edit's, else the reply's, else the forward's — and Escape takes them away in that
// order (tdesktop cancelFieldAreaState, history_widget.cpp:10822-10836).
export function composeBar(state: { editing: boolean; reply: boolean; forward: boolean }): 'edit' | 'reply' | 'forward' | null {
  return state.editing ? 'edit' : state.reply ? 'reply' : state.forward ? 'forward' : null
}
// P2 gaps 11-27 #9: tdesktop EditTextChanged (message_field.cpp:404-424) — whether an edit would change the message, by the
// comparison sending makes (PrepareForSending; compose.tsx saves the text trimmed and skips an unchanged one).
export function editTextChanged(original: string, updated: string): boolean {
  return original.trim() !== updated.trim()
}

// F-forward «검토 정함 4» (Desktop = tdesktop EditDraftOptions). The bar's other buttons turn the option round
// (ForwardPanel::editToNextOption, history_view_forward_panel.cpp:255-271): shown → names hidden → names and captions hidden
// (only when a message has a caption) → shown.
export const dropNext = (drop: ForwardDrop | null, captions: boolean): ForwardDrop | null =>
  drop === null ? 'names' : drop === 'names' && captions ? 'namesAndCaptions' : null
// The preview of one message of the draft, my copy as it would go now (PreviewWrap::showForwardSelector,
// history_view_draft_options.cpp:261-315: an outgoing message from me, dated now): its media and words, the header naming
// where it came from — a forwarded original's own origin — and nothing of a reply, reactions or reading. It keeps the
// original's id and version: its pictures are the original's, asked for through the preview key (forward-drafts.ts).
export function forwardPreviewBase(source: ChatMessage, me: string, from: string, at: number, channelId = ''): ChatMessage {
  const { reply: _reply, replyToId: _replyTo, storySource: _story, categoryId: _category, event: _event, ...kept } = source, { event } = forwardedText(source)
  return { ...kept, senderId: me, senderName: undefined, position: positionAt(at, source.id), state: 'sent', serverConfirmed: true, edited: false, readEligible: false,
    // #963: the copy is not a corrected message, so a corrected original's date, which is the one from before, is left behind.
    ...(event ? { event } : {}),
    // Review 21:1x: one's own note out of Saved Messages goes without a header — the server writes none for it
    // (morse-forward-info.js:84-85, tdesktop computeDropForwardedInfo history_item.cpp:4022-4027); a note that was itself a
    // forward keeps the one it copies.
    reactions: [], forward: source.forward ?? (source.chatId === `memo_${me}` ? undefined :
      // #445b: written as the channel (a discussion room's owner) — the channel's header with no post, as the server writes it.
      channelId ? { fromName: from, fromChannelId: channelId, date: null, hidden: false } : { fromUid: source.senderId, fromName: from, date: null, hidden: false }) }
}
// Release review ≈12-31 R1: the preview's rows are new items there (PreviewWrap, :285-302 addNewLocalMessage), so they read
// no translation of the source chat — they are keyed in a room of their own, which no chat id can be (identifier has no ':').
export const forwardPreviewRoom = (sourceChatId: string): string => `forward-preview:${sourceChatId}`
// The option shows in the preview at once (ignoreForwardFrom · ignoreForwardCaptions, :285-302).
export function forwardPreviewShown(base: ChatMessage, drop: ForwardDrop | null): ChatMessage {
  if (!drop) return base
  return { ...base, forward: undefined, ...(drop === 'namesAndCaptions' ? { caption: '' } : {}) }
}
