import type { ChatMessage } from '../../../shared/model'
import type { FieldDraft } from '../../../shared/field-drafts'
import { editTextChanged } from '../../../shared/forward-draft'

// #714: the edit left in a chat, on its way back into the field (tdesktop HistoryWidget::applyDraft, history_widget.cpp:3044, puts it there as
// the chat opens, before anything can be typed). Its words are on this device; its message is taken from the screen, and asked of the server only
// when it is not there.
export interface LeftEdit { messageId: string; text: string; message: ChatMessage | null }
export async function askLeftEdit(kept: () => Promise<FieldDraft | null>, server: () => Promise<LeftEdit | null>, left: { current: LeftEdit | null }, look: () => void): Promise<void> {
  const draft = await kept()
  if (!draft) return
  left.current = { ...draft, message: null }; look()
  if (!left.current) return
  const found = await server()
  if (left.current) { left.current = found; look() }
}
// What becomes of it now. `leave`: another edit was begun, or a new message is being made here (review 12-24): the field is not taken from under the
// person's hands, and the edit stays kept for the next time the chat opens. `drop`: there is nothing to edit any more, or nothing changed.
export function leftEditStep(left: LeftEdit, now: { editing: boolean; typed: boolean; onScreen: ChatMessage | undefined; canChange(message: ChatMessage): boolean; ownText(message: ChatMessage): boolean }): { step: 'wait' | 'leave' | 'drop' } | { step: 'open'; message: ChatMessage } {
  if (now.editing || now.typed) return { step: 'leave' }
  const message = now.onScreen ?? left.message
  if (!message || !now.canChange(message)) return { step: 'wait' }
  return now.ownText(message) && editTextChanged(message.text, left.text) ? { step: 'open', message } : { step: 'drop' }
}
