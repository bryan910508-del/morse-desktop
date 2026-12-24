import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import type { HiddenPostChange } from '../network/hidden-post-write'
import { documents, type FirestoreDocument, type WireObject } from '../network/firestore-values'
import type { HiddenPostCommand, HiddenPostRow } from '../storage/hidden-post-table'
import { tr } from '../../shared/i18n'

// #451 §4 (user 12-20): the channel posts this account left out of its first list («이 게시물 숨기기»), kept on the account so each of its devices leaves
// them out: users/{uid}/private/chatSettings hiddenPosts {channelId: {postId: time}}. The channel's own screen still shows them.
export const maxHiddenPosts = 500
// An answer read just before this device's own write must not take it back; a later one decides.
const settleTime = 5000

export interface HiddenPostsPort {
  watch(show: (doc: FirestoreDocument | null) => void): () => void
  write(change: HiddenPostChange): Promise<void>
  read(): Promise<HiddenPostRow[]>
  save(rows: HiddenPostRow[]): Promise<void>
  now(): number
}
export function hiddenPostsPort(uid: string, auth: ReadCredentials, store: <T>(command: HiddenPostCommand) => Promise<T>): HiddenPostsPort {
  const name = `${documents}/users/${uid}/private/chatSettings`
  return {
    watch: show => {
      const reader = new FirestoreReader(auth)
      const stop = reader.watch({ documents: { documents: [name] } }, auth.signal, { snapshot: rows => show(rows.get(name) ?? null), state: () => {} }, 1)
      return () => { stop(); reader.close() }
    },
    write: async change => { const reader = new FirestoreReader(auth); try { await reader.changeHiddenPost(uid, change, auth.signal) } finally { reader.close() } },
    read: () => store<HiddenPostRow[]>({ kind: 'hidden-posts-read' }), save: async rows => { await store({ kind: 'hidden-posts-save', rows }) }, now: Date.now
  }
}

const key = (channelId: string, postId: string): string => `${channelId}/${postId}`
const idPattern = /^[A-Za-z0-9_-]{1,160}$/
const fieldsOf = (value: WireObject | undefined): Record<string, WireObject> => ((value as { mapValue?: { fields?: Record<string, WireObject> } } | undefined)?.mapValue?.fields) ?? {}
// The rules do not look at the shape: what is not a map or a time is skipped. A time not given yet is the newest.
export function hiddenPostsOf(doc: FirestoreDocument | null): Map<string, number> {
  const result = new Map<string, number>()
  for (const [channelId, posts] of Object.entries(fieldsOf(doc?.fields.hiddenPosts as WireObject | undefined))) for (const [postId, value] of Object.entries(fieldsOf(posts))) {
    if (!idPattern.test(channelId) || !idPattern.test(postId)) continue
    const time = (value as { timestampValue?: { seconds?: unknown; nanos?: unknown } }).timestampValue, seconds = Number(time?.seconds)
    if (time && Number.isFinite(seconds)) result.set(key(channelId, postId), seconds * 1000 + Math.floor((Number(time.nanos) || 0) / 1e6))
    else if ('nullValue' in value) result.set(key(channelId, postId), Infinity)
  }
  return result
}

export class HiddenPosts {
  private list = new Map<string, number>()
  // This device's presses until the account's list shows them: the newest press on a post decides.
  private readonly pressed = new Map<string, { hide: boolean; settledAt: number | null }>()
  private stop: (() => void) | null = null
  private known = false
  private closed = false
  private kept: Promise<void> | null = null
  private line: Promise<unknown> = Promise.resolve()
  private waiting: (() => void)[] = []
  constructor(private readonly port: HiddenPostsPort, private readonly allowed: () => boolean, private readonly changed: (channelId: string | null) => void) {}

  has(channelId: string, postId: string): boolean { const id = key(channelId, postId); return this.pressed.get(id)?.hide ?? this.list.has(id) }
  count(channelId: string): number {
    const ids = new Set([...this.list.keys(), ...this.pressed.keys()].filter(id => id.startsWith(`${channelId}/`)))
    return [...ids].filter(id => this.pressed.get(id)?.hide ?? this.list.has(id)).length
  }
  resume(): void {
    if (this.closed || this.stop || !this.allowed()) return
    this.kept ??= this.port.read().then(rows => {
      if (this.closed || this.known || !Array.isArray(rows) || !rows.length) return
      this.list = new Map(rows.map(row => [key(row.channelId, row.postId), row.at])); this.settle(); this.changed(null)
    }).catch(() => {})
    this.stop = this.port.watch(doc => { if (!this.closed && this.stop) this.receive(doc) })
  }
  pause(): void { const stop = this.stop; this.stop = null; stop?.() }
  close(): void { this.closed = true; this.pause(); this.settle() }
  // The first list waits for this a little, so that a hidden post does not show and go.
  async ready(wait: number): Promise<void> {
    if (this.known || this.closed || !this.stop) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await new Promise<void>(resolve => { this.waiting.push(resolve); timer = setTimeout(resolve, wait) })
    clearTimeout(timer)
  }
  private settle(): void { for (const resolve of this.waiting.splice(0)) resolve() }
  private receive(doc: FirestoreDocument | null): void {
    this.known = true
    this.list = hiddenPostsOf(doc)
    for (const [id, press] of this.pressed) if (press.settledAt !== null && (press.hide === this.list.has(id) || this.port.now() - press.settledAt > settleTime)) this.pressed.delete(id)
    this.settle(); this.keep(); this.changed(null)
  }
  private keep(): void {
    const rows = [...this.list].map(([id, at]) => { const [channelId = '', postId = ''] = id.split('/'); return { channelId, postId, at: Number.isFinite(at) ? at : this.port.now() } })
    void this.port.save(rows).catch(() => {})
  }
  // At once on this device; written in the order pressed. A write refused shows the post as it was and says so.
  async set(channelId: string, postId: string, hide: boolean): Promise<void> {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    const id = key(channelId, postId), press = { hide, settledAt: null as number | null }
    this.pressed.set(id, press)
    this.changed(channelId)
    const written = this.line.then(async () => {
      const over = hide && !this.list.has(id) ? this.list.size + 1 - maxHiddenPosts : 0
      const oldest = over > 0 ? [...this.list].sort((a, b) => a[1] - b[1]).slice(0, over).map(([old]) => old) : []
      await this.port.write({ channelId, postId, hide, dropped: oldest.map(old => { const [c = '', p = ''] = old.split('/'); return { channelId: c, postId: p } }) })
      for (const old of oldest) this.list.delete(old)
      if (hide) this.list.set(id, this.port.now()); else this.list.delete(id)
      press.settledAt = this.port.now()
      if (!this.closed) this.keep()
    })
    this.line = written.catch(() => {})
    try { await written }
    catch (error) {
      // Pressed again meanwhile: that press says what happens to the post.
      if (this.pressed.get(id) !== press) return
      this.pressed.delete(id)
      if (!this.closed) this.changed(channelId)
      throw error
    }
  }
}
