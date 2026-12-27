// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { compareReadTime, type FirestoreReader, type WatchReadTime } from '../network/firestore-rpc'
import { ReadFailure, type FirestoreDocument } from '../network/firestore-values'
import { recordHistoryStep } from '../platform/history-diagnostics'

// Plan 2026-11-15-inquiry-older-pages S0: the older rows' document watches, moved out of history-reader.ts as they were
// so a chat's history and an inquiry room's (inquiry-history.ts) keep their older rows live by the same rule.

// B546: one document watch over older rows. `names` is what it listens to; `owned` the rows it still answers for. An open
// (not sealed) group takes in the rows that leave the live page until it holds a page.
interface RowGroup { names: string[]; owned: Set<string>; sealed: boolean; alive: boolean; stop(): void }

// What a window lends its row groups: the rows it holds, the read times known for them, and what it does with a change.
export interface RowGroupHost {
  readonly reader: FirestoreReader
  readonly signal: AbortSignal
  readonly pageSize: number
  rows(): Map<string, FirestoreDocument>
  readTime(doc: FirestoreDocument): WatchReadTime | undefined
  stamp(docs: Iterable<FirestoreDocument>, readTime: WatchReadTime | undefined): void
  // The window is still open and not failed.
  active(): boolean
  publish(): void
  fail(error: ReadFailure): void
  // Review 12-02 15:3x ①: the rows whose documents a watch found gone (deleted), before they leave (deleted-photo-cache.ts).
  gone?(docs: FirestoreDocument[]): void
}

// B546: the older rows' document watches, each over the names it was started with; `owner` says which group answers
// for a row. A group that no row is left to stays until none is, and one row is never answered for by two.
export class RowGroups {
  private groups: RowGroup[] = []
  private owner = new Map<string, RowGroup>()
  constructor(private readonly host: RowGroupHost) {}
  stop(): void {
    const groups = this.groups
    this.groups = []; this.owner.clear()
    for (const group of groups) { group.alive = false; group.stop() }
  }
  // B546 (inbox B546, reports/desktop/2026-11-04-b546-plan.md): the older rows stay live as they were, but a change to
  // which rows the window holds only starts watches for the rows no group has and ends the groups no row is left to.
  // Before, every change ended them all and read every older row again — up to 320 documents for each page read while
  // scrolling, and for each new message while older pages were held. tdesktop keeps no watch per message at all
  // (edits and deletions come with the account's updates, api_updates.cpp:1462-1464, :1906-1910); here a document
  // watch is the only way an older row hears of its edit or deletion, so every held row keeps one.
  observe(wanted: Set<string>): void {
    const pageSize = this.host.pageSize
    for (const [name, group] of this.owner) if (!wanted.has(name)) { this.owner.delete(name); group.owned.delete(name) }
    for (const group of this.groups.filter(group => !group.owned.size)) this.endGroup(group)
    const fresh = [...wanted].filter(name => !this.owner.has(name)).sort()
    if (!fresh.length) return
    // Rows that leave the live page one by one (a new message below) join the one open group until it holds a page, so a
    // message costs at most that group's documents read again, not every older row.
    const open = this.groups.find(group => !group.sealed)
    if (open && open.owned.size + fresh.length <= pageSize) {
      const names = [...open.owned, ...fresh].sort()
      this.endGroup(open)
      this.startGroup(names, names.length >= pageSize)
    } else {
      if (open) open.sealed = true
      for (let offset = 0; offset < fresh.length; offset += pageSize) {
        const names = fresh.slice(offset, offset + pageSize)
        this.startGroup(names, names.length >= pageSize)
      }
    }
    // The ledger must answer for every held older row exactly once; if it does not, start over the way it always did.
    if ([...wanted].some(name => !this.owner.get(name)?.owned.has(name)) || this.owner.size !== wanted.size) {
      recordHistoryStep('rows-regrouped')
      this.stop()
      const names = [...wanted].sort()
      for (let offset = 0; offset < names.length; offset += pageSize) this.startGroup(names.slice(offset, offset + pageSize), true)
    }
  }
  private endGroup(group: RowGroup): void {
    group.alive = false; group.stop()
    this.groups = this.groups.filter(item => item !== group)
    for (const name of group.owned) if (this.owner.get(name) === group) this.owner.delete(name)
  }
  // Small document targets keep loaded older rows live without an unbounded history query. Their absence at CURRENT is
  // authority for this exact set — for the rows this group still answers for; a row the window let go is left alone.
  private startGroup(names: string[], sealed: boolean): void {
    const host = this.host
    const group: RowGroup = { names, owned: new Set(names), sealed, alive: true, stop: () => {} }
    this.groups.push(group)
    for (const name of names) this.owner.set(name, group)
    let current = false
    // B546 ②: rows that all came with a read time listen from the oldest of them, starting from what they hold.
    const held = names.map(name => host.rows().get(name))
    const times = held.map(doc => doc ? host.readTime(doc) : undefined)
    const from = times.every(time => time) ? (times as WatchReadTime[]).reduce((oldest, time) => compareReadTime(time, oldest) < 0 ? time : oldest) : null
    group.stop = host.reader.watch({ documents: { documents: names } }, host.signal, {
      snapshot: (entries, readTime) => {
        if (!host.active() || !group.alive) return
        current = true
        host.stamp(entries.values(), readTime)
        const rows = host.rows(), removed: FirestoreDocument[] = []
        for (const name of names) {
          if (!group.owned.has(name)) continue
          if (entries.has(name)) rows.set(name, entries.get(name)!)
          else { const gone = rows.get(name); rows.delete(name); if (gone) removed.push(gone) }
        }
        host.publish()
        if (removed.length) host.gone?.(removed)
      },
      // A stream renewal or network retry re-reads the same documents; the rows stay until then.
      reconnecting: () => { if (host.active() && group.alive && current) recordHistoryStep('rows-reconnecting') },
      readTimeRefused: reason => { if (host.active() && group.alive) recordHistoryStep('rows-readtime-refused', reason.code) },
      state: (state, error) => {
        if (host.active() && group.alive &&
            (state === 'error' || error || (state === 'loading' && current))) { recordHistoryStep('rows-failed', `${state}:${error?.code ?? ''}`); host.fail(error ?? new ReadFailure('network')) }
      },
    }, names.length, undefined, from ? { readTime: from, documents: new Map(held.map(doc => [doc!.name, doc!])) } : undefined)
  }
}
