import { draftText, identifier, object } from './validation'

// #713 · #714: words typed in a field that are not a chat's own draft (local_drafts, which has a cloud copy and shows in the
// chat list) — the changed words of a message being edited, one per chat as tdesktop's local edit draft (history_widget.cpp:2384),
// and those of a channel's 1:1 inquiry room. Kept on this device only. #1145: so are the changed words of a channel post and of an
// inquiry's message, edited in a box: one per channel or room.
const fieldDraftKinds = ['edit', 'inquiry', 'post-edit', 'inquiry-edit'] as const
export type FieldDraftKind = typeof fieldDraftKinds[number]
// `messageId`: the message or post being edited; in an inquiry room the message its words answer, or ''.
export interface FieldDraft { messageId: string; text: string }
export function fieldDraftKind(raw: unknown): FieldDraftKind {
  const kind = fieldDraftKinds.find(value => value === raw)
  if (!kind) throw new Error('Invalid field draft')
  return kind
}
export function fieldDraft(raw: unknown): FieldDraft | null {
  if (raw === null) return null
  const value = object(raw)
  return { messageId: value.messageId === '' ? '' : identifier(value.messageId), text: draftText(value.text) }
}
