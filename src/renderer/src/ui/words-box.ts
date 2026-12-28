import { useEffect, type ReactNode } from 'react'
import type { FieldDraftKind } from '../../../shared/field-drafts'
import { FieldDraftKeeper } from '../app/field-draft'
import { controller } from '../app/ui'
import { DiscardQuestion } from '../media/discard-changes'
import { tr } from '../../../shared/i18n'
import { confirmBox } from './layers'

// #1145: a box with a field of the person's own words does not let them go by itself. With words in it a click beside the box does nothing (tdesktop
// create_poll_box.cpp:2750-2752 @be80088b6, setCloseByOutsideClick(!count)), and Esc and ✕ ask first; «취소» is the answer already. A box on its way
// (busy) stays: its «취소» is grey, and what is refused comes back to it.
export interface BoxWords { state: 'same' | 'changed' | 'busy'; leave(): void; drop?: () => void }
export const discardWritten = (): Promise<boolean> => confirmBox({ text: tr('쓰던 내용을 버릴까요?'), confirm: tr('버리기'), danger: true })
export function showWordsBox(render: (close: () => void, words: BoxWords) => ReactNode, ask?: () => Promise<boolean>): void {
  const question = new DiscardQuestion(ask)
  const words: BoxWords = { state: 'same', leave: () => { if (words.state !== 'busy') void question.leave(words.state === 'changed', () => { words.drop?.(); controller.closeLayer(id) }) } }
  const id = controller.showLayer(close => render(close, words), { keepOnOutsideClick: () => words.state !== 'same', onBack: () => words.leave() })
}

// A message or a post being edited in a box: its changed words are on this device as they are typed, as a chat's edit is (#714), so the lock, a quit or
// another account does not take them. The edit opened again starts from them; one that ends — saved, cancelled or thrown away — takes them with it.
export interface KeptWords { text: string | null; keeper: FieldDraftKeeper; messageId: string }
export async function keptWords(accountUid: string, field: FieldDraftKind, room: string, messageId: string): Promise<KeptWords> {
  const keeper = new FieldDraftKeeper(draft => window.morse.saveFieldDraft(accountUid, field, room, draft))
  const draft = await window.morse.fieldDraft(accountUid, field, room).catch(() => null)
  if (draft?.messageId !== messageId) return { text: null, keeper, messageId }
  keeper.loaded(draft)
  return { text: draft.text, keeper, messageId }
}
// What the box holds now, told to its layer as it is drawn. end: the edit is over.
export function useBoxWords(words: BoxWords | undefined, value: string, initial: string, busy: boolean, kept?: KeptWords): { typed(next: string): void; end(): void } {
  if (words) words.state = busy ? 'busy' : value === initial ? 'same' : 'changed'
  useEffect(() => kept?.keeper.hold(), [])
  const end = (): void => kept?.keeper.change(null)
  if (words) words.drop = end
  return { typed: next => kept?.keeper.change(next === initial ? null : { messageId: kept.messageId, text: next }), end }
}
