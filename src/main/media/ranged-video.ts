// B371 1판 (contracts/B371-video-range-download.md §7-1 – §7-5): a chat or inquiry video plays while it downloads.
// The window's <video> already reads morse://app/__media/<token> by byte ranges (range-response.ts); here main answers
// those ranges from Storage range requests instead of a file downloaded whole first — tdesktop's streaming loader
// (media/streaming: Loader::load(offset) in 128 KiB parts, Reader slices of 64 parts kept two at a time in memory and
// the rest in the cache, media_streaming_reader.cpp:20-26 · :724-843 · :1196-1215).
//
// - A request asks for at least one 1 MiB part (§7-2), one range per request; the player's position is served first and
//   up to 8 MiB ahead of it is fetched meanwhile, two requests at a time.
// - A seek moves the line: when the player asks for a part that is not first in line, everything asked from then on —
//   the new position and its 8 MiB ahead, and parts already waiting that are asked again — goes before what was waiting
//   (tdesktop Reader::checkLoadWillBeFirst → PriorityQueue::resetPriorities, media_streaming_reader.cpp:1306-1333,
//   media_streaming_loader.cpp:19-42 · :89-91). Nothing already sent is cancelled.
// - Parts are kept on the disk in 8 MiB slices in the account's media cache, under the object's size and version
//   (ETag, else x-goog-generation): opening the video again fetches only what is missing, and a different object
//   throws the old slices away (§7-5).
// - When every part is here the file is checked for its length, kept under the object's own cache key — the one the
//   viewer, saving and forwarding read — and the slices go.
// - #1211: what is kept is played at once, with nothing asked first: the next range the server gives says whether it is still the same object. A video
//   over 32 MiB stays in its slices when it is whole — one kept as a single row was read into memory whole before it played.
// - #1211: read to its end (saving, or after its viewer closed), it is asked for in runs of 4 MiB, two at a time; it was one MiB after another.
// - A file whose first box is not ftyp is not streamed: the caller downloads it whole, as before (§7-3).
import { createHash } from 'node:crypto'
import type { MediaCache } from '../accounts/media-cache'
import { objectKey, sharedDownload } from './shared-downloads'

export const partBytes = 1024 * 1024
export const partsInSlice = 8
export const sliceBytes = partBytes * partsInSlice
export const aheadBytes = 8 * 1024 * 1024
const slicesInMemory = 3
const parallel = 2
export const runParts = 4
// Up to this size a whole video is put together and kept as one file; a larger one is never held whole in memory but to be saved.
export const wholeInMemory = 32 * 1024 * 1024

// digest: the whole object's md5 (base64) when the answer says it (a granted read does: x-goog-hash) — checked once whole.
export interface RangeAnswer { status: number; bytes: Buffer; total: number | null; version: string; digest?: string }
// One range of the object from Storage: [start, end] inclusive.
export type RangeFetch = (start: number, end: number, signal: AbortSignal) => Promise<RangeAnswer>
type Store = Pick<MediaCache, 'read' | 'write' | 'delete'>
interface Slice { parts: (Buffer | null)[]; dirty: boolean }
interface Meta { total: number; version: string; parts: number[]; digest?: string }

export class RangedVideoFailure extends Error {}

// A slice as it is kept: one byte telling which of its parts are present, then those parts in order.
// Review 12-03 18:1x ⓑ (0.241.55 delta3 P3): parts let go are zeroed once the turn that let them go is over — a response
// copies a part right after `await this.part()` (new Uint8Array(part.subarray(…)) is a copy), in the microtasks before it.
function wipeLater(parts: readonly (Buffer | null)[]): void {
  const held = parts.filter((part): part is Buffer => Boolean(part))
  if (held.length) setImmediate(() => { for (const part of held) part.fill(0) })
}
export function packSlice(parts: (Buffer | null)[]): Buffer {
  let mask = 0
  parts.forEach((part, index) => { if (part) mask |= 1 << index })
  return Buffer.concat([Buffer.from([mask]), ...parts.filter((part): part is Buffer => Boolean(part))])
}
export function unpackSlice(data: Buffer, sizes: number[]): (Buffer | null)[] | null {
  if (!data.length) return null
  const mask = data[0]!, parts: (Buffer | null)[] = []
  let at = 1
  for (let index = 0; index < sizes.length; index++) {
    if (!(mask & (1 << index))) { parts.push(null); continue }
    const size = sizes[index]!
    if (at + size > data.length) return null
    parts.push(Buffer.from(data.subarray(at, at + size)))
    at += size
  }
  return at === data.length ? parts : null
}

// #163: whether every part of this object is on the disk already — then nothing is fetched ahead for it.
export async function keptWhole(store: Pick<Store, 'read'>, path: string): Promise<boolean> {
  const meta = await readMeta(store, path)
  return Boolean(meta && meta.parts.length === Math.ceil(meta.total / partBytes))
}
async function readMeta(store: Pick<Store, 'read'> | null, path: string): Promise<Meta | null> {
  const raw = await store?.read(`${path}#b371/meta`, 64 * 1024)
  if (!raw) return null
  try { const meta = JSON.parse(raw.toString('utf8')) as Meta; return Number.isSafeInteger(meta.total) && meta.total > 0 && typeof meta.version === 'string' && Array.isArray(meta.parts) ? meta : null } catch { return null }
}
const slicesOf = (path: string, meta: Pick<Meta, 'total' | 'version'>): string[] => Array.from({ length: Math.ceil(meta.total / sliceBytes) }, (_, slice) => `${path}#b371/${meta.total}/${meta.version}/s${slice}`)
// How large what is kept of a video says it is; null: nothing is.
export async function keptSize(store: Pick<Store, 'read'>, path: string): Promise<number | null> { return (await readMeta(store, path))?.total ?? null }
// A video whose every part is on the disk, put together; null when it is not all here.
export async function keptBytes(store: Store, path: string): Promise<Buffer | null> {
  if (!await keptWhole(store, path)) return null
  const video = new RangedVideo({}, path, () => Promise.reject(new RangedVideoFailure('not all here')), store, () => {})
  try { return await video.start() === 'stream' ? Buffer.from(await video.finish()) : null } catch { return null } finally { video.close() }
}

export class RangedVideo {
  total = 0
  // The container as the first box says it (format() in media-session.ts reads the same brand).
  mime = 'video/mp4'
  // How far past the player's place is fetched meanwhile; nothing for one frame (#613, video-frames.ts).
  readAhead = aheadBytes
  private version = ''
  private digest = ''
  private readonly slices = new Map<number, Slice>()
  private readonly have = new Set<number>()
  // `first`: the part its run begins with — what waits for a place is asked by it.
  private readonly running = new Map<number, { task: Promise<Buffer>; first: number }>()
  // Parts asked and not here yet (sent or waiting), with their priority: higher first, then the lower part — tdesktop's
  // Reader::_loadingOffsets / PriorityQueue. Those waiting for one of the two request places hold their start here.
  private readonly loading = new Map<number, number>()
  private readonly waiting = new Map<number, () => void>()
  private priority = 0
  private active = 0
  private readonly abort = new AbortController()
  private whole: Buffer | null = null
  private finishing: Promise<Buffer> | null = null
  private closed = false
  private filling = false
  private gathering = 0
  // The server has another object under this name now: nothing of the one kept is kept again.
  private stale = false

  constructor(private readonly account: object, private readonly path: string, private readonly fetchRange: RangeFetch,
    private readonly store: Store | null, private readonly current: () => void,
    // B560: the key ranges of this object are shared under (a granted read: the post or story it is granted through).
    private readonly shareKey = objectKey(path)) {}

  private get parts(): number { return Math.ceil(this.total / partBytes) }
  private partSize(index: number): number { return Math.min(partBytes, this.total - index * partBytes) }
  private sliceSizes(slice: number): number[] {
    const first = slice * partsInSlice, sizes: number[] = []
    for (let index = first; index < Math.min(first + partsInSlice, this.parts); index++) sizes.push(this.partSize(index))
    return sizes
  }
  // Every part has been here: nothing is left to fetch.
  get complete(): boolean { return this.total > 0 && this.have.size === this.parts }
  private keptPaths(): string[] { return [this.metaPath(), ...slicesOf(this.path, { total: this.total, version: this.version })] }
  private metaPath(): string { return `${this.path}#b371/meta` }
  private slicePath(slice: number): string { return `${this.path}#b371/${this.total}/${this.version}/s${slice}` }

  // The first part tells the object's size and version and whether it can be streamed. 'whole': download it whole.
  // fits: whether an object of this size may stream here (the caller's cap). It is asked before any part is put in a slice:
  // a video the caller then reads whole (or refuses) leaves nothing in the cache (release review 11-30 D4).
  async start(fits: (total: number) => boolean = () => true): Promise<'stream' | 'whole'> {
    const kept = await this.fromDisk(fits)
    if (kept) return kept
    const first = await this.fetchRange(0, partBytes - 1, this.abort.signal)
    try { this.current() } catch (error) { first.bytes.fill(0); throw error }
    if (first.status !== 206 || !first.total || first.bytes.toString('latin1', 4, 8) !== 'ftyp') { first.bytes.fill(0); return 'whole' }
    this.total = first.total; this.version = first.version; this.digest = first.digest ?? ''
    if (first.bytes.toString('latin1', 8, 12) === 'qt  ') this.mime = 'video/quicktime'
    const expected = this.partSize(0)
    if (first.bytes.length !== expected || !fits(this.total)) { first.bytes.fill(0); return 'whole' }
    // §7-5: what was kept of this object is used only while it is still the same object.
    let meta = await readMeta(this.store, this.path)
    if (meta && (meta.total !== this.total || meta.version !== this.version)) {
      this.store?.delete([this.metaPath(), ...slicesOf(this.path, meta)])
      meta = null
    }
    for (const index of meta?.parts ?? []) if (Number.isSafeInteger(index) && index >= 0 && index < this.parts) this.have.add(index)
    await this.put(0, first.bytes)
    return 'stream'
  }

  // #1211: the first part is here with what says the rest: it plays from the disk, as a video kept whole does, and nothing is asked of the server
  // for it. A range asked later that is of another object throws all of this away (fetchRun). null: it begins with the server.
  private async fromDisk(fits: (total: number) => boolean): Promise<'stream' | 'whole' | null> {
    const meta = await readMeta(this.store, this.path)
    if (!meta?.parts.includes(0)) return null
    const sizes = Array.from({ length: Math.min(partsInSlice, Math.ceil(meta.total / partBytes)) }, (_, index) => Math.min(partBytes, meta.total - index * partBytes))
    const raw = await this.store!.read(slicesOf(this.path, meta)[0]!), parts = raw ? unpackSlice(raw, sizes) : null, first = parts?.[0]
    raw?.fill(0)
    const wipe = (): void => parts?.forEach(part => part?.fill(0))
    try { this.current(); if (this.closed) throw new RangedVideoFailure('closed') } catch (error) { wipe(); throw error }
    if (!first || first.toString('latin1', 4, 8) !== 'ftyp') { wipe(); return null }
    if (!fits(meta.total)) { wipe(); return 'whole' }
    this.total = meta.total; this.version = meta.version; this.digest = meta.digest ?? ''
    if (first.toString('latin1', 8, 12) === 'qt  ') this.mime = 'video/quicktime'
    for (const index of meta.parts) if (Number.isSafeInteger(index) && index >= partsInSlice && index < this.parts) this.have.add(index)
    parts!.forEach((part, index) => { if (part) this.have.add(index) })
    this.slices.set(0, { parts: parts!, dirty: false })
    if (this.complete && this.total <= wholeInMemory) setImmediate(() => { if (!this.closed && !this.filling) void this.finish().catch(() => {}) })
    return 'stream'
  }

  private async slice(index: number): Promise<Slice> {
    let slice = this.slices.get(index)
    if (slice) { this.slices.delete(index); this.slices.set(index, slice); return slice }
    const sizes = this.sliceSizes(index)
    const kept = [...Array(sizes.length).keys()].some(part => this.have.has(index * partsInSlice + part))
      ? await this.store?.read(this.slicePath(index)) ?? null : null
    const parts = kept ? unpackSlice(kept, sizes) : null
    // Review 12-01 11:0x ①: the read copy is plain; its parts are copies (unpackSlice), so it goes now. A read that comes
    // back after close, or after another read of the same slice was held, is not kept either.
    kept?.fill(0)
    const loaded = this.slices.get(index)
    if (this.closed || (loaded && parts)) parts?.forEach(part => part?.fill(0))
    if (this.closed) throw new RangedVideoFailure('closed')
    slice = loaded ?? { parts: parts ?? sizes.map(() => null), dirty: false }
    if (!parts) for (let part = 0; part < sizes.length; part++) if (!slice.parts[part]) this.have.delete(index * partsInSlice + part)
    this.slices.set(index, slice)
    this.unload()
    return slice
  }
  // tdesktop keeps two slices in memory and writes the others away (Reader::Slices::serializeAndUnloadUnused).
  private unload(): void {
    while (this.slices.size > slicesInMemory) {
      const [index, slice] = this.slices.entries().next().value as [number, Slice]
      this.slices.delete(index)
      // Not zeroed at once: a response may still be copying from one of its parts — after this turn (wipeLater).
      if (slice.dirty) this.keep(index, slice)
      wipeLater(slice.parts)
    }
  }
  private keep(index: number, slice: Slice): void {
    if (!this.store || this.whole || this.stale) return
    this.store.write(this.slicePath(index), packSlice(slice.parts), 'video')
    slice.dirty = false
    this.store.write(this.metaPath(), Buffer.from(JSON.stringify({ total: this.total, version: this.version, parts: [...this.have].sort((a, b) => a - b), ...(this.digest ? { digest: this.digest } : {}) } satisfies Meta)), 'video')
  }
  // Review 12-01 11:0x ①: a part that arrives as the viewer closes is zeroed, not put in a slice made after close()
  // (tdesktop takes a loaded part only while the reader streams, media_streaming_reader.cpp:871-873 · :929-930).
  private async put(index: number, bytes: Buffer): Promise<void> {
    let slice: Slice
    try { slice = await this.slice(Math.floor(index / partsInSlice)) } catch (error) { bytes.fill(0); throw error }
    const at = index % partsInSlice
    if (!slice.parts[at]) { slice.parts[at] = bytes; slice.dirty = true; this.have.add(index) } else bytes.fill(0)
    if (slice.parts.every(Boolean)) this.keep(Math.floor(index / partsInSlice), slice)
    if (this.complete && !this.filling && this.total <= wholeInMemory) void this.finish().catch(() => {})
  }

  // One part: from memory, the disk, or Storage — a request asks for this part only (≥ 1 MiB, the last one shorter).
  async part(index: number, urgent = true): Promise<Buffer> {
    if (this.closed) throw new RangedVideoFailure('closed')
    if (this.whole) return this.whole.subarray(index * partBytes, index * partBytes + this.partSize(index))
    const slice = await this.slice(Math.floor(index / partsInSlice)), held = slice.parts[index % partsInSlice]
    if (held) return held
    // The player's part is not the next one out (a seek): what is asked from now on goes first (checkLoadWillBeFirst).
    if (urgent) { const front = this.first(this.loading.keys()); if (front !== undefined && front !== index) this.priority++ }
    const asked = this.running.get(index)
    if (asked) { this.loading.set(index, this.priority); this.loading.set(asked.first, this.priority) } else this.ask(index, index)
    return this.running.get(index)!.task
  }
  private ask(first: number, last: number): Promise<unknown> {
    const indexes = Array.from({ length: last - first + 1 }, (_, at) => first + at)
    for (const index of indexes) this.loading.set(index, this.priority)
    const run = this.fetchRun(first, last).finally(() => { for (const index of indexes) { this.running.delete(index); this.loading.delete(index) } })
    for (const index of indexes) {
      const task = run.then(parts => parts[index - first]!)
      task.catch(() => {}); this.running.set(index, { task, first })
    }
    return run
  }
  // What is missing from `from` on, in runs within a slice, two at a time.
  private gather(from: number): void {
    const free = (index: number): boolean => index < this.parts && !this.have.has(index) && !this.running.has(index)
    while (!this.closed && !this.whole && this.gathering < parallel) {
      let first = from
      while (first < this.parts && !free(first)) first++
      if (first >= this.parts) return
      let last = first
      while (last - first + 1 < runParts && (last + 1) % partsInSlice && free(last + 1)) last++
      this.gathering++
      this.ask(first, last).catch(() => {}).finally(() => { this.gathering-- })
    }
  }
  // The part that comes first: higher priority, then the lower part (PriorityQueue's order).
  private first(indexes: Iterable<number>): number | undefined {
    let best: number | undefined
    for (const index of indexes) {
      const priority = this.loading.get(index) ?? 0, top = best === undefined ? -Infinity : this.loading.get(best) ?? 0
      if (priority > top || (priority === top && index < best!)) best = index
    }
    return best
  }
  private async fetchRun(index: number, last: number): Promise<Buffer[]> {
    await new Promise<void>(go => {
      if (this.active < parallel) { this.active++; go(); return }
      this.waiting.set(index, () => { this.active++; go() })
    })
    try {
      const start = index * partBytes, end = last * partBytes + this.partSize(last) - 1, size = end - start + 1
      // B560: two places asking for the same range of the same object share one request.
      const bytes = await sharedDownload(this.account, `${this.shareKey}#${start}-${end}`,
        { maxBytes: size + 1, over: length => length > size, error: () => new RangedVideoFailure('range too long') },
        this.abort.signal, this.current, () => {}, async signal => {
          const answer = await this.fetchRange(start, end, signal)
          if (answer.status !== 206 || answer.total !== this.total || answer.version !== this.version || answer.bytes.length !== size) {
            answer.bytes.fill(0)
            if (answer.status === 206 && (answer.total !== this.total || answer.version !== this.version) && !this.stale) {
              this.stale = true; this.store?.delete(this.keptPaths())
            }
            throw new RangedVideoFailure('object changed')
          }
          return answer.bytes
        })
      try { this.current() } catch (error) { bytes.fill(0); throw error }
      if (index === last) {
        await this.put(index, bytes)
        return [(await this.slice(Math.floor(index / partsInSlice))).parts[index % partsInSlice] ?? bytes]
      }
      const parts = Array.from({ length: last - index + 1 }, (_, at) => Buffer.from(bytes.subarray(at * partBytes, Math.min(size, (at + 1) * partBytes))))
      bytes.fill(0)
      try { for (const [at, part] of parts.entries()) await this.put(index + at, part) } catch (error) { for (const part of parts) part.fill(0); throw error }
      const held = await this.slice(Math.floor(index / partsInSlice))
      return parts.map((part, at) => held.parts[(index + at) % partsInSlice] ?? part)
    } finally {
      this.active--
      const next = this.first(this.waiting.keys())
      if (next !== undefined) { const go = this.waiting.get(next)!; this.waiting.delete(next); go() }
    }
  }
  // Up to 8 MiB after `offset` is fetched meanwhile (§7-2).
  private ahead(offset: number): void {
    if (!this.readAhead) return
    const first = Math.floor(offset / partBytes) + 1, last = Math.min(this.parts - 1, Math.floor((offset + this.readAhead - 1) / partBytes))
    for (let index = first; index <= last; index++) {
      if (this.have.has(index)) continue
      // A part already asked takes the current priority again (Reader::loadAtOffset → PriorityQueue::add).
      if (this.running.has(index)) this.loading.set(index, this.priority)
      else void this.part(index, false).catch(() => {})
    }
  }

  // Every part, then the file is checked and kept under the object's own key; the slices go (§7-5).
  finish(): Promise<Buffer> {
    if (this.whole) return Promise.resolve(this.whole)
    this.finishing ??= (async () => {
      // Each part is copied into the whole as it comes, in the turn its await ends — the rule a response follows: a part
      // is a slice's own buffer, and one gathered earlier may be let go and zeroed while later ones load (unload ·
      // wipeLater, review 12-04 09:1x P1). Nothing held across an await.
      const whole = Buffer.alloc(this.total)
      let length = 0
      // Security pass 12-04 (SB-2): a part that fails half-way leaves nothing of the plain copy behind.
      try {
        for (let index = 0; index < this.parts; index++) {
          this.gather(index)
          const part = await this.part(index, false)
          if (length + part.length <= this.total) part.copy(whole, length)
          length += part.length
        }
      } catch (error) { whole.fill(0); throw error }
      const broken = length !== this.total || (this.digest && createHash('md5').update(whole).digest('base64') !== this.digest)
      if (broken) {
        // What was kept is not this object: none of it is used again.
        whole.fill(0)
        this.stale = true
        this.store?.delete(this.keptPaths())
        throw new RangedVideoFailure('whole file differs')
      }
      this.current()
      this.whole = whole
      if (this.total <= wholeInMemory) {
        this.store?.write(this.path, whole, 'video')
        this.store?.delete(this.keptPaths())
      }
      // Not zeroed at once (as in unload): the part that came last is the buffer fetchPart() hands back, and a response may
      // copy it only after this has run (review 11-30 01:0x) — zeroed after this turn (review 12-03 18:1x ⓑ, wipeLater).
      for (const slice of this.slices.values()) wipeLater(slice.parts)
      this.slices.clear()
      return whole
    })()
    this.finishing.catch(() => { this.finishing = null })
    return this.finishing
  }

  // #163: every part to the disk and no more — a large video fetched ahead is not put together in memory.
  async fill(): Promise<void> {
    this.filling = true
    for (let index = 0; index < this.parts; index++) if (!this.have.has(index)) { this.gather(index); await this.part(index, false) }
  }

  // The window's range request, answered as the parts come (a body that ends early is read again by the player).
  response(request: Request): Response {
    const headers: Record<string, string> = { 'Content-Type': this.mime, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" }
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 403 })
    let start = 0, end = this.total - 1
    const range = request.headers.get('range')
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range)
      const invalid = (): Response => new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${this.total}` } })
      if (!match || (!match[1] && !match[2])) return invalid()
      if (!match[1]) start = Math.max(0, this.total - Number(match[2]))
      else { start = Number(match[1]); if (match[2]) end = Math.min(Number(match[2]), end) }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= this.total || start > end) return invalid()
    }
    const status = range ? 206 : 200
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${this.total}`
    headers['Content-Length'] = String(end - start + 1)
    if (request.method === 'HEAD') return new Response(null, { status, headers })
    let cursor = start
    const body = new ReadableStream<Uint8Array>({
      pull: async controller => {
        if (cursor > end) { controller.close(); return }
        const index = Math.floor(cursor / partBytes)
        try {
          const part = await this.part(index)
          this.ahead(cursor)
          const from = cursor - index * partBytes, to = Math.min(part.length, end - index * partBytes + 1)
          controller.enqueue(new Uint8Array(part.subarray(from, to)))
          cursor = index * partBytes + to
          if (cursor > end) controller.close()
        } catch (error) { controller.error(error) }
      }
    }, { highWaterMark: 0 })
    return new Response(body, { status, headers })
  }

  // The viewer closed: what is held is kept on the disk for the next time (§7-5 «끊기면 처음부터» 없앰).
  close(): void {
    if (this.closed) return
    this.closed = true
    this.abort.abort(new RangedVideoFailure('closed'))
    for (const [index, slice] of this.slices) { if (slice.dirty) this.keep(index, slice); slice.parts.forEach(part => part?.fill(0)) }
    this.slices.clear()
    this.whole?.fill(0)
    this.whole = null
  }
}
