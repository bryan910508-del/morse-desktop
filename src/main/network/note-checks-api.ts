import { object } from '../../shared/validation'
import { MessageMutationFailure, NotEmitted } from './contracts'
import type { ReadCredentials } from './firestore-rpc'
import { callMorseFunction, MorseCallableFailure } from './morse-callable'
import { tr } from '../../shared/i18n'

// #1172 (contracts/1172-note-to-chat.md §3): lines of a note in a chat, set to done or not done. It names the state wanted, so the same call sent twice does
// nothing the second time, and one whose answer was lost goes again as it is. Only the server's own refusal ends it.
export async function setNoteChecks(auth: ReadCredentials, uid: string, chatId: string, messageId: string, checks: Readonly<Record<string, boolean>>, signal: AbortSignal): Promise<void> {
  let answer: Record<string, unknown>
  try { answer = object(await callMorseFunction(auth, 'setMorseNoteChecks', { chatId, messageId, checks, expectedUid: uid }, signal, { limit: 256 * 1024 })) }
  catch (error) {
    if (!(error instanceof MorseCallableFailure) || error.delivery === 'not-sent') throw new NotEmitted(tr('계정 연결을 확인하지 못했습니다.'))
    if (error.delivery === 'answered') throw new MessageMutationFailure(tr('체크하지 못했어요. 대화 권한과 최신 메시지를 확인해 주세요.'), true)
    throw new MessageMutationFailure(tr('체크가 저장됐는지 확인하지 못했어요.'))
  }
  if (answer.ok !== true || answer.chatId !== chatId || answer.messageId !== messageId) throw new MessageMutationFailure(tr('체크가 저장됐는지 확인하지 못했어요.'))
}
