// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import type { FirestoreDocument } from '../network/firestore-values'
import type { MediaResource } from './media-document'
import { comparePosition, withinCutoff, type MessagePosition } from '../../shared/model'
import { photoSizePath, type PhotoSizeName } from '../../shared/photo-sizes'

// Review 12-02 15:3x ① (P3 ③, plan reports/desktop/2026-12-02-plan-p3-deleted-message-cache.md): a message gone from the
// room takes its pictures out of this device's cache, as tdesktop's Data::Session does. Every destroyed item's static
// photos are scheduled (notifyItemsAboutToBeDestroyed → schedulePhotoCacheClear, data/data_session.cpp:2406-2434); the
// queue runs once (SingleQueuedInvokation _clearPhotoCacheDelayed, :333), and a photo no other item still points to
// (photoHasItemReferences, :2464-2467) loses every size's cache key and its load (clearPhotoCache :2469-2473 →
// PhotoData::clearLocalCache, data_photo.cpp:208-222). A document — video, file, voice, sticker — keeps its cache, as there
// (only an expired one is cleared, HistoryItem::clearMediaAsExpired, history_item.cpp:3047-3060).

// The rows that left a room's newest page because they are gone, not because newer ones pushed them out at its old end:
// with the page full, only those newer than its oldest row now; with it not full, every one. A row both deleted and
// pushed out cannot be told apart and is left (its cache stays, as before).
export function goneFromLatest(before: readonly FirestoreDocument[], after: ReadonlyMap<string, FirestoreDocument>, limit: number,
  position: (doc: FirestoreDocument) => MessagePosition): FirestoreDocument[] {
  const left = before.filter(doc => !after.has(doc.name))
  if (!left.length || after.size < limit) return left
  const oldest = [...after.values()].map(position).reduce((low, at) => comparePosition(at, low) < 0 ? at : low)
  return left.filter(doc => comparePosition(position(doc), oldest) > 0)
}

// Review 12-02 15:3x ③: a history clear (tdesktop History::clearUpTill, history/history.cpp:4518-4540 — every item before
// the new first one destroyed after notifyItemsAboutToBeDestroyed, the boundary one's photos scheduled at :4526): the rows
// at or before the new boundary are cleared — the time only, as the server deletes createdAt <= boundary (withinCutoff) —
// and the rest still point to what they show.
export function splitAtCutoff(docs: Iterable<FirestoreDocument>, cutoff: MessagePosition | null | undefined,
  position: (doc: FirestoreDocument) => MessagePosition): { cleared: FirestoreDocument[]; left: FirestoreDocument[] } {
  const cleared: FirestoreDocument[] = [], left: FirestoreDocument[] = []
  for (const doc of docs) (cutoff && withinCutoff(position(doc), cutoff) ? cleared : left).push(doc)
  return { cleared, left }
}

// A message's own photos and the server copies this device may keep of them (photo-sizes.ts) — not an object another
// room's message owns (B585 `shared`, a forward's), as tdesktop keeps a photo another item points to.
const sizes: readonly PhotoSizeName[] = ['m', 'x']
export function photoCachePaths(resources: readonly MediaResource[]): string[] {
  return resources.flatMap(resource => {
    if (resource.summary.kind !== 'image' || !resource.path || (resource.shared && !resource.ownRoom)) return []
    const path = resource.path
    return [path, ...sizes.flatMap(size => photoSizePath(path, size) ?? [])]
  })
}

export interface GonePhotos { messageId: string; paths: string[] }
interface Queued { chatId: string; gone: GonePhotos[]; inUse: (path: string) => boolean }
const perCall = 256

// The queue: what this turn schedules is cleared once, on the next turn — the pictures held for each message let go
// (and their loads stopped), then each path no row still shown points to leaves the disk cache, at most 256 a call
// (MediaCache.delete's bound).
export class DeletedPhotoCache {
  private queued: Queued[] = []
  private armed = false
  private closed = false
  constructor(private readonly cache: { delete(paths: string[]): void },
    private readonly previews: { forgetMessage(chatId: string, messageId: string): void },
    private readonly later: (run: () => void) => void = run => { setImmediate(run) }) {}

  schedule(chatId: string, gone: GonePhotos[], inUse: (path: string) => boolean): void {
    if (this.closed || !gone.length) return
    this.queued.push({ chatId, gone, inUse })
    if (this.armed) return
    this.armed = true
    this.later(() => this.run())
  }
  private run(): void {
    this.armed = false
    if (this.closed) return
    const queued = this.queued
    this.queued = []
    const paths = new Set<string>()
    for (const { chatId, gone, inUse } of queued) {
      for (const { messageId, paths: own } of gone) {
        this.previews.forgetMessage(chatId, messageId)
        for (const path of own) if (!inUse(path)) paths.add(path)
      }
    }
    const list = [...paths]
    for (let at = 0; at < list.length; at += perCall) this.cache.delete(list.slice(at, at + perCall))
  }
  close(): void { this.closed = true; this.queued = [] }
}
