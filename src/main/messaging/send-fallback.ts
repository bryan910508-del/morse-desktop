// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { committedReadAck, committedSendAck, FloodWaited, NotEmitted, ProtocolFailure, ServerRejection, SocketUnanswered } from '../network/contracts'
import { callableWaitMs, MorseCallableFailure } from '../network/morse-callable'
import type { MessagePosition, SendAcknowledgement, SendWire } from '../../shared/model'
import type { ReadAcknowledgement } from '../../shared/read-receipts'
import { tr } from '../../shared/i18n'
import { sendRefusalFinal, suspendedRejection } from './text-identity'
import { systemNetwork } from '../network/reachability'
import { answeredFirst } from '../network/quiet-line'
import { serverClock } from '../network/server-clock'
import { contentReadAnswer, type ContentReadAnswer } from './content-read'

// A15 (contracts/A15-send-fallback.md §3.2-3.3, user «권장대로» 10-03 17:5x; inbox B95 — in Russia the message server's
// socket does not carry, while Google's paths do): a message goes over the socket when it can, and otherwise, under
// the same id, through the Firebase callable that runs the same acceptance (`sendMorseMessage`; reads `markMorseRead`).
// The server takes one id once, by either path, so a socket send that went unanswered and the callable after it are
// one message. Telegram does the same with its own fallbacks: when its server cannot be reached it asks Google and
// Firebase for another way in (tdesktop mtproto/special_config_request.cpp:214-219, 303-309).
// A15-3: the socket gets five seconds to be able to send, and its answer fifteen (socket-transport.ts emitWithAck).
// Backlog #418 (review 12-20 07:5x, the three apps' one form): a line that says nothing at all for four seconds after the message went
// keeps its connection, and the message — this one, once — goes by the callable too, under the same id; the first answer is the answer.
export const socketWaitMs = 5000

// #427 (reports/desktop/2026-12-20-427-in-room-design.md): the socket keeps the order its messages were put on it, the callable does not — each
// call is taken on its own. So of one room only the first waiting message goes by the callable, and the next once that one was taken or refused for
// good (a failed message stands alone, as in Telegram). Ended any other way it goes again first, and the ones after it wait in the queue.
export class RoomTurns {
  private readonly last = new Map<string, Turn>()
  enter(chatId: string, id: string): Turn {
    let over!: (through: boolean) => void
    const ended = new Promise<boolean>(resolve => { over = resolve }), earlier = this.last.get(chatId) ?? null
    const mine: Turn = { id, earlier, ended, line: null, over: through => { over(through); mine.earlier = null; if (this.last.get(chatId) === mine) this.last.delete(chatId) } }
    this.last.set(chatId, mine)
    return mine
  }
}
// One message on its way: the one of its room before it, the connection it was put on, and whether it went through once that is known.
interface Turn { id: string; earlier: Turn | null; ended: Promise<boolean>; line: object | null; over(through: boolean): void }

export interface SocketPath {
  // The account's messages on their way, room by room. Without it each goes by the callable on its own.
  turns?: RoomTurns
  // Resolves true as soon as a message can go over the socket, false when it cannot within the time.
  whenSendable(ms: number, signal: AbortSignal): Promise<boolean>
  // Since when the socket has been unable to send, null while it can. Without it the wait counts from the send.
  notSendableSince?(): number | null
  // Resolves when the line has said nothing for four seconds since something was asked on it (at once when that is so now).
  quiet?(signal: AbortSignal): Promise<void>
  // That is so now.
  silent?(): boolean
  // #488: true once it can send after all — on the next connection, while it can now — and false when the signal ends first.
  again?(signal: AbortSignal): Promise<boolean>
  // The connection, while the server keeps the order of messages naming the one before (`after`); null when it does not.
  inOrder?(): object | null
  send(wire: SendWire, signal: AbortSignal, after?: string): Promise<SendAcknowledgement>
  markRead(chatId: string, target: MessagePosition, signal: AbortSignal): Promise<ReadAcknowledgement>
  // #179: «played» over the socket (socket-transport.ts markContentRead).
  markContentRead?(chatId: string, messageId: string, signal: AbortSignal): Promise<unknown>
}
export type CallablePath = (name: 'sendMorseMessage' | 'markMorseRead' | 'markMorseContentRead', data: Record<string, unknown>, signal: AbortSignal) => Promise<Record<string, unknown>>
// Which way a send or a read went when it did not go over the socket, and why — for connection-check.log, which keeps
// each line once per run: so a run says whether the callable carried anything at all (Railway shows only the socket's).
// Never an id or a word of the message.
export type PathNote = (detail: 'send socket-not-ready' | 'send socket-failed' | 'send socket-quiet' | 'send socket-again' | 'read socket-not-ready' | 'read socket-failed' | 'read socket-quiet' | 'read socket-again' |
  'content-read socket-not-ready' | 'content-read socket-failed' | 'content-read socket-quiet' | 'content-read socket-again') => void

// The callable answers with the socket's own acknowledgement (§3.3), read by the same committedSendAck/ReadAck: a refusal
// is the socket's refusal (B88's DIRECT_CHAT_EXISTS with its room included). A request that never left goes again as one
// that never left; anything else the callable says — no answer, a timeout, UNAUTHENTICATED — is «sending, try again»
// (§3.3), which the outbox does under the same id after checking the server (uncertain).
// The system's word on the network (reachability.ts SystemNetwork).
export interface NetworkPath {
  readonly online: boolean
  readonly onlineSince: number
  whenOnline(signal: AbortSignal): Promise<void>
}

// Three apps, one rule (review 10-12 21:5x): the five seconds count from the moment the network is there and the socket
// cannot send — the later of the socket losing its way and the network coming back. While there is no network nothing
// counts and nothing goes by the callable; a network that carries everything but the socket gives it five seconds, as
// before. A wait the network leaves in the middle starts again from its return.
async function socketReady(socket: SocketPath, network: NetworkPath, signal: AbortSignal, now: () => number = Date.now): Promise<boolean> {
  const begun = now()
  for (;;) {
    if (!network.online) { await network.whenOnline(signal); if (signal.aborted) return false }
    const since = socket.notSendableSince ? socket.notSendableSince() : begun
    if (since === null) return true
    const start = Math.max(since, network.onlineSince)
    const ready = await socket.whenSendable(Math.max(0, socketWaitMs - (now() - start)), signal)
    if (ready || signal.aborted) return ready
    if (network.online && network.onlineSince <= start) return false
  }
}

// B441 (reports/server/2026-10-16-b441-fallback-reason.md §2, the three apps' one table): why the callable carries it —
// the socket was not registered to send, its answer did not come in time, or it went before the answer came.
export type FallbackReason = 'not-registered' | 'ack-timeout' | 'disconnected' | 'other'
export function fallbackReason(error: unknown): FallbackReason {
  if (error instanceof NotEmitted) return 'not-registered'
  if (error instanceof SocketUnanswered) return error.reason
  return 'other'
}

async function socketFirst<T>(socket: SocketPath, signal: AbortSignal, bySocket: () => Promise<T>, byCallable: (reason: FallbackReason) => Promise<T>,
  what: 'send' | 'read' | 'content-read', note?: PathNote, network: NetworkPath = systemNetwork): Promise<T> {
  let reason: FallbackReason = 'not-registered', waiting: Promise<T> | null = null
  if (!await socketReady(socket, network, signal)) note?.(`${what} socket-not-ready`)
  // In doubt already: this one is not put on the silent line at all.
  else if (socket.silent?.()) { reason = 'ack-timeout'; note?.(`${what} socket-quiet`) }
  else {
    const asked = bySocket()
    try {
      if (await answeredFirst(asked, socket.quiet, signal)) return await asked
      waiting = asked; reason = 'ack-timeout'; note?.(`${what} socket-quiet`)
    }
    // A wait the socket was told is the queue's (review 11-23 10:3x), not a failure of the socket for the callable to carry.
    catch (error) { if (error instanceof ServerRejection || error instanceof FloodWaited || signal.aborted) throw error; reason = fallbackReason(error); note?.(`${what} socket-failed`) }
  }
  signal.throwIfAborted()
  const carried = carry(byCallable, reason), bySockets: Promise<T>[] = waiting ? [waiting] : []
  // #488: the callable's one request can hang for thirty seconds on a network that has just changed. The socket back meanwhile, it goes on that too,
  // as tdesktop sends all that has no answer again on the next connection (session_private.cpp authKeyChecked → resendAll, be80088b6:2845-2858).
  // The callable ending first ends the wait for a socket, not what is on it already.
  if (socket.again) {
    const over = new AbortController(), stop = (): void => over.abort()
    bySockets.push(socket.again(AbortSignal.any([signal, over.signal])).then(back => {
      if (!back) throw new NotEmitted(tr('연결을 기다리고 있습니다.'))
      note?.(`${what} socket-again`)
      return bySocket()
    }))
    void carried.then(stop, stop); void waiting?.then(stop, () => {})
  }
  if (!bySockets.length) return carried
  // Out both ways under one id: the first to take it answers, and one that fails leaves the other its time. Neither: what the callable said,
  // unless the socket brought the server's own refusal.
  try { return await Promise.any([...bySockets, carried]) }
  catch { for (const asked of bySockets) await asked.catch((error: unknown) => { if (error instanceof ServerRejection) throw error }); return carried }
}
async function carry<T>(byCallable: (reason: FallbackReason) => Promise<T>, reason: FallbackReason): Promise<T> {
  try { return await byCallable(reason) }
  catch (error) {
    if (!(error instanceof MorseCallableFailure)) throw error
    if (error.delivery === 'not-sent') throw new NotEmitted(tr('연결을 기다리고 있습니다.'))
    // Review 11-23 11:24 · 12:2x: a suspension the callable names (details.reason 'SUSPENDED') is the socket's SUSPENDED, so the
    // outbox holds every room for its end (outbox.ts drain), instead of a result not known.
    if (error.delivery === 'answered' && error.reason === suspendedRejection) throw new ServerRejection(suspendedRejection)
    // O3: told how long to wait (the callable's FLOOD_WAIT), it says so; otherwise the result is not known.
    const waitMs = callableWaitMs(error)
    throw waitMs ? new FloodWaited(tr('전송 결과를 확인해야 합니다.'), waitMs) : new ProtocolFailure(tr('전송 결과를 확인해야 합니다.'))
  }
}

export function sendWithFallback(wire: SendWire, signal: AbortSignal, socket: SocketPath, callable: CallablePath, note?: PathNote,
  network?: NetworkPath): Promise<SendAcknowledgement> {
  const turn = socket.turns?.enter(wire.chatId, wire.id), notYet = (): NotEmitted => new NotEmitted(tr('연결을 기다리고 있습니다.'))
  let emitted = false, settled = false, bySocket = 0
  const sent = socketFirst(socket, signal, async () => {
    bySocket++
    // #427: right behind the one before it on the same connection, naming it — tdesktop's invokeAfterMsg (data_histories.cpp:1177-1193,
    // session_private.cpp:111-129). Where the order is not kept for us, or that one went another way, its end is waited for.
    const line = socket.inOrder?.() ?? null, earlier = turn?.earlier
    const behind = Boolean(earlier && line && earlier.line === line)
    if (earlier && !behind && !await earlier.ended) throw notYet()
    if (settled) throw notYet()
    if (turn) turn.line = line
    emitted = true
    return socket.send(wire, signal, behind ? earlier!.id : undefined)
  },
    async reason => {
      if (turn?.earlier) {
        const before = bySocket, through = await turn.earlier.ended
        signal.throwIfAborted()
        // Answered by the socket meanwhile, or taken by the one that came back (#488): nothing is asked twice. An earlier one that did not go
        // through is sent again before this one.
        if (settled || !through || bySocket !== before) throw emitted || bySocket !== before ? new ProtocolFailure(tr('전송 결과를 확인해야 합니다.')) : notYet()
      }
      const sentAt = Date.now(), ack = committedSendAck(await callable('sendMorseMessage', { ...wire, fallbackReason: reason }, signal), wire)
      // B409-2: the server's date for the message it took, as on the socket (server-clock.ts).
      if (!ack.alreadyExisted) serverClock.answered(sentAt, Date.now(), ack.createdAt)
      return ack
    }, 'send', note, network)
  if (!turn) return sent
  return sent.then(ack => { settled = true; turn.over(true); return ack },
    (error: unknown) => { settled = true; turn.over(error instanceof ServerRejection && error.reason !== suspendedRejection && sendRefusalFinal(error.reason)); throw error })
}

export function markReadWithFallback(chatId: string, readerId: string, target: MessagePosition, signal: AbortSignal, socket: SocketPath,
  callable: CallablePath, note?: PathNote, network?: NetworkPath): Promise<ReadAcknowledgement> {
  return socketFirst(socket, signal, () => socket.markRead(chatId, target, signal),
    async reason => committedReadAck(await callable('markMorseRead', { chatId, messageId: target.id, fallbackReason: reason }, signal), chatId, readerId, target), 'read', note, network)
}

// #179 (server plan §3): «played» by the socket, by the callable markMorseContentRead when it cannot — the same rule as a read.
export function markContentReadWithFallback(chatId: string, messageId: string, signal: AbortSignal, socket: SocketPath, callable: CallablePath,
  note?: PathNote, network?: NetworkPath): Promise<ContentReadAnswer> {
  return socketFirst(socket, signal, async () => {
    if (!socket.markContentRead) throw new NotEmitted(tr('연결을 기다리고 있습니다.'))
    return contentReadAnswer(await socket.markContentRead(chatId, messageId, signal))
  }, async reason => contentReadAnswer(await callable('markMorseContentRead', { chatId, messageId, fallbackReason: reason }, signal)), 'content-read', note, network)
}
