import { io, type Socket } from 'socket.io-client'
import type { ChatMessage, ConnectionState, MessagePosition, SendAcknowledgement, SendWire } from '../../shared/model'
import type { ReadAcknowledgement } from '../../shared/read-receipts'
import { committedReadAck, committedSendAck, floodWaitDelay, FloodWaited, incomingMessage, NotEmitted, ProtocolFailure, serverContract, SocketUnanswered } from './contracts'
import { registrationDelay, registrationOutcome } from './registration-outcome'
import { tr } from '../../shared/i18n'
import { reachability } from './reachability'
import { held, outageRetryDelay, outageRetryMs, socketTurnedAway } from './outage-retry'
import { systemProxy } from './system-proxy'
import { ownChannels } from './own-channels'
import { serverClock, serverNow } from './server-clock'

export interface SessionCredentials {
  uid: string
  sessionId: string
  idToken(forceRefresh: boolean): Promise<string>
}
export interface TransportEvents {
  state(state: ConnectionState): void
  message(message: ChatMessage): void
  needsReconciliation(): void
  rejected?(reason: string): void
  // A refusal that may mean the sign-in is gone (registration-outcome.ts 'confirm'): the account asks the server
  // (startMorseDeviceSession) and says whether it answered «session-revoked», confirmed the session, or could not tell.
  confirm?(): Promise<'revoked' | 'confirmed' | 'unknown'>
  // A line for connection-check.log: the step and a reason, nothing that names the account.
  step?(step: string, detail?: string): void
  // reactionUpdated (docs/reaction-socket-contract-2026-09-22.md §3): a message's full reaction state, sent to every
  // socket of its participants but the one that changed it.
  reactionUpdated?(body: unknown): void
}

// How long an attempt to connect is given. tdesktop's grows from 1 s to 8 s as attempts run out and goes back once one
// connects (session_private.cpp:35-36, :1242-1249 waitConnectedFailed, :2383). Its second is for a TCP connection; a
// websocket's handshake took 0.8-3.2 s here (the middle 1.3, sixteen of them, 12-14 to 12-16), so one second would cut
// three good attempts of four: it starts at the five measured on 2026-09-23 and grows to the same eight.
const minConnectMs = 5000
const maxConnectMs = 8000
// Backlog #418: how long a connection may say nothing after something was sent on it, twice as long each time it ran out, up to 64 s, and
// back once an answer comes in less than half of it (tdesktop session_private.cpp:37-38, :1140-1161 onSentSome, :1163-1182 onReceivedSome,
// :1218-1240 waitReceivedFailed). Anything received ends the wait — the server's ping too. tdesktop begins at 4 s; here a line whose
// answers take 5 to 8 s would be cut while alive and not come back (measured, review 12-20 07:5x), so it is Telegram-iOS's 12
// (MTTcpConnection.m:677). A message does not wait for that: after handOverMs of silence it goes by the callable too (send-fallback.ts).
const minQuietMs = 12000
const handOverMs = 4000
const maxQuietMs = 64000

export class SocketMessageTransport {
  private socket: Socket | null = null
  private generation = 0
  private registrationTimer?: ReturnType<typeof setTimeout>
  private registrationCycle = 0
  private registerAttempt = 0
  // #458 rule 3: failures in a row, of connecting and of what was connected, until a registration has held (outage-retry.ts held). Socket.IO's
  // own count ends with every connection made, so one dropped at once was made again a second later each time.
  private failures = 0
  private registeredAt = 0
  // How many connections registered so far (a renewal is the same one).
  private registrations = 0
  private endHeld(): void { if (held(this.registeredAt)) this.failures = 0; this.registeredAt = 0 }
  private currentState: ConnectionState = 'offline'
  private credentials: SessionCredentials | null = null
  // The server ends a registration when the token it was made with expires (RailwayBackend `authTimer`) and takes a
  // new `register` on the same socket without dropping it. Telegram's connection never lapses for its key, so the
  // registration is renewed here before that moment, in place; meanwhile only what sends waits.
  private renewTimer?: ReturnType<typeof setTimeout>
  private renewing = false
  // What the server said it can do when it registered this socket (registered.capabilities).
  private capabilities: string[] = []
  // Listening for the network coming back (reachability.ts) while this connection is being made.
  private unsubscribe: (() => void) | null = null
  // An attempt is being opened now: from its start until it connects or fails. Between attempts Socket.IO rests.
  private opening = false
  private connectMs = minConnectMs
  private quietMs = minQuietMs
  private quietTimer?: ReturnType<typeof setTimeout>
  // When the first request since the last thing heard went out: how quickly the line answers.
  private askedAt = 0
  private asking = 0
  // The line has said nothing for handOverMs since something was asked on it: what is sent meanwhile does not wait on it.
  private doubted = false
  private doubtTimer?: ReturnType<typeof setTimeout>
  private readonly doubters = new Set<() => void>()
  silent(): boolean { return this.doubted }
  // Resolves once the line is in doubt — at once when it is now; never when it is heard, or the signal ends first.
  quiet(signal: AbortSignal): Promise<void> {
    if (this.doubted) return Promise.resolve()
    return new Promise(resolve => {
      const wake = (): void => { signal.removeEventListener('abort', stop); this.doubters.delete(wake); resolve() }
      const stop = (): void => { this.doubters.delete(wake) }
      if (signal.aborted) return
      this.doubters.add(wake); signal.addEventListener('abort', stop, { once: true })
    })
  }

  // open: how a Socket.IO connection is made (a stand-in in unit tests).
  constructor(private readonly version: string, private readonly events: TransportEvents, private readonly open: typeof io = io) {}
  get ready(): boolean { return this.currentState === 'ready' }
  get state(): ConnectionState { return this.currentState }
  private transition(value: ConnectionState): void { this.currentState = value; this.events.state(value); this.noteSendable(); for (const wake of [...this.waiters]) wake() }
  // A15: since when this socket has been unable to send (null while it can). The fallback's five seconds count from
  // here, or from the network's return if that is later (send-fallback.ts).
  private unsendableSince: number | null = Date.now()
  private noteSendable(): void {
    if (this.sendable) this.unsendableSince = null
    else this.unsendableSince ??= Date.now()
  }
  notSendableSince(): number | null { this.noteSendable(); return this.unsendableSince }
  // A15: those waiting for the socket to be able to send (send-fallback.ts), woken at every state change.
  private readonly waiters = new Set<() => void>()
  // Whether a message can go over this socket now: what send() and markRead() ask before they emit.
  get sendable(): boolean {
    return Boolean(this.socket?.connected && this.socket.io.engine?.transport && this.ready && !this.renewing)
  }
  // The websocket takes one frame a tick: from the one it takes until the next tick it is not writable, and says «drain» when it is again
  // (engine.io-client transports/websocket.js:60 · 79-81), and Socket.IO throws a volatile request away meanwhile (socket.js:270-275). «registered» lets
  // all that waited go in one tick — every room's message, the reads, the reactions: each takes its turn here, in the order asked, instead of being
  // told the line cannot carry it and going by the callable. A line that closes meanwhile is no longer connected, which ends the wait.
  private get taking(): boolean { return this.sendable && this.socket!.io.engine.transport.writable === false }
  // Looked at again right before each request: the first of them takes the frame, the next the one after, and one asked for while others wait goes
  // behind them. Never without end: a line that stayed so would be one that cannot carry it.
  private lined = 0
  private async turn(signal: AbortSignal): Promise<void> {
    this.lined++; let left = 100
    do await new Promise<void>(resolve => setImmediate(resolve)); while (--left && this.taking && !signal.aborted)
    this.lined--
  }
  // A15-3: true as soon as the socket can send, false when it cannot within `ms` (the message then takes the callable).
  whenSendable(ms: number, signal: AbortSignal): Promise<boolean> {
    if (this.sendable) return Promise.resolve(true)
    return new Promise(resolve => {
      const done = (value: boolean): void => { clearTimeout(timer); this.waiters.delete(wake); signal.removeEventListener('abort', abort); resolve(value) }
      const wake = (): void => { if (this.sendable) done(true) }
      const abort = (): void => done(false)
      const timer = setTimeout(() => done(this.sendable), ms)
      this.waiters.add(wake); signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) abort()
    })
  }
  // #488: true once a message can go over the socket after all — as soon as it can send, when it cannot now; on the next connection, when it can (one that
  // fell silent keeps what was put on it). False when the signal ends first.
  again(signal: AbortSignal): Promise<boolean> {
    const from = this.sendable ? this.registrations : null
    return new Promise(resolve => {
      const done = (value: boolean): void => { this.waiters.delete(wake); signal.removeEventListener('abort', abort); resolve(value) }
      const wake = (): void => { if (this.sendable && this.registrations !== from) done(true) }
      const abort = (): void => done(false)
      this.waiters.add(wake); signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) abort()
    })
  }
  private clearQuiet(): void { clearTimeout(this.quietTimer); this.quietTimer = undefined; clearTimeout(this.doubtTimer); this.doubtTimer = undefined; this.doubted = false }
  private endQuiet(): void { this.clearQuiet(); this.askedAt = 0 }
  private heard(): void {
    this.clearQuiet()
    if (!this.askedAt) return
    const took = Date.now() - this.askedAt; this.askedAt = 0
    if (took * 2 < this.quietMs) this.quietMs = Math.max(took * 2, minQuietMs)
  }
  // A request went out (onSentSome): from now the line has quietMs to say anything at all — longer for a large one, 8 KB a second.
  // Run out, the connection is dropped and made again at once; what waited on it ends as with any socket that closed and goes on by
  // the callable under its own id (send-fallback.ts), which the server takes once.
  private watchQuiet(payload: unknown): void {
    if (!this.askedAt) this.askedAt = Date.now()
    if (this.quietTimer) return
    const generation = this.generation, waited = this.quietMs, size = JSON.stringify(payload)?.length ?? 0
    this.doubtTimer = setTimeout(() => { this.doubted = true; for (const wake of [...this.doubters]) wake() }, Math.max(handOverMs, Math.round(size * handOverMs / 8192)))
    this.quietTimer = setTimeout(() => {
      this.quietTimer = undefined
      if (generation !== this.generation || !this.credentials) return
      this.quietMs = Math.min(this.quietMs * 2, maxQuietMs)
      this.events.step?.('quiet', String(waited))
      this.connect(this.credentials)
    }, Math.min(maxQuietMs, Math.max(waited, Math.round(size * waited / 8192))))
  }
  private invalidateRegistration(): number {
    clearTimeout(this.registrationTimer)
    this.registrationTimer = undefined
    clearTimeout(this.renewTimer); this.renewTimer = undefined; this.renewing = false
    this.noteSendable()
    return ++this.registrationCycle
  }

  connect(credentials: SessionCredentials, forceRefresh = false): void {
    this.stop('offline')
    this.credentials = credentials
    const generation = this.generation
    // Measured against this server on 2026-09-23, after a drop: starting each connection as a long poll
    // took 20 to 110 seconds to come back («xhr poll error», then a 20 second «timeout» per try), and
    // falling back to the poll after a websocket failure was worse still — once 290 seconds. Connecting
    // as a websocket and giving it five seconds came back in 3 to 31. Telegram waits no longer either:
    // its connect timeout grows from one second to eight (kMinConnectedTimeout 1000,
    // kMaxConnectedTimeout 8000).
    // B314: the websocket is the only way, also on a network where it never works. A long poll needs every request of a
    // session to reach the same server, which several message servers do not give; Telegram's own HTTP way is one
    // request at a time and needs no such thing (mtproto/connection_http.cpp). Where the socket cannot carry, a message
    // and a read go through the Firebase callable under the same id (A15, send-fallback.ts) and what comes in comes over
    // Firestore, so nothing waits on the socket.
    const socket = this.open(serverContract.socketURL, {
      autoConnect: false, reconnection: true, reconnectionAttempts: Infinity,
      reconnectionDelay: 1000, reconnectionDelayMax: 30000, randomizationFactor: 0.5,
      transports: ['websocket'], timeout: this.connectMs,
      // #384: by the system's proxy when it is set to one.
      agent: systemProxy.agent(new URL(serverContract.socketURL).hostname) as unknown as string
    })
    this.socket = socket
    const active = (): boolean => generation === this.generation && socket === this.socket
    // SessionPrivate::restartNow: when the network is back, a connection still waiting to reconnect is made again
    // now instead of after Socket.IO's own wait (reconnectionDelay growing to reconnectionDelayMax, 30 s).
    // Backlog 400: an attempt already being opened is let finish, whatever else of this app found the network — a
    // Firestore channel, a request, another account's socket. tdesktop restarts a session on the system's word alone
    // (mtp_instance.cpp:335-338 availableChanges -> restart) and otherwise leaves the attempt to its own timer
    // (session_private.cpp:1015-1117 connectToServer); thrown away each time, a connection of 1.3 s was never made.
    this.unsubscribe = reachability.subscribe(reason => {
      // #384: the system's proxy changed — a connection made the other way is made again, whatever its state. So is one on the
      // system's own word: it may have lost its network without a word, and what is sent on it waits for nothing.
      if (!active() || (reason !== 'proxy' && reason !== 'system' && this.currentState !== 'connecting' && this.currentState !== 'offline')) return
      if (this.opening && reason !== 'system' && reason !== 'proxy') return
      this.events.step?.('restart-now', reason)
      this.connect(credentials, forceRefresh)
    })
    // Socket.IO's own next attempt, after its rest (the unit tests' stand-ins have no manager to say so).
    socket.io.on?.('reconnect_attempt', () => { if (active()) this.opening = true })
    const connectTime = (ms: number): void => { if (ms !== this.connectMs) { this.connectMs = ms; socket.io.timeout?.(ms) } }
    const register = async (): Promise<void> => {
      if (!active() || !socket.connected) return
      const cycle = this.invalidateRegistration()
      // A Socket instance survives automatic reconnects. Its old token request
      // must not register again on the new connection or leave an orphan timer.
      const current = (): boolean => active() && socket.connected && cycle === this.registrationCycle && this.currentState === 'registering'
      this.transition('registering')
      try {
        const idToken = await credentials.idToken(forceRefresh || this.registerAttempt > 0)
        if (!current()) return
        expiresAt = tokenExpiry(idToken)
        socket.emit('register', {
          uid: credentials.uid, idToken, sessionId: credentials.sessionId,
          appVersion: this.version, clientProtocolVersion: serverContract.clientProtocolVersion,
          capabilities: serverContract.capabilities
        })
        this.registrationTimer = setTimeout(() => { if (current()) retryRegister() }, 12000)
      } catch { if (current()) retryRegister() }
    }
    let expiresAt = 0
    // Five minutes before the token runs out, as Firebase refreshes its own; a registration the server does not
    // answer in time falls back to a new connection, as a lapsed one would.
    const scheduleRenewal = (): void => {
      clearTimeout(this.renewTimer)
      // B409-2: the token's end is the server's time; the wait is measured on it.
      const at = expiresAt ? expiresAt - 5 * 60000 : serverNow() + 50 * 60000
      this.renewTimer = setTimeout(() => { void renew() }, Math.max(30000, at - serverNow()))
    }
    const renew = async (): Promise<void> => {
      if (!active() || !socket.connected || this.currentState !== 'ready' || this.renewing) return
      this.events.step?.('renewing')
      const cycle = this.registrationCycle
      this.renewing = true
      this.noteSendable()
      try {
        const idToken = await credentials.idToken(true)
        if (!active() || !socket.connected || cycle !== this.registrationCycle || !this.renewing) return
        expiresAt = tokenExpiry(idToken)
        socket.emit('register', {
          uid: credentials.uid, idToken, sessionId: credentials.sessionId,
          appVersion: this.version, clientProtocolVersion: serverContract.clientProtocolVersion,
          capabilities: serverContract.capabilities
        })
        this.renewTimer = setTimeout(() => { if (active() && cycle === this.registrationCycle && this.renewing) { this.events.step?.('renewal-unanswered'); this.connect(credentials, true) } }, 12000)
      } catch {
        if (active() && cycle === this.registrationCycle && this.renewing) { this.events.step?.('renewal-token-failed'); this.connect(credentials, true) }
      }
    }
    const retryRegister = (): void => {
      if (!active() || !socket.connected || this.currentState !== 'registering') return
      const cycle = this.invalidateRegistration()
      this.registerAttempt += 1
      const delay = registrationDelay(this.registerAttempt)
      this.registrationTimer = setTimeout(() => {
        if (active() && cycle === this.registrationCycle && this.currentState === 'registering') void register()
      }, delay)
    }
    // Which transport carries the connection — a websocket only since B314; the line stays so the log reads as before.
    socket.on('connect', () => {
      if (!active()) return
      this.opening = false
      connectTime(minConnectMs)
      this.events.step?.('transport', socket.io.engine?.transport?.name ?? '')
      const engine = socket.io.engine as unknown as { on?(event: 'packet', heard: () => void): void } | undefined
      engine?.on?.('packet', () => { if (active()) this.heard() })
      socket.io.engine?.once('upgrade', () => { if (active()) this.events.step?.('transport-upgraded', socket.io.engine?.transport?.name ?? '') })
      void register()
    })
    socket.on('disconnect', reason => {
      if (!active()) return
      // B412: nothing Socket.IO kept back goes out on the next connection before it registers (the server answers that
      // UNAUTHORIZED); each such request is the caller's to settle — its answer never comes and it ends unanswered.
      socket.sendBuffer = []
      this.opening = false
      this.endQuiet()
      this.events.step?.('disconnect', String(reason))
      // Its next rest, which Socket.IO takes right after this, begins at 1 s, 2 s, then 4 s.
      this.endHeld()
      socket.io.reconnectionDelay?.(Math.min(outageRetryMs, 1000 * 2 ** Math.min(this.failures++, 2)))
      socket.io.reconnectionDelayMax?.(outageRetryDelay(5))
      this.invalidateRegistration()
      this.transition('offline')
    })
    socket.on('connect_error', error => {
      if (!active()) return
      this.opening = false
      this.failures++
      if (error?.message === 'timeout') connectTime(maxConnectMs)
      // #458: Socket.IO rests after this — 4 s at most when the try did not reach the server, up to 30 s when the server turned it away.
      socket.io.reconnectionDelayMax?.(socketTurnedAway(error) ? 30000 : outageRetryDelay(5))
      this.events.step?.('connect-error', error?.message ?? '')
      this.transition('connecting')
    })
    socket.on('registered', (body: unknown) => {
      if (!active() || (this.currentState !== 'registering' && !this.renewing)) return
      const value = body as Record<string, unknown> | null
      if (!value || value.ok !== true || value.uid !== credentials.uid ||
          value.clientProtocolVersion !== 2 || !Array.isArray(value.capabilities) ||
          !value.capabilities.includes('durable-message-ack') || !value.capabilities.includes('session-bound-registration')) {
        this.events.rejected?.('protocol-unsupported')
        this.stop('rejected')
        return
      }
      const renewed = this.renewing
      this.capabilities = (value.capabilities as unknown[]).filter((item): item is string => typeof item === 'string')
      this.invalidateRegistration()
      this.registerAttempt = 0
      this.events.step?.(renewed ? 'renewed' : 'registered')
      if (!renewed) { this.registeredAt = Date.now(); this.registrations++; this.transition('ready') }
      // Renewed in place, the state stays «ready»: what waited for the moment of the renewal goes now, not when its own wait is up.
      else for (const wake of [...this.waiters]) wake()
      // A socket that registers has the network: anything else still waiting for it goes now.
      if (!renewed) reachability.returned('socket')
      scheduleRenewal()
      // A renewal leaves the socket unregistered for a moment; what the server sent then is read again.
      this.events.needsReconciliation()
    })
    // Telegram retries whatever the server says that is not «this sign-in is gone» (registration-outcome.ts): the
    // token is fetched again and the registration made again, a little later each time. Before registration that
    // is a new `register` on this socket; after it — a renewal refused, or the server's own watch of the account
    // failing and dropping the socket — the connection is made again, which registers again.
    const retryLater = (): void => {
      if (this.currentState === 'registering' && !this.renewing && socket.connected) { retryRegister(); return }
      this.registerAttempt += 1
      const delay = registrationDelay(this.registerAttempt)
      this.stop('connecting')
      const nextGeneration = this.generation
      this.registrationTimer = setTimeout(() => { if (this.generation === nextGeneration) this.connect(credentials, true) }, delay)
    }
    // A5 contract §3-1: the socket's word that the sign-in may be gone is only a reason to ask. Only the server's
    // «session-revoked» ends this connection as rejected (and the account signs out); a confirmed session, or an
    // answer that did not come, registers again with a fresh token, a little later each time.
    const confirmThenRetry = (reason: string): void => {
      this.stop('connecting')
      const nextGeneration = this.generation
      const attempt = this.registerAttempt += 1
      const asked = this.events.confirm ? this.events.confirm() : Promise.resolve('unknown' as const)
      void asked.catch(() => 'unknown' as const).then(answer => {
        if (this.generation !== nextGeneration) return
        this.events.step?.('session-confirm', `${reason}:${answer}`)
        if (answer === 'revoked') { this.events.rejected?.(reason); this.stop('rejected'); return }
        this.registrationTimer = setTimeout(() => { if (this.generation === nextGeneration) this.connect(credentials, true) }, registrationDelay(attempt))
      })
    }
    socket.on('registrationFailed', (body: { reason?: string; error?: string }) => {
      if (!active()) return
      this.events.step?.('registration-failed', `${body?.error ?? ''}:${body?.reason ?? ''}${this.renewing ? ':renewing' : ''}`)
      const outcome = registrationOutcome(body)
      // The server disconnects the namespace after token expiry. Socket.IO does
      // not automatically reconnect a server-disconnected namespace.
      if (outcome === 'renew') {
        this.stop('connecting')
        const nextGeneration = this.generation
        this.registrationTimer = setTimeout(() => {
          if (this.generation === nextGeneration) this.connect(credentials, true)
        }, 2000)
      } else if (outcome === 'retry') retryLater()
      else if (outcome === 'confirm') confirmThenRetry(typeof body?.reason === 'string' ? body.reason : '')
      else {
        // A version this build cannot speak, or a malformed registration: the account is told why and keeps what it
        // kept (auth/controller.ts connectionChanged).
        this.events.rejected?.(typeof body?.reason === 'string' && body.reason ? body.reason : typeof body?.error === 'string' ? body.error : 'authentication-failed')
        this.stop('rejected')
      }
    })
    // #564: a channel that does not name its owner has its own id for them here too (own-channels.ts).
    const own = ownChannels(credentials.uid)
    socket.on('reactionUpdated', (body: unknown) => { if (active() && this.ready) this.events.reactionUpdated?.(own.event(body)) })
    socket.on('newMessage', (body: unknown) => {
      if (!active() || !this.ready) return
      try { this.events.message(incomingMessage(own.event(body))) }
      catch { this.events.needsReconciliation() }
    })
    this.transition('connecting')
    this.opening = true
    socket.connect()
  }

  // #427: this connection, while the server keeps the order of messages that name the one before them (contracts/401-send-after.md; it says so as it
  // registers the connection) and the line is not in doubt. Null: a room's next message waits for the answer, as with a server that does not know it.
  inOrder(): object | null { return this.sendable && !this.doubted && this.capabilities.includes('send-after') ? this.socket : null }

  async send(wire: SendWire, signal: AbortSignal, after?: string): Promise<SendAcknowledgement> {
    if (this.taking || this.lined) await this.turn(signal)
    const socket = this.socket
    const generation = this.generation
    if (signal.aborted || !socket || !socket.connected || !socket.io.engine?.transport?.writable || !this.ready || this.renewing ||
        wire.senderId !== this.credentials?.uid) throw new NotEmitted(tr('연결을 기다리고 있습니다.'))
    // SQLite owns replay. Socket.IO must not silently buffer this across a new
    // connection before that connection has completed application registration.
    const sentAt = Date.now()
    const body = await this.ask(socket, generation, 'sendMessage', after ? { ...wire, after } : wire, signal, tr('전송 결과를 확인해야 합니다.'), true)
    this.unregistered(body)
    const ack = committedSendAck(body, wire)
    // B409-2: the server dated this message as it took it (server-clock.ts).
    if (!ack.alreadyExisted) serverClock.answered(sentAt, Date.now(), ack.createdAt)
    return ack
  }
  // B412: UNAUTHORIZED is the server saying this connection is not registered (talky-server index.js:443) — nothing was
  // applied. The connection registers again with a fresh token, and the request is one that never left: the caller sends
  // it again, by the callable meanwhile (send-fallback.ts). tdesktop's requests likewise wait for the session to be ready
  // and are sent again after it is made anew (mtproto/session_private.cpp tryToSend :576-582 sends nothing without a key; resendAll :2354, called :1384·:1719·:2659).
  private unregistered(body: unknown): void {
    if (typeof body !== 'object' || body === null || (body as { error?: unknown }).error !== 'UNAUTHORIZED') return
    this.events.step?.('unregistered-answer')
    if (this.credentials) this.connect(this.credentials, true)
    throw new NotEmitted(tr('연결을 기다리고 있습니다.'))
  }

  async markRead(chatId: string, readerId: string, target: MessagePosition, signal: AbortSignal): Promise<ReadAcknowledgement> {
    if (this.taking || this.lined) await this.turn(signal)
    const socket = this.socket, generation = this.generation
    if (signal.aborted || !socket?.connected || !socket.io.engine?.transport?.writable || !this.ready || this.renewing ||
        readerId !== this.credentials?.uid) throw new NotEmitted(tr('연결을 기다리고 있습니다.'))
    // Existing contract: the server derives identity and timestamp itself.
    const body = await this.ask(socket, generation, 'markRead', { chatId, messageId: target.id }, signal, tr('저장됐는지 확인하지 못했어요.'))
    this.unregistered(body)
    return committedReadAck(body, chatId, readerId, target)
  }

  // #179 (server plan §3): «played» for a received voice or round video message — the server derives who; its answer is
  // content-read.ts contentReadAnswer's to read. Not sent while unregistered, as markRead.
  async markContentRead(chatId: string, messageId: string, signal: AbortSignal): Promise<unknown> {
    if (this.taking || this.lined) await this.turn(signal)
    const socket = this.socket, generation = this.generation
    if (signal.aborted || !socket?.connected || !socket.io.engine?.transport?.writable || !this.ready || this.renewing) throw new NotEmitted(tr('연결을 기다리고 있습니다.'))
    const body = await this.ask(socket, generation, 'markContentRead', { chatId, messageId }, signal, tr('저장됐는지 확인하지 못했어요.'))
    this.unregistered(body)
    return body
  }

  // Contract §4: reactions go over the socket only while it is registered and the server offers message-reactions.
  get reactionsReady(): boolean { return this.ready && !this.renewing && this.capabilities.includes('message-reactions') }
  // setReaction (contract §2), answered within 15 s; anything short of an answer is for the caller to send again
  // through the callable, which the same clientRevision keeps from applying twice.
  async setReaction(payload: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    if (this.taking || this.lined) await this.turn(signal)
    const socket = this.socket, generation = this.generation
    if (signal.aborted || !socket?.connected || !socket.io.engine?.transport?.writable || !this.reactionsReady) throw new NotEmitted(tr('연결을 기다리고 있습니다.'))
    return this.ask(socket, generation, 'setReaction', payload, signal, tr('반응 결과를 확인해야 합니다.'))
  }
  // #414: an edit goes over the socket the same way, while the server offers it.
  get editsReady(): boolean { return this.ready && !this.renewing && this.capabilities.includes('message-edit') }
  async editMessage(payload: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    if (this.taking || this.lined) await this.turn(signal)
    const socket = this.socket, generation = this.generation
    if (signal.aborted || !socket?.connected || !socket.io.engine?.transport?.writable || !this.editsReady) throw new NotEmitted(tr('연결을 기다리고 있습니다.'))
    return this.ask(socket, generation, 'editMessage', payload, signal, tr('됐는지 확인하지 못했어요. 다시 확인해 주세요.'))
  }
  // One request answered within 15 s. B309: a FLOOD_WAIT answer is never the caller's — the same event with the same
  // payload (the server keeps an id once) goes again after the wait it names (floodWaitDelay), on the same connection;
  // a message waiting so stays on its way, its room's later ones behind it. The connection changing meanwhile, or the
  // caller giving up, ends it as any unanswered request does (for the caller to settle as now).
  // Review 11-23 10:3x (plan-send-priority): a message's send hands the wait back instead (handBack, FloodWaited) — the
  // queue holds that row and the account's next slot, and the other rooms are chosen again, as tdesktop delays only that
  // request (mtproto/mtp_instance.cpp:1625-1634 @42f8a36d4). Reads and reactions still wait here.
  private async ask(socket: Socket, generation: number, event: string, payload: unknown, signal: AbortSignal, unanswered: string, handBack = false): Promise<unknown> {
    for (;;) {
      // B412: a heartbeat that ran out without the socket knowing yet (a clock that jumped, a machine waking) makes
      // Socket.IO keep the request back for the next connection, where it would reach the server before `register`
      // (socket.io-client socket.js emit: isConnected = connected && !engine._hasPingExpired()). It does not leave
      // now; the connection is made again, and the caller goes on as with a request that never left.
      if (pingExpired(socket)) throw new NotEmitted(tr('연결을 기다리고 있습니다.'))
      const pending = socket.volatile.timeout(15000).emitWithAck(event, payload)
      this.watchQuiet(payload); this.asking += 1
      let waiting = true
      const over = (): void => { if (waiting) { waiting = false; this.asking -= 1 } }
      let cancel!: () => void
      const body: unknown = await new Promise((resolve, reject) => {
        cancel = () => reject(new ProtocolFailure(unanswered))
        signal.addEventListener('abort', cancel, { once: true })
        // socket.io-client 4.8 answers an unanswered request with one of two errors: its own 15 s timer
        // (socket.js:306) or the socket closing (`_clearAcks` :487).
        // #427: one answered while another still waits — that one's wait is counted anew from this answer, so a line that dies
        // now is found as quickly as when it carries one request at a time.
        pending.then(value => { over(); if (generation === this.generation) { this.heard(); if (this.asking) this.watchQuiet(null) } resolve(value) }, (error: unknown) => {
          over()
          const text = error instanceof Error ? error.message : ''
          // Only its own time running out leaves the line in doubt; a socket that closed has said so.
          if (text !== 'operation has timed out' && generation === this.generation) this.endQuiet()
          reject(new SocketUnanswered(unanswered, text === 'operation has timed out' ? 'ack-timeout' : text === 'socket has been disconnected' ? 'disconnected' : 'other'))
        })
        if (signal.aborted) cancel()
      }).finally(() => {
        signal.removeEventListener('abort', cancel); over()
        // Given up by its caller, and nothing else waits for an answer: a silent line is nothing to act on.
        if (signal.aborted && !this.asking && generation === this.generation) this.endQuiet()
      })
      if (signal.aborted) throw new ProtocolFailure(tr('연결이 변경되었습니다.'))
      if (generation !== this.generation || socket !== this.socket) throw new SocketUnanswered(tr('연결이 변경되었습니다.'), 'disconnected')
      const wait = floodWaitDelay(body)
      if (wait === null) return body
      this.events.step?.('flood-wait', `${event}:${wait}`)
      if (handBack) throw new FloodWaited(unanswered, wait)
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, wait)
        const stop = (): void => { clearTimeout(timer); reject(new ProtocolFailure(unanswered)) }
        signal.addEventListener('abort', stop, { once: true })
        if (signal.aborted) stop()
      })
      // A FLOOD_WAIT answer applied nothing, so a connection lost meanwhile leaves a request that never went.
      if (generation !== this.generation || socket !== this.socket || !socket.connected || !socket.io.engine?.transport?.writable || !this.ready || this.renewing)
        throw new NotEmitted(tr('연결을 기다리고 있습니다.'))
    }
  }
  suspend(): void { this.stop('suspended') }
  resume(): void {
    const credentials = this.credentials
    if (credentials) this.connect(credentials)
  }
  stop(state: ConnectionState = 'offline'): void {
    this.endHeld()
    this.unsubscribe?.(); this.unsubscribe = null
    this.generation += 1
    this.opening = false
    this.endQuiet()
    this.invalidateRegistration()
    this.socket?.removeAllListeners()
    this.socket?.disconnect()
    this.socket = null
    this.transition(state)
  }
}

// The `exp` a Firebase ID token carries (seconds), as the server reads it with verifyIdToken; 0 when unreadable.
// Engine.IO's own test for a heartbeat that ran out while its timer was held back (engine.io-client socket.js
// _hasPingExpired; it also starts closing the connection). Absent in another version, nothing is held back by it.
export function pingExpired(socket: Pick<Socket, 'io'>): boolean {
  const engine = socket.io.engine as unknown as { _hasPingExpired?: () => boolean } | undefined
  return typeof engine?._hasPingExpired === 'function' ? engine._hasPingExpired() : false
}
export function tokenExpiry(idToken: string): number {
  try {
    const payload = idToken.split('.')[1]
    if (!payload) return 0
    const exp = (JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { exp?: unknown }).exp
    return typeof exp === 'number' && Number.isFinite(exp) && exp > 0 ? exp * 1000 : 0
  } catch { return 0 }
}
