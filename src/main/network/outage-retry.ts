// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { status } from '@grpc/grpc-js'
import { AuthenticationFailure } from '../auth/contracts'
import { ReadFailure } from './firestore-values'
import { grpcDelivery } from './grpc-delivery'
import { reachability } from './reachability'

// #458 (the user, 12-21: «텔레그램은 작동하는데 왜 내 앱은 계속 연결 중이니»): one rule for everything that connects — the Firestore listens, their
// gRPC channel, the message server's socket and a saved account's restore. A try that did not get out of this device is made again at most
// 4 s later, for as long as it takes, so a network that opens for a few seconds is caught (session_private.cpp:38 kOutageRetryInterval,
// :1214-1216); a server that answered and turned the try away keeps the longer, doubling wait each of them had.
export const outageRetryMs = 4000
// What has registered — a listen that is current, a socket the server took — has held once it stayed so this long; one that went sooner is one
// more failure in the same row, so a network that opens and closes at once is not knocked at every second (contracts/458 rule 3, 12-23).
// Telegram counts from nothing only once real data came (MTTcpConnectionBehaviour.m connectionValidDataReceived), or 4 s after it did
// (tgnet Connection.cpp:410).
export const heldMs = 5000
export const held = (since: number): boolean => since > 0 && Date.now() - since >= heldMs
// A connection being made is given this long (session_private.cpp:37 kMaxConnectedTimeout).
export const connectMs = 8000
// A little scattered, never past the 4 s.
export function outageRetryDelay(attempt: number, random: () => number = Math.random): number {
  return Math.round(Math.min(outageRetryMs, 1000 * 2 ** Math.min(Math.max(attempt, 0), 5)) * (0.8 + random() * 0.2))
}
// Whether a listen ended for want of a way to the server — it never left, or the line under it broke — and not because the server said so.
// A broken line carries the transport's own words (subchannel-call.ts «Connection dropped», the errno of the socket); «UNAVAILABLE» with
// any others is the server's.
const brokenLine = /Connection dropped|Failed to connect|socket hang up|Socket closed|\b(ECONNRESET|ECONNREFUSED|ECONNABORTED|EPIPE|ETIMEDOUT|ENETDOWN|ENETUNREACH|ENETRESET|EHOSTDOWN|EHOSTUNREACH|EADDRNOTAVAIL|ENOTFOUND|EAI_AGAIN|ENOTCONN)\b/
export function unreached(error: unknown): boolean {
  if (error instanceof ReadFailure) return error.code === 'network' && (error.reason === connectTimedOut || (error.reason === 'auth' && reachability.down))
  // The sign-in step before a listen: its request marked the network lost when it could not leave (firebase-rest.ts).
  if (error instanceof AuthenticationFailure) return error.code === 'network' && reachability.down
  const { code, details } = (error ?? {}) as { code?: unknown; details?: unknown }
  if (typeof code !== 'number' || typeof details !== 'string') return false
  return grpcDelivery({ code, details }, []) === 'not-sent' || ((code === status.UNAVAILABLE || code === status.INTERNAL) && brokenLine.test(details))
}
// A listen that broke — the line under it, or the server ending the one stream — and was not turned away. One that had held is tried again at
// once, one time (contracts/458, 12-24 02:3x; session_private.cpp:1079 _retryTimeout = 1), from its last snapshot; that failing, the rests above.
export function broke(error: unknown): boolean {
  const { code, details } = (error ?? {}) as { code?: unknown; details?: unknown }
  return typeof details === 'string' && (code === status.INTERNAL || code === status.UNAVAILABLE)
}
export const connectTimedOut = 'connect-timeout'
// The socket's own try: only an HTTP answer in place of the websocket says the server was there (ws «Unexpected server response: 502»).
export function socketTurnedAway(error: unknown): boolean {
  const { message, description } = (error ?? {}) as { message?: unknown; description?: { message?: unknown } }
  return /Unexpected server response/.test(`${typeof message === 'string' ? message : ''} ${typeof description?.message === 'string' ? description.message : ''}`)
}
