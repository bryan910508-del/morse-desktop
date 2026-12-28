import { createHash } from 'node:crypto'
import { object } from '../../shared/validation'
import { FloodWaited, MessageMutationFailure, NotEmitted } from './contracts'
import type { ReadCredentials } from './firestore-rpc'
import { callableWaitMs, callMorseFunction, MorseCallableFailure, noSuchFunction, transientAnswers } from './morse-callable'
import type { StoredMessageAction } from '../storage/message-action-protocol'
import { tr } from '../../shared/i18n'
import { recordRetry } from '../platform/connection-diagnostics'

// #414 (contracts/414-edit-command.md): an edit as one command, as its send is — Telegram's messages.editMessage. The server reads and writes; the request
// names the words it started from, so it never goes over another device's. While message_edit_command is off, or the server has none of it, an edit is
// written as before. #906 (contracts/blocked-peer-answer-draft.md §10): asked this way, the server also keeps an edit from someone who blocked this account.
export const wordsDigest = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

// Of a chat, or of a channel's inquiry room.
type EditAction = Pick<StoredMessageAction, 'id' | 'messageId' | 'text'> & ({ chatId: string; inquiryId?: undefined } | { inquiryId: string; chatId?: undefined })
type EditSender = { readonly edits?: boolean; edit?(payload: Record<string, unknown>, signal: AbortSignal): Promise<unknown> }
// Answers another way in, or another time, may change; every other name is the server's last word, and the edit is not written the old way either.
const againReasons = new Set(['UNAUTHORIZED', 'PERSIST_FAILED'])

// True: the server has it. False: there is no such command for this account now, and nothing was done.
export async function editMessageText(auth: ReadCredentials, uid: string, action: EditAction, base: string, signal: AbortSignal): Promise<boolean> {
  const payload = { ...(action.inquiryId ? { inquiryId: action.inquiryId } : { chatId: action.chatId }), messageId: action.messageId, text: action.text!, baseDigest: wordsDigest(base), clientRevision: action.id, expectedUid: uid }
  const sender = (auth as { sender?: EditSender }).sender
  if (sender?.edits && sender.edit) {
    let answer: unknown
    try { answer = await sender.edit(payload, AbortSignal.any([signal, auth.signal])) }
    catch (error) {
      if (signal.aborted || auth.signal.aborted) throw new NotEmitted(tr('계정 연결을 확인하지 못했습니다.'))
      recordRetry('edit', 'socket', error)
    }
    if (answer !== undefined) {
      const value = object(answer)
      if (value.ok === true || !againReasons.has(reasonOf(value))) return editResult(value, action)
      recordRetry('edit', 'socket', { delivery: 'answered', code: `socket/${reasonOf(value).slice(0, 32)}` })
    }
  }
  let result: Record<string, unknown>
  try { result = await callMorseFunction(auth, 'editMorseMessage', payload, signal, { limit: 512 * 1024 }) }
  catch (error) {
    if (!(error instanceof MorseCallableFailure) || error.delivery === 'not-sent') throw new NotEmitted(tr('계정 연결을 확인하지 못했습니다.'))
    if (noSuchFunction(error)) return false
    const wait = callableWaitMs(error); if (wait) throw new FloodWaited(tr('됐는지 확인하지 못했어요. 다시 확인해 주세요.'), wait)
    if (error.delivery === 'answered' && !transientAnswers.has(error.status)) throw refused()
    throw new MessageMutationFailure(tr('됐는지 확인하지 못했어요. 다시 확인해 주세요.'))
  }
  return editResult(result, action)
}
const reasonOf = (value: Record<string, unknown>): string => String(value.reason ?? value.error ?? '')
const refused = (): MessageMutationFailure => new MessageMutationFailure(tr('메시지가 변경되었거나 작업 권한이 없습니다. 최신 메시지에서 다시 선택해 주세요.'), true)
// The answer is for this edit of this message, or says why not.
function editResult(value: Record<string, unknown>, action: EditAction): boolean {
  if (value.ok === true) {
    if (value.roomId !== (action.inquiryId ?? action.chatId) || value.messageId !== action.messageId || value.clientRevision !== action.id) throw new MessageMutationFailure(tr('저장됐는지 확인하지 못했어요. 다시 열어 확인해 주세요.'))
    return true
  }
  const reason = reasonOf(value)
  if (reason === 'EDIT_OFF') return false
  // The words are not those it started from: read once more, and it goes on only if they still are what the person saw (#456).
  if (reason === 'EDIT_CONFLICT') throw new MessageMutationFailure(tr('메시지가 변경되었거나 작업 권한이 없습니다. 최신 메시지에서 다시 선택해 주세요.'), true, true)
  if (reason === 'FLOOD_WAIT') throw new FloodWaited(tr('됐는지 확인하지 못했어요. 다시 확인해 주세요.'), typeof value.retryAfterMs === 'number' && value.retryAfterMs > 0 ? Math.min(60000, value.retryAfterMs) : 1000)
  if (!reason || againReasons.has(reason)) throw new MessageMutationFailure(tr('됐는지 확인하지 못했어요. 다시 확인해 주세요.'))
  recordRetry('edit', 'refused', { delivery: 'answered', code: `edit/${reason.slice(0, 40)}` })
  throw refused()
}
