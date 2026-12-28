import { identifier } from '../../shared/validation'
import type { ReadCredentials } from './firestore-rpc'
import { callMorseFunction, MorseCallableFailure } from './morse-callable'
import { tr } from '../../shared/i18n'

export class ManualUnreadFailure extends Error {
  constructor(readonly uncertain: boolean, message?: string) { super(message ?? (uncertain
    ? tr('읽음 표시가 바뀌었는지 확인하지 못했어요. 대화 목록에서 확인해 주세요.')
    : tr('읽음 표시를 바꾸지 못했어요. 연결을 확인하고 다시 시도해 주세요.'))) }
}
// readToEnd false (B104, server round 2/2): only the mark goes — the read position stays and the count is taken again
// behind it — as Telegram's changeDialogUnreadMark(false) touches the mark alone. Left out, clearing the mark also reads
// the chat to its newest message (the list's «읽음으로 표시»).
export async function setManualUnread(auth: ReadCredentials, chatId: string, markedUnread: boolean, signal: AbortSignal, validate: () => void, readToEnd = true): Promise<void> {
  identifier(chatId)
  let result: Record<string, unknown>
  // The existing command has no operation ID, version or target cursor.
  // Only an outcome the request may have caused is uncertain: one that never left, or that the server refused, is not.
  const data = markedUnread || readToEnd ? { chatId, markedUnread } : { chatId, markedUnread, readToEnd: false }
  try { result = await callMorseFunction(auth, 'setMorseChatUnread', data, signal, { validate, limit: 64 * 1024 }) }
  catch (error) { throw new ManualUnreadFailure(error instanceof MorseCallableFailure && error.uncertain) }
  if (result.ok !== true) throw new ManualUnreadFailure(true)
}
