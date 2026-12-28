// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
// «The connection is back: try now.» Telegram Desktop restarts every MTP session the moment the system says the
// network is available again (mtproto/mtp_instance.cpp: _networkReachability->availableChanges() → restart()), and a
// restart forgets the wait it was in (session_private.cpp SessionPrivate::restartNow: _retryTimeout = 1, the retry
// timer cancelled). Whatever the session had not delivered then goes on the new connection at once.
//
// Morse has more than one connection — the socket, a gRPC channel per Firestore reader, HTTPS requests — so the
// network counts as back when any of them says so:
// - the system reports it is online again (main/index.ts polls Electron's net.isOnline),
// - a socket registers,
// - a request reaches the server after requests had failed without leaving (reached after lost).
// Then every queue forgets its wait and goes, Firestore channels stuck in their reconnect wait are made anew,
// sockets still reconnecting reconnect now, and saved accounts waiting to restore restore now.
export type Returned = (reason: string) => void

export class Reachability {
  private lostSince = 0
  private readonly listeners = new Set<Returned>()
  // Decide-86b C1: told when `down` changes, so the window says it at once.
  private readonly watchers = new Set<() => void>()
  // A request that never left this device: the network may be gone.
  lost(): void { if (!this.lostSince) { this.lostSince = Date.now(); this.changed() } }
  // A request the server answered, or a connection that was made. It says the network is back only when requests
  // had been failing to leave.
  reached(reason: string): void {
    if (!this.lostSince) return
    this.lostSince = 0
    this.changed()
    this.emit(reason)
  }
  // The system or a socket says the connection is there: always a reason to try now.
  returned(reason: string): void {
    const was = this.lostSince
    this.lostSince = 0
    if (was) this.changed()
    this.emit(reason)
  }
  watch(listener: () => void): () => void {
    this.watchers.add(listener)
    return () => { this.watchers.delete(listener) }
  }
  private changed(): void {
    for (const listener of [...this.watchers]) {
      try { listener() } catch { /* a listener's failure stays its own */ }
    }
  }
  get down(): boolean { return this.lostSince !== 0 }
  subscribe(listener: Returned): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private emit(reason: string): void {
    for (const listener of [...this.listeners]) {
      try { listener(reason) } catch { /* one listener's failure does not keep the others from trying */ }
    }
  }
}

// One network for the whole app, as Telegram has one base::NetworkReachability.
export const reachability = new Reachability()

// Whether the system says there is a network, and since when (A15: the socket's five seconds count only while it does).
// Until the first reading the network is taken to be there, as the app starts with requests going out.
export class SystemNetwork {
  private state = true
  private since: number
  private readonly waiters = new Set<() => void>()
  // Decide-86b C1: told when the system's word changes either way.
  private readonly watchers = new Set<() => void>()
  constructor(private readonly now: () => number = Date.now) { this.since = now() }
  get online(): boolean { return this.state }
  // The moment the network last came back (or this reading began).
  get onlineSince(): number { return this.since }
  set(online: boolean): void {
    if (online === this.state) return
    this.state = online
    for (const listener of [...this.watchers]) {
      try { listener() } catch { /* a listener's failure stays its own */ }
    }
    if (!online) return
    this.since = this.now()
    for (const wake of [...this.waiters]) wake()
  }
  watch(listener: () => void): () => void {
    this.watchers.add(listener)
    return () => { this.watchers.delete(listener) }
  }
  // Resolves once the network is there, or when the signal ends.
  whenOnline(signal: AbortSignal): Promise<void> {
    if (this.state || signal.aborted) return Promise.resolve()
    return new Promise(resolve => {
      const done = (): void => { this.waiters.delete(done); signal.removeEventListener('abort', done); resolve() }
      this.waiters.add(done); signal.addEventListener('abort', done, { once: true })
    })
  }
}
export const systemNetwork = new SystemNetwork()

// The system's own word (base::NetworkReachability::availableChanges): Electron gives the main process no event for
// it, so Chromium's state (net.isOnline) is read every two seconds, and offline turning online is a return.
export function watchSystemOnline(isOnline: () => boolean, returned: () => void, every = 2000, network: SystemNetwork = systemNetwork): () => void {
  let online = isOnline()
  network.set(online)
  const timer = setInterval(() => {
    const now = isOnline()
    network.set(now)
    if (now && !online) returned()
    online = now
  }, every)
  timer.unref?.()
  return () => clearInterval(timer)
}
