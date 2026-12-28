import type { FirestoreDocument } from '../network/firestore-values'
import type { FirestoreReader } from '../network/firestore-rpc'

// Decide-73 A1 · Decide-76 C5 (tdesktop ParticipantsBoxController loadMoreRows, data_replies_list.cpp:584-601; iOS ChannelService.swift:745, :1406-1413 show
// 100): of a list past 100, the first ones by the server's own order (document name) stay live up to the last one the list has reached, and «더 보기» reads
// the next page after it, once; a short page ends the list.
export const liveLimit = 100, morePage = 80
export class LivePages {
  private extra = new Map<string, FirestoreDocument>()
  private live = new Map<string, FirestoreDocument>()
  private cursor: string | null = null
  private ended = true
  private paging = false
  private parent = ''
  private left = 0
  constructor(private readonly collectionId: string) {}
  // The pages read are kept while the same list is opened again at once: each comment changes its post's count, and the pane follows it.
  open(parent: string): void { if (parent !== this.parent || Date.now() - this.left > 10000) this.clear(); this.parent = parent }
  leave(): void { this.left = Date.now() }
  rows(live: Map<string, FirestoreDocument>): Map<string, FirestoreDocument> {
    const names = [...live.keys()].sort(), last = names[names.length - 1]
    if (live.size <= liveLimit) { this.extra.clear(); this.live.clear(); this.cursor = null; this.ended = true; return new Map(live) }
    if (this.cursor === null) { this.cursor = names[liveLimit - 1]!; this.ended = false }
    const reached = this.cursor
    // One pushed past the live ones by a new one before it is still there.
    for (const [name, doc] of this.live) if (name > last! && name <= reached && !this.extra.has(name)) this.extra.set(name, doc)
    this.live = new Map(live)
    return new Map([...names.filter(name => name <= reached).map(name => [name, live.get(name)!] as const), ...this.extra])
  }
  get more(): boolean { return !this.ended && this.cursor !== null }
  async next(reader: Pick<FirestoreReader, 'query'>, signal: AbortSignal, current: () => boolean): Promise<boolean> {
    if (!this.more || this.paging) return false
    const after = this.cursor!
    this.paging = true
    try {
      const docs = await reader.query(this.parent, { from: [{ collectionId: this.collectionId }], orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
        startAt: { values: [{ referenceValue: after }], before: false }, limit: { value: morePage } }, signal)
      if (!current()) return false
      for (const doc of docs) this.extra.set(doc.name, doc)
      this.cursor = docs.length ? docs[docs.length - 1]!.name : after
      this.ended = docs.length < morePage
      return true
    } finally { this.paging = false }
  }
  // One written or deleted here, read by its name: past the live ones no listener tells of it. True when the list changed.
  async look(reader: Pick<FirestoreReader, 'getDocument'>, parent: string, id: string, signal: AbortSignal): Promise<boolean> {
    if (parent !== this.parent || this.cursor === null) return false
    const name = `${parent}/${this.collectionId}/${id}`, doc = await reader.getDocument(name, signal)
    if (parent !== this.parent || this.cursor === null) return false
    if (!doc) return this.extra.delete(name)
    this.extra.set(name, doc); return true
  }
  clear(): void { this.extra.clear(); this.live.clear(); this.cursor = null; this.ended = true; this.paging = false; this.parent = '' }
}
