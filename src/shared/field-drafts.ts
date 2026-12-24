import { draftText, identifier, object } from './validation'

// #713 · #714: words typed in a field that are not a chat's own draft (local_drafts, which has a cloud copy and shows in the
// chat list) — the changed words of a message being edited, one per chat as tdesktop's local edit draft (history_widget.cpp:2384),
// and those of a channel's 1:1 inquiry room. Kept on this device only.
export type FieldDraftKind = 'edit' | 'inquiry'
// `messageId`: the message being edited; '' in an inquiry room.
export interface FieldDraft { messageId: string; text: string }
export function fieldDraftKind(raw: unknown): FieldDraftKind {
  if (raw !== 'edit' && raw !== 'inquiry') throw new Error('Invalid field draft')
  return raw
}
export function fieldDraft(raw: unknown): FieldDraft | null {
  if (raw === null) return null
  const value = object(raw)
  return { messageId: value.messageId === '' ? '' : identifier(value.messageId), text: draftText(value.text) }
}
