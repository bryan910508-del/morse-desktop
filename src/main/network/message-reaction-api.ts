import { ownChannels } from './own-channels'
import { createHash } from 'node:crypto'
import { object } from '../../shared/validation'
import { MessageMutationFailure, NotEmitted } from './contracts'
import type { ReadCredentials } from './firestore-rpc'
import { callMorseFunction, MorseCallableFailure } from './morse-callable'
import type { StoredMessageAction } from '../storage/message-action-protocol'
import { tr } from '../../shared/i18n'
import { recordRetry } from '../platform/connection-diagnostics'

export function selectionDigest(reactions: string[]): string { return createHash('sha256').update(JSON.stringify(reactions)).digest('hex') }

// `inquiryId`: the room is a channel inquiry, as iOS MorsePendingReactionSync sends it (chatId `sub_inq_<id>`); the
// server then answers with that inquiry as its roomId.
type ReactionAction = Pick<StoredMessageAction, 'id' | 'chatId' | 'messageId' | 'reactions'>
type ReactionSender = { readonly reactions?: boolean; react?(payload: Record<string, unknown>, signal: AbortSignal): Promise<unknown> }
// docs/reaction-socket-contract-2026-09-22.md §2: refusals that no other route changes. The rest — UNAUTHORIZED,
// SUSPENDED, INVALID_PAYLOAD, PERSIST_FAILED, or no answer — go to the callable in the same attempt (§4).
const finalReasons = new Set(['ROOM_NOT_FOUND', 'MESSAGE_NOT_FOUND', 'MESSAGE_DELETED', 'MESSAGE_IDENTITY_MISMATCH', 'ROOM_IDENTITY_MISMATCH',
  'NOT_MEMBER', 'INVALID_REACTION', 'REVISION_REQUIRED', 'REVISION_CONFLICT', 'ACCOUNT_CHANGED'])

// Telegram sends a reaction to the always-on server (messages.sendReaction); Morse sends it on the socket while the
// server offers message-reactions, and through the setMorseMessageReaction callable otherwise. Both run the same
// transaction, and the clientRevision keeps a request that went both ways from applying twice.
export async function setMessageReaction(auth: ReadCredentials, uid: string, action: ReactionAction, signal: AbortSignal, inquiryId?: string): Promise<void> {
  const payload = { chatId: action.chatId, messageId: action.messageId, expectedUid: uid, reactionProtocolVersion: 2, clientRevision: action.id,
    reactions: action.reactions, ...(inquiryId ? { inquiryId } : {}) }
  const sender = (auth as { sender?: ReactionSender }).sender
  if (sender?.reactions && sender.react) {
    let answer: unknown
    try { answer = await sender.react(payload, AbortSignal.any([signal, auth.signal])) }
    catch (error) {
      if (signal.aborted || auth.signal.aborted) throw new NotEmitted(tr('계정 연결을 확인하지 못했습니다.'))
      recordRetry('reaction', 'socket', error)
    }
    if (answer !== undefined) {
      const value = object(answer)
      if (value.ok === true) { reactionResult(value, uid, action, inquiryId); return }
      if (finalReasons.has(String(value.reason ?? value.error ?? ''))) throw new MessageMutationFailure(tr('반응을 적용할 수 없습니다. 대화 권한과 최신 메시지를 확인해 주세요.'), true)
      recordRetry('reaction', 'socket', { delivery: 'answered', code: `socket/${String(value.reason ?? value.error ?? 'OTHER').slice(0, 32)}` })
    }
  }
  let result: Record<string, unknown>
  try { result = await callMorseFunction(auth, 'setMorseMessageReaction', payload, signal, { limit: 2 * 1024 * 1024 }) }
  catch (error) {
    // A request that never left waits for the connection and goes again under the same clientRevision.
    if (!(error instanceof MorseCallableFailure) || error.delivery === 'not-sent') throw new NotEmitted(tr('계정 연결을 확인하지 못했습니다.'))
    if (error.delivery === 'answered') throw new MessageMutationFailure(tr('반응을 적용할 수 없습니다. 대화 권한과 최신 메시지를 확인해 주세요.'), true)
    throw new MessageMutationFailure(tr('반응 결과를 확인해야 합니다.'))
  }
  reactionResult(result, uid, action, inquiryId)
}
// The answer is for this request of this account, and holds the selection that was asked for.
function reactionResult(answer: Record<string, unknown>, uid: string, action: ReactionAction, inquiryId?: string): void {
  // #564: in a room of a channel that does not name me, I am the channel's id among those who reacted.
  const result = ownChannels(uid).said(inquiryId ? `channelInquiries/${inquiryId}` : `chats/${action.chatId}`, answer)
  if (result.ok !== true || result.chatId !== action.chatId || result.roomId !== (inquiryId ?? action.chatId) ||
      result.messageId !== action.messageId || result.actorUid !== uid || result.clientRevision !== action.id ||
      typeof result.reactionVersion !== 'number' || !Number.isSafeInteger(result.reactionVersion) || result.reactionVersion < 0) throw new MessageMutationFailure(tr('반응이 저장됐는지 확인하지 못했어요. 대화를 다시 열어 확인해 주세요.'))
  const reactions = object(result.reactions)
  const selection = Object.entries(reactions).filter(([, users]) => Array.isArray(users) && users.includes(uid)).map(([emoji]) => emoji).sort()
  if (JSON.stringify(selection) !== JSON.stringify(action.reactions)) throw new MessageMutationFailure(tr('반응이 저장됐는지 확인하지 못했어요. 대화를 다시 열어 확인해 주세요.'))
}
