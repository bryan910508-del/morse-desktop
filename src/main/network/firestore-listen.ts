import { status, type ClientDuplexStream } from '@grpc/grpc-js'
import { database, document, ReadFailure, type FirestoreDocument, type WireObject } from './firestore-values'
import { object } from '../../shared/validation'
import { recordWatch } from '../platform/connection-diagnostics'
import { reachability } from './reachability'
import { broke, connectTimedOut, held, outageRetryDelay, unreached } from './outage-retry'
import { readTimeOf, type ListenControl, type WatchEvents, type WatchResumeToken } from './firestore-rpc'

// What a FirestoreReader lends the targets of one Listen stream: its channel and sign-in, and its rest, wake-up and
// close (FirestoreReader.listenTargets).
export interface ListenHost {
  bounded(signal: AbortSignal): AbortSignal
  // answered: the stream's first message came (FirestoreReader.follow); came: one came.
  open(signal: AbortSignal, force: boolean): Promise<{ stream: ClientDuplexStream<WireObject, WireObject>; renewAfter: number; answered?: () => void; came?: () => void }>
  closed(): boolean
  resting(): boolean
  register(control: ListenControl): () => void
  waitFor(wake: () => void): () => void
  connecting(gaveUp: () => void): () => void
  failure(error: unknown): ReadFailure
  observe(error: unknown): void
  where(): string
  // #564: a document as the account reads it (own-channels.ts), and one it holds read so again.
  document?(raw: unknown): FirestoreDocument
  mine?(doc: FirestoreDocument): FirestoreDocument
}
// What the stream has asked of the server since it began: targets listened from nothing and from a resume token,
// documents received (each one a read), and targets the server refused.
export interface ListenTally { fresh: number; resumed: number; documents: number; refused: number }

interface Target {
  wire: WireObject
  events: WatchEvents
  maxDocuments: number
  maxBytes: number
  // The wire id of its present listen: a new one each time it is listened, so that a late message for an earlier
  // listen of it (one the server has not yet answered the removal of) finds nothing.
  id: number
  sent: boolean
  received: Map<string, FirestoreDocument>
  sizes: Map<string, number>
  bytes: number
  current: boolean
  dirty: boolean
  everCurrent: boolean
  // The token of its last consistent snapshot: the stream listening again starts this target from there, with the
  // documents that snapshot had, and Firestore sends only what changed since.
  token?: WatchResumeToken
  timeout?: ReturnType<typeof setTimeout>
  retry?: ReturnType<typeof setTimeout>
  attempt: number
  unwait?: () => void
}

// What a target resumes from: the token of its last consistent snapshot and the documents that snapshot had (a room's
// kept page, B87) — Firestore then sends only what changed since.
export interface ListenResume { token: WatchResumeToken; documents: ReadonlyMap<string, FirestoreDocument> }
// keepOpen (#294 first open): the stream stays open with no target — opened before the first one (warm) and kept when
// the last one leaves — so the next target is added to a stream the server has already started (≈0.35 s to its first
// documents) instead of a new one (≈1.7 s, reports/desktop/2026-12-14-first-open-ms). firebase-js-sdk keeps its idle
// Listen stream too (PersistentStream idle close); tdesktop asks over its one connection (history_widget.cpp:4988-).
// Empty, it is not retried when it ends: the next target opens it again.
export interface ListenOptions { keepOpen?: boolean }

const terminal = ['permission', 'index', 'data']
const backoff = (attempt: number): number => Math.min(30000, 1000 * 2 ** Math.min(attempt, 5)) * (0.8 + Math.random() * 0.4)

// B277 ②: many targets over one Listen stream, as Firestore's own clients carry every listener of a database on one
// (firebase-js-sdk PersistentListenStream: watchTarget/unwatchTarget, WatchChangeAggregator per target). Each target is
// added and removed on its own and keeps its own documents, consistency and resume token; the server refusing one of
// them (targetChange REMOVE with a cause) ends that one only. The stream itself retries, renews before its sign-in
// expires and rests while its reader is paused, as FirestoreReader.watch does; listening again, each target resumes
// from its last consistent snapshot.
export class ListenTargets {
  private readonly local = new AbortController()
  private readonly signal: AbortSignal
  private readonly targets = new Set<Target>()
  private readonly byId = new Map<number, Target>()
  private ids = 0
  private stream: ClientDuplexStream<WireObject, WireObject> | null = null
  private generation = 0
  private attempt = 0
  // Tries in a row that did not reach the server (#458): their rest is at most 4 s, the server's own refusals' up to 30 s.
  private outage = 0
  // When this stream became current (0: not yet): the two counts end once it held so (outage-retry.ts held).
  private since = 0
  private connected: () => void = () => {}
  private force = false
  // The log says it went: the next current one says it is back.
  private lost = false
  private held = false
  // A stream being opened (host.open): a target added meanwhile is written once it is open, not by a new run.
  private opening = false
  private retry: ReturnType<typeof setTimeout> | undefined
  private renewal: ReturnType<typeof setTimeout> | undefined
  private unwait: (() => void) | undefined
  private readonly unregister: () => void
  readonly tally: ListenTally = { fresh: 0, resumed: 0, documents: 0, refused: 0 }

  constructor(private readonly host: ListenHost, signal: AbortSignal, private readonly options: ListenOptions = {}) {
    this.signal = host.bounded(AbortSignal.any([signal, this.local.signal]))
    this.unregister = host.register({ hold: () => this.hold(), release: () => this.release(), later: () => {}, on: () => this.stream, again: () => this.reread(),
      renew: () => { if (!this.stream || this.held) return false; void this.run(true); return true } })
    this.signal.addEventListener('abort', () => this.stop(), { once: true })
  }

  // Listens to one target until the returned function is called. Its events are a watch's (FirestoreReader.watch).
  // resume: start from a kept snapshot — its documents are the target's, it shows as reconnecting rather than loading
  // (as a resumed watch does), and the server is asked only for what changed since its token.
  add(wire: WireObject, events: WatchEvents, maxDocuments: number, maxBytes = 32 * 1024 * 1024, resume?: ListenResume): () => void {
    if (this.signal.aborted || this.host.closed()) return () => {}
    const target: Target = { wire, events, maxDocuments, maxBytes, id: 0, sent: false, received: new Map(), sizes: new Map(), bytes: 0, current: false, dirty: true, everCurrent: false, attempt: 0 }
    if (resume) {
      target.token = resume.token; target.everCurrent = true
      for (const [name, kept] of resume.documents) { const item = this.host.mine?.(kept) ?? kept, bytes = JSON.stringify(item).length; target.received.set(name, item); target.sizes.set(name, bytes); target.bytes += bytes }
    }
    this.targets.add(target)
    if (this.stream) this.send(target, true)
    else {
      this.relisten(target)
      if (!this.held && this.retry === undefined && !this.opening) void this.run()
    }
    return () => this.remove(target)
  }

  // keepOpen: opens the stream before any target, so the first one is added to a stream already started.
  warm(): void {
    if (!this.options.keepOpen || this.signal.aborted || this.host.closed() || this.stream || this.opening || this.held || this.retry !== undefined) return
    void this.run()
  }

  get size(): number { return this.targets.size }

  // What is held read once more as the account reads it: it was told a moment ago which channels are its own.
  private reread(): void {
    for (const target of [...this.targets]) {
      let changed = false
      for (const [name, item] of target.received) { const mine = this.host.mine?.(item) ?? item; if (mine !== item) { target.received.set(name, mine); changed = true } }
      if (!changed || !target.current || target.dirty) continue
      try { target.events.snapshot(new Map(target.received)) } catch (error) { this.fail(target, error instanceof ReadFailure ? error : new ReadFailure('data')) }
    }
  }

  close(): void { this.local.abort() }

  private remove(target: Target): void {
    if (!this.targets.delete(target)) return
    this.drop(target)
    if (this.stream && target.sent) this.stream.write({ database, removeTarget: target.id })
    // Nothing left to listen to: the stream closes, and the next target opens it again — unless it is kept open.
    if (!this.targets.size && !this.options.keepOpen) { this.cancelRetry(); this.stopCycle() }
  }

  private drop(target: Target): void {
    this.byId.delete(target.id)
    clearTimeout(target.timeout); clearTimeout(target.retry); target.retry = undefined
    target.unwait?.(); target.unwait = undefined
  }

  private stop(): void {
    this.cancelRetry(); this.stopCycle()
    for (const target of this.targets) this.drop(target)
    this.targets.clear()
    this.unregister()
  }

  private hold(): void { this.held = true; this.cancelRetry(); this.stopCycle() }

  private release(): void { if (!this.held) return; this.held = false; this.attempt = 0; this.outage = 0; void this.run() }

  private cancelRetry(): void {
    clearTimeout(this.retry); this.retry = undefined
    this.unwait?.(); this.unwait = undefined
  }

  private stopCycle(): void {
    this.generation++
    if (held(this.since)) { this.attempt = 0; this.outage = 0 }
    this.since = 0
    this.opening = false
    clearTimeout(this.renewal); this.connected()
    this.stream?.cancel(); this.stream = null
    for (const target of this.targets) {
      this.byId.delete(target.id); target.sent = false
      clearTimeout(target.timeout); clearTimeout(target.retry); target.retry = undefined
      target.unwait?.(); target.unwait = undefined
    }
  }

  private relisten(target: Target, reason?: ReadFailure): void {
    if (target.everCurrent && target.events.reconnecting) target.events.reconnecting(reason)
    else target.events.state('loading', reason)
  }

  // Writes the target to the live stream under a new id, from its resume token when it has one.
  private send(target: Target, tell: boolean): void {
    if (!this.stream) return
    if (tell) this.relisten(target)
    this.byId.delete(target.id)
    target.id = ++this.ids
    this.byId.set(target.id, target)
    target.sent = true; target.current = false; target.dirty = true
    if (!target.token) { target.received.clear(); target.sizes.clear(); target.bytes = 0 }
    if (target.token) this.tally.resumed++; else this.tally.fresh++
    this.arm(target)
    this.stream.write({ database, addTarget: { ...target.wire, targetId: target.id, ...(target.token ? { resumeToken: target.token } : {}) } })
  }

  // A target the server does not make current within 45 s means the stream is not being answered: the stream listens
  // again (FirestoreReader.watch's own wait).
  private arm(target: Target): void {
    clearTimeout(target.timeout)
    target.timeout = setTimeout(() => this.end(new ReadFailure('network')), 45000)
  }

  // The target's own end: the server refused it, or what it holds broke its bounds. The other targets go on.
  private fail(target: Target, reason: ReadFailure): void {
    if (!this.targets.delete(target)) return
    if (this.stream && target.sent) this.stream.write({ database, removeTarget: target.id })
    this.drop(target)
    if (reason.code === 'permission') this.tally.refused++
    target.events.state('error', reason)
    if (!this.targets.size && !this.options.keepOpen) { this.cancelRetry(); this.stopCycle() }
  }

  // The target listens again from nothing: its count disagreed with the server's (existence filter), or the server
  // removed it for a reason that may pass.
  private again(target: Target, reason: ReadFailure | undefined, wait: number): void {
    if (this.stream && target.sent) this.stream.write({ database, removeTarget: target.id })
    this.byId.delete(target.id); target.sent = false
    clearTimeout(target.timeout)
    target.token = undefined
    target.received.clear(); target.sizes.clear(); target.bytes = 0
    this.relisten(target, reason)
    if (!wait) { this.send(target, false); return }
    const cycle = this.generation
    const go = (): void => {
      target.unwait?.(); target.unwait = undefined; clearTimeout(target.retry); target.retry = undefined
      if (cycle === this.generation && this.targets.has(target)) this.send(target, false)
    }
    target.unwait = this.host.waitFor(go)
    target.retry = setTimeout(go, wait)
  }

  // planned: the stream is changed on purpose, for its sign-in's end or its line's. A target with a consistent snapshot goes on from it
  // and its watcher is told nothing, as in FirestoreReader.watch; if the new stream fails, that is told (ended).
  private async run(planned = false): Promise<void> {
    if (this.signal.aborted || this.host.closed() || (!this.targets.size && !this.options.keepOpen)) return
    if (this.host.resting()) { this.hold(); return }
    this.cancelRetry()
    this.stopCycle()
    const cycle = this.generation
    const active = (): boolean => !this.signal.aborted && cycle === this.generation && !this.host.closed()
    let ended = false
    const end = (error: unknown): void => {
      if (!active() || ended) return
      ended = true
      this.ended(error)
    }
    this.end = end
    try {
      for (const target of this.targets) if (!planned || !target.everCurrent || !target.token) this.relisten(target)
      this.opening = true
      let opened: Awaited<ReturnType<ListenHost['open']>>
      try { opened = await this.host.open(this.signal, this.force) } finally { if (cycle === this.generation) this.opening = false }
      const { stream, renewAfter, answered, came } = opened
      if (!active()) { stream.cancel(); return }
      this.stream = stream
      this.connected = this.host.connecting(() => end(new ReadFailure('network', connectTimedOut)))
      this.renewal = setTimeout(() => { void this.run(true) }, renewAfter)
      let heard = false
      stream.on('data', (raw: WireObject) => { came?.(); if (active() && !ended) { if (!heard) { heard = true; this.connected(); answered?.() } try { this.data(raw) } catch (error) { end(error instanceof ReadFailure ? error : new ReadFailure('data')) } } })
      stream.on('error', end)
      stream.on('end', () => end(new ReadFailure('network')))
      for (const target of [...this.targets]) this.send(target, false)
    } catch (error) { end(error) }
  }

  // Replaced by each run with the end of that run's stream.
  private end: (error: unknown) => void = () => {}

  private ended(error: unknown): void {
    const reason = this.host.failure(error)
    if ((error as { code?: number } | null)?.code === status.UNAUTHENTICATED && !this.force) this.force = true
    else if (terminal.includes(reason.code)) {
      // The stream itself is refused (its sign-in, not one target): every target ends.
      this.stopCycle()
      for (const target of [...this.targets]) this.fail(target, reason)
      return
    }
    const again = held(this.since) && broke(error)
    this.stopCycle()
    for (const target of this.targets) this.relisten(target, reason)
    // An empty stream (keepOpen) is not retried: the next target opens it again.
    if (this.signal.aborted || this.host.closed() || !this.targets.size) return
    const wait = again ? 0 : unreached(error) ? outageRetryDelay(this.outage++) : backoff(this.attempt++)
    recordWatch(error, wait, this.host.where()); this.lost = true
    this.host.observe(error)
    const wake = (): void => { this.cancelRetry(); this.attempt = 0; this.outage = 0; void this.run() }
    this.unwait = this.host.waitFor(wake)
    this.retry = setTimeout(() => { this.unwait?.(); this.unwait = undefined; this.retry = undefined; void this.run() }, wait)
  }

  // The targets a message names under their present ids; an id of an earlier listen names nothing.
  private listed(ids: unknown): Target[] {
    return (Array.isArray(ids) ? ids : []).flatMap(id => { const target = this.byId.get(Number(id)); return target ? [target] : [] })
  }

  // As `listed`, but a message that names none applies to every target on the stream (Firestore TargetChange.target_ids).
  private affected(ids: unknown): Target[] {
    return Array.isArray(ids) && ids.length ? this.listed(ids) : [...this.targets].filter(target => target.sent)
  }

  private take(target: Target, item: FirestoreDocument): void {
    const bytes = JSON.stringify(item).length
    target.bytes += bytes - (target.sizes.get(item.name) ?? 0)
    target.received.set(item.name, item); target.sizes.set(item.name, bytes); target.dirty = true
    if (target.bytes > target.maxBytes) this.fail(target, new ReadFailure('data'))
  }

  private leave(target: Target, name: string): void {
    if (!target.received.has(name)) return
    target.bytes -= target.sizes.get(name) ?? 0
    target.received.delete(name); target.sizes.delete(name); target.dirty = true
  }

  private data(raw: WireObject): void {
    if (raw.documentChange) {
      const change = object(raw.documentChange)
      const into = this.listed(change.targetIds)
      let item: FirestoreDocument
      try { item = (this.host.document ?? document)(change.document) } catch { for (const target of into) this.fail(target, new ReadFailure('data')); return }
      if (into.length) this.tally.documents++
      for (const target of into) this.take(target, item)
      for (const target of this.listed(change.removedTargetIds)) this.leave(target, item.name)
    } else if (raw.documentDelete || raw.documentRemove) {
      const change = object(raw.documentDelete ?? raw.documentRemove)
      if (typeof change.document !== 'string') throw new ReadFailure('data')
      for (const target of this.affected(change.removedTargetIds)) this.leave(target, change.document)
    } else if (raw.filter) {
      const filter = object(raw.filter)
      const target = this.byId.get(Number(filter.targetId))
      if (target && Number(filter.count ?? 0) !== target.received.size) this.again(target, new ReadFailure('network'), 0)
    } else if (raw.targetChange) {
      const change = object(raw.targetChange)
      const type = change.targetChangeType ?? 'NO_CHANGE'
      const ids = Array.isArray(change.targetIds) ? change.targetIds : []
      if (type === 'REMOVE') {
        // A removal the client asked for is answered under an id no target has any more. One the client did not ask
        // for is the server ending that target.
        for (const target of this.listed(ids)) {
          const reason = change.cause ? this.host.failure(change.cause) : new ReadFailure('permission')
          if (terminal.includes(reason.code)) { this.byId.delete(target.id); target.sent = false; this.fail(target, reason) }
          else { target.sent = false; this.again(target, reason, backoff(target.attempt++)) }
        }
        return
      }
      const targets = this.affected(ids)
      for (const target of targets) {
        if (type === 'RESET') {
          target.current = false; target.received.clear(); target.sizes.clear(); target.bytes = 0; target.dirty = true
          this.arm(target)
          this.relisten(target)
        }
        if (type === 'CURRENT') target.current = true
      }
      // Publish only at a server snapshot boundary, never midway through a batch of removals/additions or before a
      // fresh target is current.
      if (change.readTime) for (const target of targets) if (target.current && this.targets.has(target) && target.sent) this.publish(target, change.resumeToken as WatchResumeToken | undefined, change.readTime)
    }
  }

  private publish(target: Target, token: WatchResumeToken | undefined, readTime?: unknown): void {
    clearTimeout(target.timeout)
    // An added row may arrive before the matching removal from a limited query. Cardinality applies to a consistent
    // boundary.
    if (target.received.size > target.maxDocuments) { this.fail(target, new ReadFailure('data')); return }
    // The snapshot's read time, as FirestoreReader.watch gives it: a room's rows are stamped with it (history-reader stamp).
    // A watcher that cannot take its rows ends alone, as it did with a stream of its own.
    if (target.dirty) {
      target.dirty = false
      try { target.events.snapshot(new Map(target.received), readTimeOf(readTime) ?? undefined) } catch (error) { this.fail(target, error instanceof ReadFailure ? error : new ReadFailure('data')); return }
    }
    if (!this.targets.has(target)) return
    if (this.lost) recordWatch(null, undefined, this.host.where())
    this.lost = false
    reachability.reached('firestore')
    this.since ||= Date.now(); this.force = false
    target.attempt = 0; target.everCurrent = true
    target.events.state('ready')
    if (token && this.targets.has(target)) { target.token = token; target.events.resumeToken?.(token) }
  }
}
