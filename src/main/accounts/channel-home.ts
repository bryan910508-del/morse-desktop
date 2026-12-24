// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import type { ChannelSummary } from '../../shared/channels'
import { channelCategoryId, type ChannelCategoryId, type ChannelHomeChannel, type ChannelHomeImage, type ChannelHomePost, type ChannelHomeSnapshot } from '../../shared/channel-home'
import type { ChannelPostText } from '../../shared/channel-posts'
import { backgroundImageInfo } from '../../shared/background-photo-bytes'
import { comparePosition, positionMilliseconds, type MessagePosition } from '../../shared/model'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { documents, type FirestoreDocument, type WireObject } from '../network/firestore-values'
import { callMorseFunction } from '../network/morse-callable'
import { downloadChannelPostMedia } from '../network/channel-post-media'
import { channelPostMedia, channelPostMediaPath } from '../media/channel-post-media-document'
import type { ChannelPostMediaRequest, ChannelPostMediaSnapshot } from '../../shared/channel-post-media'
import { ChannelPostMediaSession } from './channel-post-media'
import { ChannelImages } from './channel-images'
import { ChannelPostPictures, type PictureSource } from './channel-post-pictures'
import { decodeChannelPost, publicChannelPosts } from './channel-posts'
import { decodeChannelSummary } from './channels'
import { channelPostLikeState } from './channel-post-like-state'
import { tr } from '../../shared/i18n'
import { channelFeedNeed, type ChannelFeedView } from '../../shared/photo-sizes'

// iOS ChannelFeedView.reload: three posts from every subscribed or owned channel, newest twenty,
// refreshed at most once a minute (recentPostsTTL); ChannelService.loadTrendingChannels /
// loadNewChannels (eight each) and loadChannelsByCategory (thirty); ChannelPromoteService.fetchActive.
const recentTTL = 60000
const maxFeedChannels = 60, postsPerChannel = 3, maxFeedPosts = 20
// The posts an account hid are waited for this long before the list is drawn.
const hiddenWait = 3000
const discoverLimit = 8, categoryLimit = 30, maxBoosted = 3, maxPromotedChannels = 5

export interface ListedChannels {
  // ChannelsSession's current list; empty while the channel surface is not on screen.
  items(): ChannelSummary[]
  status(): 'idle' | 'loading' | 'ready' | 'error'
  document(channelId: string): FirestoreDocument | null
}
// scope: how the post was read (as a member, or as a public post), so a copy read again is judged the same way.
// #451: the posts this account hid (hidden-posts.ts); the next ones take their places.
export interface HiddenFeedPosts { has(channelId: string, postId: string): boolean; count(channelId: string): number; ready(wait: number): Promise<void>; resume(): void; pause(): void }
const nothingHidden: HiddenFeedPosts = { has: () => false, count: () => 0, ready: async () => {}, resume: () => {}, pause: () => {} }
interface FeedPost { channelId: string; doc: FirestoreDocument; post: ChannelPostText; promoted: boolean; scope?: 'public' | 'member' }

const isPublic: WireObject = { fieldFilter: { field: { fieldPath: 'isPublic' }, op: 'EQUAL', value: { booleanValue: true } } }
function publicChannels(order: 'subscriberCount' | 'createdAt', limit: number, category?: ChannelCategoryId): WireObject {
  const where = category
    ? { compositeFilter: { op: 'AND', filters: [isPublic, { fieldFilter: { field: { fieldPath: 'category' }, op: 'EQUAL', value: { stringValue: category } } }] } }
    : isPublic
  return { from: [{ collectionId: 'channels' }], where, orderBy: [{ field: { fieldPath: order }, direction: 'DESCENDING' }], limit: { value: limit } }
}
async function each<T>(items: T[], jobs: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, async () => { while (next < items.length) await work(items[next++]!) }))
}
// ChannelFeedView.randomizedDiscoverChannels: popularity, a week of recency and a random boost.
function randomized(channels: ChannelSummary[]): ChannelSummary[] {
  const now = Date.now()
  return channels.map(channel => {
    const last = channel.updated ? positionMilliseconds(channel.updated) : now
    const recency = Math.max(0, 7 - (now - last) / 86400000)
    return { channel, score: (channel.subscriberCount ?? 0) * 0.55 + recency * 12 + Math.random() * 120 }
  }).sort((a, b) => b.score - a.score).map(item => item.channel)
}

export class ChannelHome {
  readonly avatars: ChannelImages
  readonly images: ChannelPostPictures
  // #621: a picture or video opened from the feed, in the viewer. `opened` is its post: it stands though newer posts push it out of the feed
  // or the tab is left (tdesktop's viewer keeps the item it shows, media_view_overlay_widget.cpp _message), and goes when it is hidden or deleted.
  readonly media: ChannelPostMediaSession
  private opened: FeedPost | null = null
  private visible = false
  private closed = false
  private feed: FeedPost[] = []
  private boosted: FeedPost[] = []
  // Channel documents outside the account's own list (discover rail, categories, promotions).
  private others = new Map<string, FirestoreDocument>()
  private trending: string[] = []
  private newest: string[] = []
  private promoted: string[] = []
  private status: ChannelHomeSnapshot['status'] = 'loading'
  private message = ''
  private discoverStatus: ChannelHomeSnapshot['discover']['status'] = 'loading'
  private category: { id: ChannelCategoryId; status: 'loading' | 'ready' | 'error'; ids: string[] } | null = null
  private loadedAt = 0
  private job: AbortController | null = null
  private categoryJob: AbortController | null = null
  private waiting: ReturnType<typeof setTimeout> | null = null
  private forcePending = false
  // The account's channels and their last post times the feed was read for.
  private loadedSignature = ''
  private jobSignature = ''
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly listed: ListedChannels,
    private readonly allowed: () => boolean, private readonly changed: () => void, since: (() => Promise<number | null>) | null = null,
    private readonly hidden: HiddenFeedPosts = nothingHidden) {
    this.avatars = new ChannelImages(auth, id => this.otherDocument(id), changed)
    this.images = new ChannelPostPictures(auth, key => this.imageSource(key), changed, '__channel-home-image', since)
    this.media = new ChannelPostMediaSession(auth, request => this.mediaSource(request), changed, '__channel-home-media')
  }
  private postOf(request: { channelId: string; postId: string }): FeedPost | null {
    const same = (item: FeedPost | null): boolean => item?.channelId === request.channelId && item.post.id === request.postId
    return [...this.boosted, ...this.feed].find(same) ?? (same(this.opened) ? this.opened : null)
  }
  private mediaSource(request: ChannelPostMediaRequest): string {
    const item = this.closed || !this.allowed() || this.hidden.has(request.channelId, request.postId) ? null : this.postOf(request)
    const path = item && channelPostMediaPath(item.doc, request.channelId, request.index, request.presentation)
    if (!path) throw new Error('Post media unavailable')
    return path
  }
  get viewer(): { postId: string | null; media: ChannelPostMediaSnapshot | null } {
    const item = this.closed || !this.allowed() || !this.opened || this.hidden.has(this.opened.channelId, this.opened.post.id) ? null : this.opened
    return { postId: item?.post.id ?? null, media: this.media.snapshot }
  }
  openMedia(request: ChannelPostMediaRequest): Promise<void> { this.opened = this.postOf(request); return this.media.load(request) }
  private otherDocument(id: string): FirestoreDocument {
    const doc = this.others.get(id)
    if (this.closed || !this.visible || !this.allowed() || !doc) throw new Error('Channel not in the channel tab')
    return doc
  }
  // The feed draws the post's own picture, and its blurred thumb until that picture is there.
  private imageSource(key: string): PictureSource {
    if (this.closed || !this.visible || !this.allowed()) throw new Error('Channel tab closed')
    const [channelId, postId, page = '0'] = key.split('/')
    const item = [...this.boosted, ...this.feed].find(post => post.channelId === channelId && post.post.id === postId)
    const media = item ? this.mediaOf(item)[Number(page)] : undefined
    if (!item || !media?.path || media.kind === 'unsupported') throw new Error('Post picture unavailable')
    // B364: a photo takes the smallest server copy that fills its place in the feed, as the window measured it.
    const need = media.kind === 'image' && this.view ? channelFeedNeed(this.view, media.width ?? 0, media.height ?? 0) : 0
    return { path: media.path, video: media.kind === 'video', postId: item.post.id,
      blur: media.blur, width: media.width ?? 0, height: media.height ?? 0,
      ...(need > 0 ? { sizing: { need, longEdge: media.width && media.height ? Math.max(media.width, media.height) : null,
        createdAt: item.post.position.seconds * 1000 + Math.floor(item.post.position.nanoseconds / 1e6) } } : {}) }
  }
  private view: ChannelFeedView | null = null
  // A post's attachments, read once from each copy of it (a snapshot asks for every page of every post).
  private readonly attachments = new WeakMap<FirestoreDocument, ReturnType<typeof channelPostMedia>['items']>()
  private mediaOf(item: { doc: FirestoreDocument; channelId: string }): ReturnType<typeof channelPostMedia>['items'] {
    let items = this.attachments.get(item.doc)
    if (!items) { items = channelPostMedia(item.doc, item.channelId).items; this.attachments.set(item.doc, items) }
    return items
  }
  // #557: how far each card has been turned. The first picture of every post is read with the feed; of the rest, those up to the one after the
  // furthest seen, once the card has been on screen.
  private readonly turned = new Map<string, number>()
  private pagesOf(item: { doc: FirestoreDocument; channelId: string; post: { id: string } }): (ChannelHomeImage | null)[] | undefined {
    const items = this.mediaOf(item), key = `${item.channelId}/${item.post.id}`, far = (this.turned.get(key) ?? 0) + 1
    if (items.length < 2) return undefined
    return items.map((_, index) => {
      const image = this.images.snapshot(index ? `${key}/${index}` : key)
      return image && index > far ? { ...image, blur: '' } : image
    })
  }
  showPage(channelId: string, postId: string, page: number): void {
    if (this.closed || !this.visible || !this.allowed()) return
    const shown = this.shown(), item = [...shown.boosted, ...shown.feed].find(post => post.channelId === channelId && post.post.id === postId)
    const key = `${channelId}/${postId}`
    if (!item || !Number.isInteger(page) || page < 0 || page >= this.mediaOf(item).length || page <= (this.turned.get(key) ?? -1)) return
    this.turned.set(key, page)
    this.wantImages(); this.changed()
  }
  // What the first list shows of what was read: promoted posts, then three of each channel and twenty in all, without the hidden ones.
  private shown(): { boosted: FeedPost[]; feed: FeedPost[] } {
    const boosted = this.boosted.filter(item => !this.hidden.has(item.channelId, item.post.id)), of = new Map<string, number>()
    const feed = this.feed.filter(item => {
      if (this.hidden.has(item.channelId, item.post.id)) return false
      const count = (of.get(item.channelId) ?? 0) + 1
      of.set(item.channelId, count)
      return count <= postsPerChannel
    }).slice(0, maxFeedPosts)
    return { boosted, feed }
  }

  // The feed's posts of one channel among `ids` (iOS reads the channel tab feed as the channel screen).
  seenPosts(channelId: string, ids: readonly string[]): { id: string; position: MessagePosition; own: boolean }[] {
    return [...this.boosted, ...this.feed].filter(item => item.channelId === channelId && ids.includes(item.post.id))
      .map(item => ({ id: item.post.id, position: { ...item.post.position }, own: item.post.own }))
  }
  get snapshot(): ChannelHomeSnapshot | null {
    if (this.closed || !this.visible || !this.allowed()) return null
    const items = this.listed.items().filter(item => item.status === 'ready')
    const byId = new Map(items.map(item => [item.id, item]))
    const channel = (id: string): ChannelHomeChannel | null => {
      const item = byId.get(id)
      if (item) return { id, name: item.name, description: item.description, subscriberCount: item.subscriberCount, avatar: item.avatar, listed: true, owned: item.owned }
      const doc = this.others.get(id)
      if (!doc) return null
      try {
        const value = decodeChannelSummary(doc, this.uid, false)
        return { id, name: value.name, description: value.description, subscriberCount: value.subscriberCount, avatar: this.avatars.snapshot(id), listed: false, owned: value.owned }
      } catch { return null }
    }
    const list = (ids: string[]): ChannelHomeChannel[] => ids.flatMap(id => { const value = channel(id); return value ? [value] : [] })
    const shown = this.shown(), boostedIds = new Set(shown.boosted.map(item => item.post.id))
    const posts: ChannelHomePost[] = [...shown.boosted, ...shown.feed.filter(item => !boostedIds.has(item.post.id))].flatMap(item => {
      // #451: a channel just left takes its posts with it at once; a promoted post may be any channel's.
      if (!channel(item.channelId) || (!item.promoted && !byId.has(item.channelId))) return []
      const { post } = item
      const likes = channelPostLikeState(item.doc, this.uid).info
      return [{ channelId: item.channelId, id: post.id, text: post.text, position: post.position, mediaCount: post.mediaCount,
        image: this.images.snapshot(`${item.channelId}/${post.id}`), pages: this.pagesOf(item), revision: post.revision, media: this.mediaOf(item).map(({ path: _path, videoPath: _videoPath, ...each }) => ({ ...each, blur: '' })), likeCount: likes.status === 'ready' ? likes.count : post.likeCount, commentCount: post.commentCount,
        liked: likes.status === 'ready' ? likes.selected : null, visibility: post.visibility, promoted: item.promoted, own: post.own }]
    })
    // ChannelFeedState.feedSubscribedStrip: subscribed channels, then channels the feed shows.
    const strip = [...new Set([...items.filter(item => !item.owned).map(item => item.id), ...shown.feed.map(item => item.channelId)])]
    const referenced = [...new Set([...posts.map(post => post.channelId), ...strip])]
    const mine = items.find(item => item.owned)
    // While the account's channel list is being read (again), the tab shows loading rather than «아직 채널이 없어요».
    const listReady = this.listed.status() === 'ready' && !this.listed.items().some(item => item.status === 'loading')
    return {
      status: listReady ? this.status : 'loading', message: this.message, mine: mine ? channel(mine.id) : null, subscribed: list(strip), posts, channels: list(referenced),
      discover: { status: this.discoverStatus, trending: list(this.trending), newest: list(this.newest), promoted: list(this.promoted) },
      category: this.category ? { id: this.category.id, status: this.category.status, channels: list(this.category.ids) } : null
    }
  }

  // A change the channel operation queue has finished (channel-operations.ts) — a like, new words, the post or one of
  // its comments deleted: the tab keeps its own copy of each post, so that post is read again, as
  // ChannelFeedInteractiveTimelineRow reads it after its toggle, instead of waiting for the next reload a minute on.
  refreshPost(channelId: string, postId: string): void {
    const first = this.postOf({ channelId, postId })
    if (this.closed || !first) return
    const reader = new FirestoreReader(this.auth)
    void reader.getDocument(first.doc.name, this.auth.signal).then(fresh => { if (!this.closed) this.refreshed(channelId, postId, fresh) })
      .catch(() => {}).finally(() => reader.close())
  }
  // The copy read again: its words, counts and heart replace the old; a post the server no longer has (or that this
  // account may no longer read) leaves the tab, as Telegram takes a deleted message away locally at once (tdesktop
  // Histories::deleteMessages destroys the item).
  private refreshed(channelId: string, postId: string, fresh: FirestoreDocument | null): void {
    const drop = new Set<FeedPost>()
    for (const item of new Set([...this.boosted, ...this.feed, ...(this.opened ? [this.opened] : [])])) {
      if (item.channelId !== channelId || item.post.id !== postId) continue
      if (!fresh) { drop.add(item); continue }
      try { item.post = decodeChannelPost(fresh, channelId, item.scope ?? 'member', this.uid); item.doc = fresh } catch { drop.add(item) }
    }
    if (this.opened && drop.has(this.opened)) this.opened = null
    if (drop.size) { this.feed = this.feed.filter(item => !drop.has(item)); this.boosted = this.boosted.filter(item => !drop.has(item)); this.wantImages() }
    this.changed()
  }

  open(view: ChannelFeedView | null = null): void {
    if (this.closed) return
    if (view) this.view = view
    this.visible = true
    this.hidden.resume()
    // What the tab still has is asked for at once, also while the feed is being read (then, or when that reading had failed, it was not,
    // and pictures already here stayed blurred until the reading ended).
    this.wantImages()
    this.schedule(false)
    this.changed()
  }
  // The pictures stay in memory while the tab is closed, so opening the channels tab again does not load them once more; a lock
  // forgets them (pause). #638: they stay in the feed too — the first frame drew blurred ones until `open` had been heard. #619 S11 ·
  // #616: what was still coming, held back or refused goes: it is asked for anew when the tab opens.
  close(): void {
    this.visible = false
    this.images.rest()
    this.cancelWait()
    this.changed()
  }
  refresh(): void { this.schedule(true) }
  // A lock or a lost connection stops reading; a lock also forgets what was shown.
  pause(forget: boolean): void {
    this.cancelWait()
    this.hidden.pause()
    this.job?.abort(); this.job = null
    this.categoryJob?.abort(); this.categoryJob = null
    if (forget) {
      this.images.clear(); this.avatars.clear(); this.turned.clear(); this.media.clear(); this.opened = null
      this.feed = []; this.boosted = []; this.others.clear(); this.trending = []; this.newest = []; this.promoted = []
      this.category = null; this.loadedAt = 0; this.status = 'loading'; this.discoverStatus = 'loading'
    }
  }
  resume(): void { if (this.visible) { this.hidden.resume(); this.schedule(false) } }
  // ChannelsSession changed: a new subscription or a channel's new post (lastPostAt) reads the feed again,
  // as iOS inserts a created post at once instead of waiting for the one-minute refresh.
  listChanged(): void { if (this.visible && !this.closed && this.allowed()) this.schedule(false) }
  // The pages turned to come before the feed's first pictures, the one kept ahead of each card after them.
  private wantImages(): void {
    const shown = this.shown(), first: string[] = [], turned: string[] = [], ahead: string[] = []
    for (const item of [...shown.boosted, ...shown.feed]) {
      const key = `${item.channelId}/${item.post.id}`, far = this.turned.get(key)
      first.push(key)
      if (far === undefined) continue
      for (let page = far; page > 0; page--) turned.push(`${key}/${page}`)
      if (far + 1 < this.mediaOf(item).length) ahead.push(`${key}/${far + 1}`)
    }
    this.images.setWanted([...turned, ...first, ...ahead])
  }
  private perChannel(channelId: string): number { return postsPerChannel + Math.min(20, this.hidden.count(channelId)) }
  // #451: a post hidden (or shown again): the list is drawn anew, and that channel's next post is read when fewer than three of it are left.
  hiddenChanged(channelId: string | null): void {
    if (this.closed || !this.visible || !this.allowed()) return
    this.wantImages()
    const have = this.feed.filter(item => item.channelId === channelId)
    if (!channelId || !this.loadedAt || this.job || !this.listed.document(channelId) || have.length < postsPerChannel || have.length >= this.perChannel(channelId)) return
    const reader = new FirestoreReader(this.auth)
    void reader.query(`${documents}/channels/${channelId}`, { from: [{ collectionId: 'posts' }],
      orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }], limit: { value: this.perChannel(channelId) } }, this.auth.signal).then(docs => {
      if (this.closed || this.job || !this.allowed()) return
      const held = new Set(this.feed.filter(item => item.channelId === channelId).map(item => item.post.id))
      const more = docs.flatMap(doc => { try { const post = decodeChannelPost(doc, channelId, 'member', this.uid); return held.has(post.id) ? [] : [{ channelId, doc, post, promoted: false, scope: 'member' as const }] } catch { return [] } })
      if (!more.length) return
      this.feed = [...this.feed, ...more].sort((a, b) => comparePosition(b.post.position, a.post.position))
      this.wantImages(); this.changed()
    }).catch(() => {}).finally(() => reader.close())
  }
  private cancelWait(): void { if (this.waiting) clearTimeout(this.waiting); this.waiting = null }
  private signature(): string {
    return this.listed.items().filter(item => item.status === 'ready').map(item => `${item.id}:${item.updated?.seconds ?? 0}:${item.updated?.nanoseconds ?? 0}`).join('|')
  }
  private schedule(force: boolean): void {
    if (this.closed || !this.visible || !this.allowed()) return
    // The feed follows the account's channel list, so it waits until that list has been read.
    if (this.listed.status() !== 'ready' || this.listed.items().some(item => item.status === 'loading')) {
      if (force) this.forcePending = true
      if (!this.waiting) this.waiting = setTimeout(() => {
        this.waiting = null
        if (!this.loadedAt && this.visible && !this.closed && !this.job) { this.status = 'error'; this.changed() }
      }, 20000)
      return
    }
    this.cancelWait()
    const signature = this.signature()
    force ||= this.forcePending
    if (!force && (this.job ? signature === this.jobSignature : this.loadedAt && Date.now() - this.loadedAt < recentTTL && signature === this.loadedSignature)) {
      if (!this.job) this.wantImages()
      return
    }
    this.forcePending = false
    this.job?.abort()
    void this.load(signature)
  }
  private async load(signature: string): Promise<void> {
    const abort = new AbortController()
    this.job = abort
    this.jobSignature = signature
    const signal = AbortSignal.any([abort.signal, this.auth.signal, AbortSignal.timeout(90000)])
    const current = (): void => { signal.throwIfAborted(); if (this.closed || this.job !== abort || !this.allowed()) throw new Error('Channel tab changed') }
    const reader = new FirestoreReader(this.auth)
    if (!this.loadedAt) { this.status = 'loading'; this.changed() }
    try {
      const items = this.listed.items().filter(item => item.status === 'ready').slice(0, maxFeedChannels)
      const listedIds = new Set(items.map(item => item.id))
      const posts: FeedPost[] = []
      await this.hidden.ready(hiddenWait)
      current()
      await each(items, 6, async item => {
        try {
          const docs = await reader.query(`${documents}/channels/${item.id}`, { from: [{ collectionId: 'posts' }],
            orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }], limit: { value: this.perChannel(item.id) } }, signal)
          current()
          for (const doc of docs) {
            // The query succeeded as this member, so both public and subscriber posts are readable.
            try { posts.push({ channelId: item.id, doc, post: decodeChannelPost(doc, item.id, 'member', this.uid), promoted: false, scope: 'member' }) } catch { /* A malformed post stays out. */ }
          }
        } catch (error) { if (signal.aborted) throw error /* A channel whose posts cannot be read stays out of the feed. */ }
      })
      current()
      this.feed = posts.sort((a, b) => comparePosition(b.post.position, a.post.position))
      this.status = 'ready'; this.message = ''; this.loadedAt = Date.now(); this.loadedSignature = signature
      this.wantImages()
      this.changed()

      const others = new Map<string, FirestoreDocument>()
      const discover = async (order: 'subscriberCount' | 'createdAt'): Promise<string[]> => {
        const docs = await reader.query(documents, publicChannels(order, discoverLimit), signal)
        current()
        const channels = docs.flatMap(doc => { try { const value = decodeChannelSummary(doc, this.uid, false); others.set(value.id, doc); return [value] } catch { return [] } })
        return randomized(channels.filter(channel => !listedIds.has(channel.id))).map(channel => channel.id)
      }
      const [trending, newest] = await Promise.allSettled([discover('subscriberCount'), discover('createdAt')])
      current()
      const boosted: FeedPost[] = [], promoted: string[] = []
      try {
        const result = await callMorseFunction(this.auth, 'listActiveChannelPostPromotions', {}, signal)
        current()
        const rows = result.ok === true && Array.isArray(result.promotions) ? result.promotions.slice(0, 30) : []
        const channelDoc = async (id: string): Promise<FirestoreDocument | null> => {
          const doc = this.listed.document(id) ?? others.get(id) ?? await reader.getDocument(`${documents}/channels/${id}`, signal).catch(() => null)
          current()
          if (!doc) return null
          try { decodeChannelSummary(doc, this.uid, false) } catch { return null }
          if (!listedIds.has(id)) others.set(id, doc)
          return doc
        }
        const promotions = rows.flatMap(row => {
          const value = row && typeof row === 'object' ? row as Record<string, unknown> : {}
          const channelId = typeof value.channelId === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value.channelId) ? value.channelId : ''
          const postId = typeof value.postId === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value.postId) ? value.postId : ''
          const placements = Array.isArray(value.placements) ? value.placements.filter(item => typeof item === 'string') : ['feed_boosted', 'discover_rail']
          return channelId && postId ? [{ channelId, postId, placements }] : []
        })
        for (const promotion of promotions) {
          if (boosted.length >= maxBoosted) break
          if (!promotion.placements.includes('feed_boosted')) continue
          const doc = await channelDoc(promotion.channelId)
          if (!doc) continue
          const scope = listedIds.has(promotion.channelId) ? 'member' : publicChannelPosts(doc) ? 'public' : null
          if (!scope) continue
          const postDoc = await reader.getDocument(`${documents}/channels/${promotion.channelId}/posts/${promotion.postId}`, signal).catch(() => null)
          current()
          if (!postDoc) continue
          try { boosted.push({ channelId: promotion.channelId, doc: postDoc, post: decodeChannelPost(postDoc, promotion.channelId, scope, this.uid), promoted: true, scope }) } catch { continue }
          if (promotion.placements.includes('discover_rail') && !promoted.includes(promotion.channelId)) promoted.push(promotion.channelId)
        }
        for (const promotion of promotions) {
          if (promoted.length >= maxPromotedChannels) break
          if (!promotion.placements.includes('discover_rail') || promoted.includes(promotion.channelId)) continue
          if (await channelDoc(promotion.channelId)) promoted.push(promotion.channelId)
        }
      } catch (error) { if (signal.aborted) throw error /* Without promotions the feed and rail keep their own order. */ }
      current()
      this.boosted = boosted
      this.promoted = promoted
      this.trending = trending.status === 'fulfilled' ? trending.value : []
      this.newest = newest.status === 'fulfilled' ? newest.value : []
      this.discoverStatus = trending.status === 'fulfilled' || newest.status === 'fulfilled' ? 'ready' : 'error'
      for (const id of this.category?.ids ?? []) { const doc = this.others.get(id); if (doc && !others.has(id)) others.set(id, doc) }
      this.others = others
      this.avatars.prune()
      this.wantImages()
    } catch {
      if (this.job === abort && !this.closed && this.allowed()) {
        if (!this.loadedAt) { this.status = 'error'; this.message = '' }
        if (this.discoverStatus === 'loading') this.discoverStatus = 'error'
      }
    } finally {
      reader.close()
      if (this.job === abort) { this.job = null; this.changed() }
    }
  }
  // ChannelExploreCategoryPane: the most subscribed public channels of one category.
  async openCategory(raw: unknown): Promise<void> {
    const id = channelCategoryId(raw)
    if (this.closed || !this.visible || !this.allowed()) throw new Error('Channel tab closed')
    this.categoryJob?.abort()
    const abort = new AbortController()
    this.categoryJob = abort
    const signal = AbortSignal.any([abort.signal, this.auth.signal, AbortSignal.timeout(40000)])
    this.category = { id, status: 'loading', ids: [] }
    this.changed()
    const reader = new FirestoreReader(this.auth)
    try {
      const docs = await reader.query(documents, publicChannels('subscriberCount', categoryLimit, id), signal)
      if (this.categoryJob !== abort || this.closed || !this.allowed()) return
      const ids: string[] = []
      for (const doc of docs) {
        try { const value = decodeChannelSummary(doc, this.uid, false); if (!this.listed.document(value.id)) this.others.set(value.id, doc); ids.push(value.id) } catch { /* skipped */ }
      }
      this.category = { id, status: 'ready', ids }
      this.avatars.prune()
    } catch {
      if (this.categoryJob === abort) this.category = { id, status: 'error', ids: [] }
    } finally {
      reader.close()
      if (this.categoryJob === abort) { this.categoryJob = null; this.changed() }
    }
  }
  closeCategory(): void { this.categoryJob?.abort(); this.categoryJob = null; this.category = null; this.changed() }
  // SR14 #3: the account left the window, whose own close is refused now for an account no longer active.
  leaveWindow(): void { this.closeCategory(); this.media.leaveWindow(); this.opened = null; this.close(); this.hidden.pause() }
  closeAll(): void { this.closed = true; this.pause(true); this.images.close(); this.avatars.close() }
}

