// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import type { ChannelSummary } from '../../shared/channels'
import { channelCategoryId, type ChannelCategoryId, type ChannelHomeChannel, type ChannelHomeImage, type ChannelHomePost, type ChannelHomeSnapshot } from '../../shared/channel-home'
import type { ChannelPostText } from '../../shared/channel-posts'
import { backgroundImageInfo } from '../../shared/background-photo-bytes'
import { comparePosition, positionMilliseconds, type MessagePosition } from '../../shared/model'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { documents, positionValue, ReadFailure, timestamp, type FirestoreDocument, type WireObject } from '../network/firestore-values'
import { callMorseFunction } from '../network/morse-callable'
import { downloadChannelPostMedia } from '../network/channel-post-media'
import { channelPostMedia, channelPostMediaPath } from '../media/channel-post-media-document'
import type { ChannelPostMediaRequest, ChannelPostMediaSnapshot } from '../../shared/channel-post-media'
import { ChannelPostMediaSession, channelVideoAhead } from './channel-post-media'
import type { AheadVideo } from '../media/videos-ahead'
import { ChannelImages } from './channel-images'
import { ChannelPostPictures, type PictureSource } from './channel-post-pictures'
import { decodeChannelPost, publicChannelPosts } from './channel-posts'
import { decodeChannelSummary } from './channels'
import { channelPostLikeState } from './channel-post-like-state'
import { tr } from '../../shared/i18n'
import { channelFeedNeed, type ChannelFeedView } from '../../shared/photo-sizes'

// iOS ChannelFeedView.reload: the newest posts of every subscribed or owned channel in the order they were made,
// refreshed at most once a minute (recentPostsTTL); ChannelService.loadTrendingChannels /
// loadNewChannels (eight each) and loadChannelsByCategory (thirty); ChannelPromoteService.fetchActive.
const recentTTL = 60000
// #891 (contracts/891-channel-feed-more-posts.md): ten of each channel at first — a channel whose last post is older than this many already here waits —
// and ten more at a time as the tab is scrolled down, from the channel whose oldest post read is the newest, until there are none.
const maxFeedChannels = 60, postsPerChannel = 10, firstPosts = 20
// Reads of one scroll to the end, and of one channel to reach what the tab already shows of it.
const readsOfOnce = 6, pagesToJoin = 5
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
// #891: how far down a channel has been read. `end` is the oldest post read; of one not read yet, the time of its last post (nothing of it can be newer).
// `failed`: its first read did not come, so nothing waits for it.
interface ReadTo { end: MessagePosition; name: string; more: boolean; read: boolean; failed?: boolean; refused?: true }
const unreadTo = (at: MessagePosition | null, failed = false): ReadTo => ({ end: { seconds: at?.seconds ?? 0, nanoseconds: at?.nanoseconds ?? 0, id: '\uffff' }, name: '', more: true, read: false, failed })
const newest = (a: FeedPost, b: FeedPost): number => comparePosition(b.post.position, a.post.position)
// A post by its time and the server's order within it; null for a time that cannot be read.
function placeOf(doc: FirestoreDocument): MessagePosition | null {
  const at = doc.fields.createdAt as WireObject | undefined
  try { return at?.timestampValue ? timestamp(at.timestampValue, doc.name.slice(doc.name.lastIndexOf('/') + 1)) : null } catch { return null }
}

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
  private readonly reads = new Map<string, ReadTo>()
  private moreJob: AbortController | null = null
  private moreFailed = false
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
  private loadedSignature: string | null = ''
  private jobSignature = ''
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly listed: ListedChannels,
    private readonly allowed: () => boolean, private readonly changed: () => void, since: (() => Promise<number | null>) | null = null,
    private readonly hidden: HiddenFeedPosts = nothingHidden, private readonly reader: () => FirestoreReader = () => new FirestoreReader(auth)) {
    this.avatars = new ChannelImages(auth, id => this.otherDocument(id), changed)
    this.images = new ChannelPostPictures(auth, key => this.imageSource(key), changed, '__channel-home-image', since)
    this.media = new ChannelPostMediaSession(auth, request => this.mediaSource(request), changed, '__channel-home-media')
  }
  private postOf(request: { channelId: string; postId: string }): FeedPost | null {
    const same = (item: FeedPost | null): boolean => item?.channelId === request.channelId && item.post.id === request.postId
    return [...this.boosted, ...this.feed].find(same) ?? (same(this.opened) ? this.opened : null)
  }
  // #993: a post of the feed, or the one open from it, to share.
  feedPost(channelId: string, postId: string): FirestoreDocument | null {
    return this.closed || !this.allowed() || this.hidden.has(channelId, postId) ? null : this.postOf({ channelId, postId })?.doc ?? null
  }
  private mediaSource(request: ChannelPostMediaRequest): string {
    const item = this.closed || !this.allowed() || this.hidden.has(request.channelId, request.postId) ? null : this.postOf(request)
    const path = item && channelPostMediaPath(item.doc, request.channelId, request.index, request.presentation)
    if (!path) throw new Error('Post media unavailable')
    return path
  }
  // #453: the same file, for the one that plays in its card.
  film(request: ChannelPostMediaRequest): AheadVideo | null {
    try { return channelVideoAhead(this.auth, this.mediaSource({ ...request, presentation: 'video' }), request.postId) } catch { return null }
  }
  get viewer(): { postId: string | null; media: ChannelPostMediaSnapshot | null } {
    const item = this.closed || !this.allowed() || !this.opened || this.hidden.has(this.opened.channelId, this.opened.post.id) ? null : this.opened
    return { postId: item?.post.id ?? null, media: this.media.snapshot }
  }
  openMedia(request: ChannelPostMediaRequest): Promise<void> { this.opened = this.postOf(request); this.refreshPost(request.channelId, request.postId); return this.media.load(request) }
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
  private readonly likes = new WeakMap<FirestoreDocument, ReturnType<typeof channelPostLikeState>['info']>()
  private likesOf(doc: FirestoreDocument): ReturnType<typeof channelPostLikeState>['info'] {
    let info = this.likes.get(doc)
    if (!info) { info = channelPostLikeState(doc, this.uid).info; this.likes.set(doc, info) }
    return info
  }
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
  // #891: a post is drawn once every channel has been read down to its time, so that none comes in above it later: down to the newest of the ends
  // of the channels with more to read. One whose first read failed is not waited for.
  private line(): MessagePosition | null {
    const listed = new Set(this.listed.items().map(item => item.id))
    let line: MessagePosition | null = null
    for (const [id, to] of this.reads) if (to.more && !to.failed && (!listed.size || listed.has(id)) && (!line || comparePosition(to.end, line) > 0)) line = to.end
    return line
  }
  // What the first list shows of what was read: promoted posts, then every channel's in order, without the hidden ones.
  private shown(): { boosted: FeedPost[]; feed: FeedPost[] } {
    const drawn = (item: FeedPost): boolean => !this.hidden.has(item.channelId, item.post.id), line = this.line()
    return { boosted: this.boosted.filter(drawn), feed: this.feed.filter(item => drawn(item) && (!line || comparePosition(item.post.position, line) >= 0)) }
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
      const likes = this.likesOf(item.doc)
      return [{ channelId: item.channelId, id: post.id, text: post.text, position: post.position, mediaCount: post.mediaCount,
        image: this.images.snapshot(`${item.channelId}/${post.id}`), pages: this.pagesOf(item), revision: post.revision, media: this.mediaOf(item).map(({ path: _path, videoPath: _videoPath, ...each }) => ({ ...each, blur: '' })), likeCount: likes.status === 'ready' ? likes.count : post.likeCount, commentCount: post.commentCount,
        liked: likes.status === 'ready' ? likes.selected : null, visibility: post.visibility, promoted: item.promoted, own: post.own, ...(post.byChannel ? { byChannel: true as const } : {}) }]
    })
    // ChannelFeedState.feedSubscribedStrip: subscribed channels, then channels the feed shows.
    const strip = [...new Set([...items.filter(item => !item.owned).map(item => item.id), ...shown.feed.map(item => item.channelId)])]
    const referenced = [...new Set([...posts.map(post => post.channelId), ...strip])]
    const mine = items.find(item => item.owned)
    // While the account's channel list is being read (again), the tab shows loading rather than «아직 채널이 없어요».
    const listReady = this.listed.status() === 'ready' && !this.listed.items().some(item => item.status === 'loading')
    return {
      status: listReady ? this.status : 'loading', more: this.moreState, message: this.message, mine: mine ? channel(mine.id) : null, subscribed: list(strip), posts, channels: list(referenced),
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
    const reader = this.reader()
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
    this.askUnread()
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
    this.moreJob?.abort(); this.moreJob = null; this.moreFailed = false
    this.categoryJob?.abort(); this.categoryJob = null
    if (forget) {
      this.images.clear(); this.avatars.clear(); this.turned.clear(); this.media.clear(); this.opened = null
      this.feed = []; this.reads.clear(); this.boosted = []; this.others.clear(); this.trending = []; this.newest = []; this.promoted = []
      this.category = null; this.loadedAt = 0; this.status = 'loading'; this.discoverStatus = 'loading'
    }
  }
  resume(): void {
    if (!this.visible) return
    this.hidden.resume()
    this.askUnread()
    if (this.category?.status === 'error') void this.openCategory(this.category.id).catch(() => {})
  }
  // The minute the tab holds is not for a list of channels to explore that could not be read (no line): it is asked for again.
  private askUnread(): void { if (this.discoverStatus === 'error') this.loadedSignature = null; this.schedule(false) }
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
  // #451: the ones an account hid do not count among a channel's first ten.
  private perChannel(channelId: string): number { return postsPerChannel + Math.min(20, this.hidden.count(channelId)) }
  // #451: a post hidden (or shown again): the list is drawn anew; near its end the next ones are asked for as when it is scrolled down.
  hiddenChanged(_channelId: string | null): void { if (!this.closed && this.visible && this.allowed()) this.wantImages() }
  private postsOf(channelId: string, limit: number, after: ReadTo | null, reader: FirestoreReader, signal: AbortSignal): Promise<FirestoreDocument[]> {
    return reader.query(`${documents}/channels/${channelId}`, { from: [{ collectionId: 'posts' }],
      orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }, { field: { fieldPath: '__name__' }, direction: 'DESCENDING' }],
      ...(after?.read ? { startAt: { before: false, values: [positionValue(after.end), { referenceValue: after.name }] } } : {}), limit: { value: limit } }, signal)
  }
  // The query succeeded as this member, so both public and subscriber posts are readable. A malformed post stays out.
  private decoded(channelId: string, docs: FirestoreDocument[]): FeedPost[] {
    return docs.flatMap(doc => { try { return [{ channelId, doc, post: decodeChannelPost(doc, channelId, 'member', this.uid), promoted: false, scope: 'member' as const }] } catch { return [] } })
  }
  private readTo(docs: FirestoreDocument[], limit: number): ReadTo {
    for (let index = docs.length - 1; index >= 0; index--) { const end = placeOf(docs[index]!); if (end) return { end, name: docs[index]!.name, more: docs.length >= limit, read: true } }
    return { ...unreadTo(null), more: false, read: true }
  }
  // Whether what was read of a channel before goes on right under `end`.
  private joins(channelId: string, end: MessagePosition): boolean {
    const top = this.reads.get(channelId)?.read ? this.feed.find(item => item.channelId === channelId) : undefined
    return top !== undefined && comparePosition(end, top.post.position) <= 0
  }
  // A channel's newest posts read again: they replace what was held of the same time, so a deleted one goes and every count is the new one; what
  // was read further down before stays under them.
  private takeFirst(channelId: string, docs: FirestoreDocument[], to: ReadTo, anew: boolean): void {
    const old = this.reads.get(channelId), before = this.feed.filter(item => item.channelId === channelId)
    const kept = !anew && to.more && old?.read && this.joins(channelId, to.end) && comparePosition(old.end, to.end) < 0
    const older = kept ? before.filter(item => comparePosition(item.post.position, to.end) < 0) : []
    // Refused further down, and read now: it is asked again from there.
    this.reads.set(channelId, !kept ? to : old.refused ? { ...old, more: true, refused: undefined } : old)
    this.feed = [...this.feed.filter(item => item.channelId !== channelId), ...this.decoded(channelId, docs), ...older].sort(newest)
  }
  private takeMore(channelId: string, docs: FirestoreDocument[], to: ReadTo): void {
    const held = new Set(this.feed.filter(item => item.channelId === channelId).map(item => item.post.id))
    this.reads.set(channelId, to)
    this.feed = [...this.feed, ...this.decoded(channelId, docs).filter(item => !held.has(item.post.id))].sort(newest)
  }
  // The channel to read on: the one whose end is the newest; those whose first read failed after all others.
  private nextToRead(): [string, ReadTo] | null {
    const listed = new Set(this.listed.items().filter(item => item.status === 'ready').map(item => item.id))
    return [...this.reads].filter(([id, to]) => to.more && listed.has(id))
      .sort(([, a], [, b]) => Number(a.failed ?? false) - Number(b.failed ?? false) || comparePosition(b.end, a.end))[0] ?? null
  }
  private get moreState(): ChannelHomeSnapshot['more'] {
    return !this.loadedAt ? 'end' : this.moreJob ? 'loading' : this.moreFailed ? 'error' : this.nextToRead() ? 'ready' : 'end'
  }
  // #891: the tab was scrolled near its end, or «다시 시도» was pressed there.
  more(): void { if (!this.closed && this.visible && this.allowed() && this.loadedAt && !this.moreJob && this.nextToRead()) void this.readMore() }
  private async readMore(): Promise<void> {
    const abort = new AbortController(), signal = AbortSignal.any([abort.signal, this.auth.signal, AbortSignal.timeout(40000)]), had = this.shown().feed.length
    this.moreJob = abort; this.moreFailed = false
    this.changed()
    const reader = this.reader()
    try {
      for (let reads = 0; reads < readsOfOnce && this.shown().feed.length < had + postsPerChannel; reads++) {
        const next = this.nextToRead()
        if (!next) break
        const [channelId, from] = next, limit = from.read ? postsPerChannel : this.perChannel(channelId)
        let docs: FirestoreDocument[]
        try { docs = await this.postsOf(channelId, limit, from, reader, signal) } catch (error) {
          // A channel that may no longer be read holds up none of the others.
          if (!signal.aborted && error instanceof ReadFailure && error.code === 'permission') { if (this.reads.get(channelId) === from) this.reads.set(channelId, { ...from, more: false, refused: true }); continue }
          throw error
        }
        if (this.moreJob !== abort || this.closed || !this.allowed()) return
        // Read anew meanwhile (load): this page may not follow it any more.
        if (this.reads.get(channelId) === from) this.takeMore(channelId, docs, this.readTo(docs, limit))
      }
      this.wantImages()
    } catch {
      if (this.moreJob === abort) this.moreFailed = true
    } finally {
      reader.close()
      if (this.moreJob === abort) { this.moreJob = null; this.changed() }
    }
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
    void this.load(signature, force)
  }
  private async load(signature: string, force: boolean): Promise<void> {
    const abort = new AbortController()
    this.job = abort
    this.jobSignature = signature
    const signal = AbortSignal.any([abort.signal, this.auth.signal, AbortSignal.timeout(90000)])
    const current = (): void => { signal.throwIfAborted(); if (this.closed || this.job !== abort || !this.allowed()) throw new Error('Channel tab changed') }
    const reader = this.reader()
    if (this.discoverStatus === 'error' && !this.trending.length && !this.newest.length) { this.discoverStatus = 'loading'; this.changed() }
    if (!this.loadedAt) { this.status = 'loading'; this.changed() }
    try {
      const items = this.listed.items().filter(item => item.status === 'ready').slice(0, maxFeedChannels)
      const listedIds = new Set(items.map(item => item.id))
      await this.hidden.ready(hiddenWait)
      current()
      // Asked for by hand, what was read further down is read again as the tab is scrolled; by itself, the place stays as it is.
      const floor = force ? null : this.shown().feed.at(-1)?.post.position ?? null, places: MessagePosition[] = []
      const last = new Map(items.map(item => { const doc = this.listed.document(item.id), at = doc?.fields.lastPostAt as WireObject | undefined; try { return [item.id, at?.timestampValue ? timestamp(at.timestampValue, '\uffff') : null] } catch { return [item.id, null] } }))
      const found = new Map<string, { docs: FirestoreDocument[]; to: ReadTo } | 'later' | 'failed' | 'refused'>()
      // A channel whose last post is older than a screen of posts already here is read when the tab is scrolled to it.
      const later = (id: string): boolean => {
        const at = last.get(id), top = this.reads.get(id)?.read ? this.feed.find(item => item.channelId === id) : undefined
        return at != null && places.filter(place => comparePosition(place, at) > 0).length >= firstPosts && (!floor || comparePosition(at, floor) <= 0) &&
          (!top || comparePosition({ ...top.post.position, id: '\uffff' }, at) >= 0)
      }
      const order = [...items].sort((a, b) => { const x = last.get(a.id), y = last.get(b.id); return !x || !y ? Number(Boolean(x)) - Number(Boolean(y)) : comparePosition(y, x) })
      await each(order, 6, async ({ id }) => {
        if (later(id)) { found.set(id, 'later'); return }
        try {
          const limit = this.perChannel(id), docs = await this.postsOf(id, limit, null, reader, signal)
          current()
          let to = this.readTo(docs, limit)
          // Many new ones since: read on until they reach what the tab shows, so nothing on screen goes.
          for (let page = 1; floor && to.more && page < pagesToJoin && !this.joins(id, to.end) && comparePosition(to.end, floor) > 0; page++) {
            const next = await this.postsOf(id, postsPerChannel, to, reader, signal)
            current()
            docs.push(...next); to = next.length ? this.readTo(next, postsPerChannel) : { ...to, more: false }
          }
          found.set(id, { docs, to })
          for (const doc of docs) { const place = placeOf(doc); if (place) places.push(place) }
        } catch (error) { if (signal.aborted) throw error; found.set(id, error instanceof ReadFailure && error.code === 'permission' ? 'refused' : 'failed') }
      })
      current()
      // A channel that did not come keeps what the tab had of it; one that may not be read, or was left, goes.
      for (const id of [...this.reads.keys()]) if (!found.has(id) || found.get(id) === 'refused') this.reads.delete(id)
      this.feed = this.feed.filter(item => this.reads.has(item.channelId))
      for (const [id, what] of found) {
        const had = this.reads.get(id)?.read === true
        if (typeof what === 'object') this.takeFirst(id, what.docs, what.to, force)
        else if (what === 'failed') { if (!had) this.reads.set(id, unreadTo(last.get(id) ?? null, true)) }
        else if (what === 'later' && (force || !had)) { this.reads.set(id, unreadTo(last.get(id)!)); this.feed = this.feed.filter(item => item.channelId !== id) }
      }
      this.moreFailed = false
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
      // One that could not be read keeps what it had, and is not taken for an empty one.
      const kept = [...trending.status === 'fulfilled' ? [] : this.trending, ...newest.status === 'fulfilled' ? [] : this.newest]
      if (trending.status === 'fulfilled') this.trending = trending.value
      if (newest.status === 'fulfilled') this.newest = newest.value
      this.discoverStatus = trending.status === 'fulfilled' && newest.status === 'fulfilled' ? 'ready' : 'error'
      for (const id of [...kept, ...this.category?.ids ?? []]) { const doc = this.others.get(id); if (doc && !others.has(id)) others.set(id, doc) }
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
    const reader = this.reader()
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

