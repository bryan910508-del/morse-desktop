import type { ChatMessage, SendAcknowledgement, SendWire, MessagePosition } from '../../shared/model'
import { positionAt } from '../../shared/model'
import { historyPosition, identifier, object } from '../../shared/validation'
import { compareReadCursor, readCursor, type ReadAcknowledgement } from '../../shared/read-receipts'
import { tr } from '../../shared/i18n'
import { forwardInfoFrom } from '../../shared/forward'
import { eventOfWire } from '../../shared/event-date'
import { postCardFrom } from '../../shared/post-card'

export const serverContract = Object.freeze({
  socketURL: 'https://talky-server-production.up.railway.app',
  projectId: 'talky-a38c3',
  functionsRegion: 'asia-northeast3',
  clientProtocolVersion: 2,
  messageProtocolVersion: 3,
  capabilities: ['session-bound-registration', 'durable-message-ack', 'structured-reaction-errors']
})

export class ProtocolFailure extends Error {}
// B441: a socket request that left and got no answer — its ACK timed out, or the socket went (or was replaced) before
// it came. The reason goes with the callable that carries the request instead (`fallbackReason`, server
// morse-send-fallback.js FALLBACK_REASONS).
export class SocketUnanswered extends ProtocolFailure {
  constructor(message: string, readonly reason: 'ack-timeout' | 'disconnected' | 'other') { super(message) }
}
export class NotEmitted extends Error {}
// Review 11-23 10:3x (O3): the server said «not now» for this long and stored nothing — the callable's FLOOD_WAIT
// (server plan ≈1-05 §7-1). Still a ProtocolFailure to whatever reads one; the outbox sends it again after waitMs, as
// tdesktop delays that one request for FLOOD_WAIT_X (mtproto/mtp_instance.cpp:1616-1634 @42f8a36d4).
export class FloodWaited extends ProtocolFailure {
  constructor(message: string, readonly waitMs: number) { super(message) }
}
export class MessageMutationFailure extends Error {
  // stale: refused only because the document is no longer the version the write was made on (#456: read again, once).
  constructor(message: string, readonly definitive = false, readonly stale = false) { super(message) }
}
export class ServerRejection extends Error {
  // until: the end of an operator's restriction in ms (ACCOUNT_RESTRICTED, shared/sanctions.ts).
  // existingChatId: with DIRECT_CHAT_EXISTS, the pair's 1:1 the server already holds (morse-message-authority.js,
  // index.js `{ok:false, error, existingChatId}`); B88 §28 moves the refused message there.
  constructor(readonly reason: string, readonly until?: number, readonly existingChatId?: string) { super(tr('서버에서 요청을 처리하지 못했습니다.')) }
}

// B309 (contracts/B309-flood-wait.md; tdesktop MTP::Instance FLOOD_WAIT_X, mtproto/mtp_instance.cpp:1585-1640: the same
// request goes again `secs * 1000 + 10` ms later, with nothing said on screen): talky's rate limit answers
// {ok:false, error:'FLOOD_WAIT', retryAfterMs}. How long to wait before asking again, or null for any other answer;
// a missing or odd wait is a second, and none is waited past a day.
export function floodWaitDelay(raw: unknown): number | null {
  if (!raw || typeof raw !== 'object') return null
  const body = raw as Record<string, unknown>
  if (body.ok === true || (body.error !== 'FLOOD_WAIT' && body.reason !== 'FLOOD_WAIT')) return null
  const wait = typeof body.retryAfterMs === 'number' && Number.isFinite(body.retryAfterMs) && body.retryAfterMs > 0 ? Math.min(body.retryAfterMs, 86_400_000) : 1000
  return Math.ceil(wait) + 10
}

export function committedReadAck(raw: unknown, chatId: string, readerId: string, target: MessagePosition): ReadAcknowledgement {
  const body = object(raw)
  if (typeof body.error === 'string' && body.ok !== true) throw new ServerRejection(body.error)
  if (body.ok !== true || body.error !== undefined || body.persistedByServer !== true ||
      body.chatId !== chatId || body.readerId !== readerId || typeof body.alreadyExisted !== 'boolean' ||
      typeof body.lastReadAt !== 'number' || !Number.isFinite(body.lastReadAt) || body.lastReadAt <= 0 || body.lastReadAt > 253402300800000 ||
      typeof body.unreadCount !== 'number' || !Number.isSafeInteger(body.unreadCount) || body.unreadCount < 0 ||
      typeof body.messageId !== 'string') throw new ProtocolFailure(tr('저장됐는지 확인하지 못했어요.'))
  // D1 (review 00:48): the server keeps and answers a read position in whole milliseconds (Timestamp.toMillis floors the
  // nanoseconds); a message written with microseconds is asked for at its own fractional time. The answer is checked in
  // the server's unit, and the position it gives is the one kept (tdesktop takes the server's read position as answered).
  // readCursor is in that unit (self-review 4 D2).
  const requested = readCursor(target), cursor = { at: body.lastReadAt, id: body.messageId }
  const legacyAhead = !cursor.id && body.alreadyExisted && cursor.at > requested.at
  if (!legacyAhead) identifier(cursor.id)
  const exactStoredTarget = cursor.id === requested.id && Math.abs(cursor.at - requested.at) < 0.001
  if ((!legacyAhead && !exactStoredTarget && compareReadCursor(cursor, requested) < 0) ||
      (!body.alreadyExisted && (cursor.id !== requested.id || cursor.at !== requested.at))) {
    throw new ProtocolFailure(tr('저장됐는지 확인하지 못했어요.'))
  }
  return { cursor, unreadCount: body.unreadCount, alreadyExisted: body.alreadyExisted }
}

export function committedSendAck(raw: unknown, expected: SendWire): SendAcknowledgement {
  const body = object(raw)
  if (body.ok === false || typeof body.error === 'string') {
    const existing = typeof body.existingChatId === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(body.existingChatId) && body.existingChatId !== expected.chatId ? body.existingChatId : undefined
    throw new ServerRejection(typeof body.error === 'string' ? body.error : 'REJECTED', typeof body.until === 'number' && Number.isSafeInteger(body.until) ? body.until : undefined, existing)
  }
  if (body.ok !== true || body.persistedByServer !== true || body.serverOwnedMessage !== true ||
      body.id !== expected.id || body.chatId !== expected.chatId || body.senderId !== expected.senderId ||
      typeof body.createdAt !== 'number' || !Number.isFinite(body.createdAt) || body.createdAt <= 0 ||
      typeof body.alreadyExisted !== 'boolean') throw new ProtocolFailure(tr('저장됐는지 확인하지 못했어요.'))
  return { id: expected.id, chatId: expected.chatId, senderId: expected.senderId,
    createdAt: body.createdAt, alreadyExisted: body.alreadyExisted }
}

// Remote identity is mandatory: never synthesize UUIDs or receive-time history.
export function incomingMessage(raw: unknown, exactPosition?: MessagePosition): ChatMessage {
  const body = object(raw)
  const id = identifier(body.id)
  const chatId = identifier(body.chatId)
  const senderId = identifier(body.senderId)
  const kind = body.type ?? 'text'
  if (!['text', 'image', 'video', 'voice', 'file', 'sticker', 'channelPost', 'location', 'event', 'poll', 'call'].includes(String(kind))) {
    throw new ProtocolFailure(tr('지원하지 않는 메시지입니다.'))
  }
  const milliseconds = body.createdAt
  if (!exactPosition && (typeof milliseconds !== 'number' || !Number.isFinite(milliseconds) || milliseconds <= 0)) {
    throw new ProtocolFailure(tr('메시지 시각을 확인할 수 없습니다.'))
  }
  const position = exactPosition ? historyPosition(exactPosition)! : positionAt(milliseconds as number, id)
  if (position.id !== id) throw new ProtocolFailure(tr('메시지 위치가 일치하지 않습니다.'))
  return {
    id, chatId, senderId, kind: kind as ChatMessage['kind'],
    text: typeof body.text === 'string' ? body.text : '', position,
    serverConfirmed: true, encrypted: body.isEncrypted === true, state: 'sent', readEligible: false,
    replyToId: typeof body.replyToId === 'string' ? identifier(body.replyToId) : undefined,
    edited: body.isEdited === true, version: '', system: body.isSystem === true, reactions: [],
    ...(kind === 'text' && body.isEncrypted !== true && body.isSystem !== true ? eventOfWire(body) : {}),
    // B263 §4-5: newMessage carries the server's forwardInfo as written, its date in ms.
    ...(body.isEncrypted !== true && body.isSystem !== true && forwardInfoFrom(body.forwardInfo) ? { forward: forwardInfoFrom(body.forwardInfo)! } : {}),
    // #993: a post shared from a channel comes with its card, as the server stores it.
    ...(body.isEncrypted !== true && body.isSystem !== true && kind === 'text' && postCardFrom(body.postCard) ? { postCard: postCardFrom(body.postCard)! } : {})
  }
}
