// P2 gaps 11-27 #4: what the field holds goes into the box a photo or a video opens, as its caption — tdesktop
// HistoryWidget::confirmSendingFiles (history_widget.cpp:7998-8008) takes `_field->getTextWithTags()` into SendFilesBox
// and empties the field, and the box's cancel sets the same text again (:8022-8033). The field of each open chat
// registers itself here; every way into the box (the two picks, a paste, a drop) goes through showSendFilesBox, which
// takes the words. A file box has no caption (send-files-box.tsx), so the words stay; so do words longer than a caption
// takes, and a field being edited, sending or still loading (its text() is then '').
import type { AttachmentDraft } from '../../../shared/uploads'
import { trackWrite } from '../app/drafts'

export const captionLimit = 3000
export interface ComposerField { text(): string; clear(): void; restore(text: string): void }
export interface TakenText { text: string; giveBack(back?: string): Promise<void> }

const fields = new Map<string, ComposerField>()
const key = (accountUid: string, chatId: string): string => `${accountUid}\n${chatId}`

export function registerComposerField(accountUid: string, chatId: string, field: ComposerField): () => void {
  const at = key(accountUid, chatId)
  fields.set(at, field)
  return () => { if (fields.get(at) === field) fields.delete(at) }
}

// The field left the screen while the box was open: the words become the chat's draft again, unless another has come —
// for their own account, active or not (1-07 release review ④: an account change closes the box after the old window went).
async function saveWhenEmpty(accountUid: string, chatId: string, text: string): Promise<void> {
  await window.morse.giveBackComposerWords(accountUid, chatId, text)
}

export function takeComposerText(accountUid: string, chatId: string, kind: AttachmentDraft['kind'],
  saveDraft: (accountUid: string, chatId: string, text: string) => Promise<void> = saveWhenEmpty): TakenText | null {
  if (kind === 'file') return null
  const text = fields.get(key(accountUid, chatId))?.text() ?? ''
  if (text.length > captionLimit) return null
  return takeFieldText(accountUid, chatId, saveDraft)
}
// P2 gaps-6 #5: tdesktop's sendTextAsFile empties the field — its words are in the file — and the box's cancel sets them
// back (history_widget.cpp:1617). No caption: the words are taken only to come back.
export function takeFieldText(accountUid: string, chatId: string,
  saveDraft: (accountUid: string, chatId: string, text: string) => Promise<void> = saveWhenEmpty): TakenText | null {
  const at = key(accountUid, chatId), field = fields.get(at)
  const text = field?.text() ?? ''
  if (!field || !text.trim()) return null
  field.clear()
  return {
    text,
    // Closed without sending: the words taken (tdesktop's cancel), or those a box opened again after a failed send held.
    giveBack: (back = text) => giveBackFieldText(accountUid, chatId, back, saveDraft)
  }
}
// Words going back to a chat's field: into it while it is on screen, else as the chat's draft.
export function giveBackFieldText(accountUid: string, chatId: string, back: string,
  saveDraft: (accountUid: string, chatId: string, text: string) => Promise<void> = saveWhenEmpty): Promise<void> {
  if (!back.trim()) return Promise.resolve()
  const now = fields.get(key(accountUid, chatId))
  if (now) { now.restore(back); return Promise.resolve() }
  return trackWrite(saveDraft(accountUid, chatId, back))
}
