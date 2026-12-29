import type { ChannelShareRequest } from '../../shared/channel-share'
import { ChannelPostVisibilityEditor } from './channel-post-visibility'
import type { PostVisibilityRequest } from '../../shared/channel-post-visibility'
import { validatePostVisibility, type PostVisibilitySource } from '../network/channel-post-visibility-write'
import type { PostRemovalTarget } from '../../shared/channel-post-removal'
import type { PostCreationSource } from '../network/channel-post-creation-write'
import { channelPostAuthoring } from './channel-post-authoring'
import { ChannelPostPinResolutionEditor } from './channel-post-pin-resolution'
import type { ChannelPostPinResolution } from '../../shared/channel-post-pin-resolution'
import type { PinResolutionWriteSource } from '../network/channel-post-pin-resolution-write'
import { ChannelPostExtraPinEditor } from './channel-post-extra-pin'
import type { ChannelPostExtraPinRequest } from '../../shared/channel-post-extra-pin'
import type { ExtraPinWriteSource } from '../network/channel-post-extra-pin-write'
import { ChannelPostPinEditor } from './channel-post-pin'
import type { ChannelPostPinEdit } from '../../shared/channel-post-pin-edit'
import type { ChannelPinWriteSource } from '../network/channel-post-pin-write'
import { documentVersion } from '../network/firestore-values'
import { channelPinReference, channelPostPinFlag, channelPostPinInfo } from './channel-post-pins'
import { editablePostText } from '../network/channel-post-text-write'
import { ChannelComments, type CommentSource } from './channel-comments'
import type { ChannelCommentsRequest } from '../../shared/channel-comments'
import { channelPostLikeState } from './channel-post-like-state'
import { ChannelListUnavailable } from './channel-list-availability'
import { ChannelPostMediaSession, channelVideoAhead } from './channel-post-media'
import type { AheadVideo } from '../media/videos-ahead'
import type { ChannelPostMediaRequest } from '../../shared/channel-post-media'
import { channelPostMedia, channelPostMediaPath, channelPostRevision } from '../media/channel-post-media-document'
import { ChannelPostPictures, type PictureSource } from './channel-post-pictures'
import type { ChannelPostsRequest, ChannelPostsSnapshot, ChannelPostText } from '../../shared/channel-posts'
import { comparePosition, type MessagePosition } from '../../shared/model'
import { identifier } from '../../shared/validation'
import type { FirestoreReader, ReadCredentials, WatchResumeToken } from '../network/firestore-rpc'
import { childId, documents, numberField, stringField, timestamp, type FirestoreDocument } from '../network/firestore-values'
import { tr } from '../../shared/i18n'
import { channelPostCopyable, channelPostWords } from './forward-media-share'

export function publicChannelPosts(doc: FirestoreDocument): boolean {
  const type = stringField(doc.fields, 'type', 32)
  // Missing/unknown public flags never grant public-post access.
  return doc.fields.isPublic?.booleanValue === true && (!type || type === 'public')
}
export function decodeChannelPost(doc: FirestoreDocument, channelId: string, scope: 'public' | 'member', uid: string): ChannelPostText {
  const id = childId(doc.name, `${documents}/channels/${channelId}/posts`), f = doc.fields
  const visibility = stringField(f, 'visibility', 32)
  if (stringField(f, 'channelId', 160) !== channelId || !(visibility === 'public' || (scope === 'member' && visibility === 'subscribers')) || !f.createdAt?.timestampValue) throw new Error('Invalid post scope')
  identifier(stringField(f, 'authorId', 160))
  const counter = (key: string): number | null => {
    if (f[key] === undefined) return null
    if (f[key].integerValue === undefined && f[key].doubleValue === undefined) throw new Error('Invalid counter type')
    const value = numberField(f, key)
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid counter')
    return value
  }
  let hasMedia = false
  if (f.mediaKeys !== undefined && f.mediaKeys.nullValue === undefined) {
    if (!f.mediaKeys.arrayValue || typeof f.mediaKeys.arrayValue !== 'object') throw new Error('Invalid media metadata')
    const values = (f.mediaKeys.arrayValue as { values?: unknown }).values
    if (values !== undefined && !Array.isArray(values)) throw new Error('Invalid media metadata')
    hasMedia = Array.isArray(values) && values.length > 0
  }
  const media = channelPostMedia(doc, channelId)
  const likes = channelPostLikeState(doc, uid).info
  // Review 11-30 18:0x ③: whether a subscribers-only post can go into chats at all — as copies of its media or as its words
  // (the forward's own rules, session.ts forwardChannelPostLink) — so the menu offers «전달» only then, as tdesktop leaves
  // Forward out of an item that cannot go (history_view_context_menu.cpp:598, :612).
  const text = stringField(f, 'text', 100000)
  const forwardsAsCopy = channelPostCopyable(doc, channelId, text) || channelPostWords(doc, text) !== null
  return { pinFlag: channelPostPinFlag(doc), own: stringField(f, 'authorId', 160) === uid, ...(stringField(f, 'authorId', 160) === channelId ? { byChannel: true as const } : {}), editableText: editablePostText(doc), edited: f.editedAt?.timestampValue !== undefined && f.editedAt.timestampValue !== null, likes, visibility: visibility as 'public' | 'subscribers', openToAll: f.openToAll?.booleanValue === true, ...(typeof f.openToAll?.booleanValue === 'boolean' ? { asked: true as const } : {}), id, revision: channelPostRevision(doc), mediaCount: media.count, media: media.items.map(({ path: _path, videoPath: _videoPath, ...item }) => item), position: timestamp(f.createdAt.timestampValue, id), text, forwardsAsCopy, hasMedia,
    pinned: f.isPinned?.booleanValue === true, likeCount: likes.storedCount, commentCount: counter('commentCount') }
}

type PostScope = 'public' | 'member'
interface PostPolicy { channel: FirestoreDocument; admin: FirestoreDocument | undefined; ownerId: string; subscriber: boolean; administrator: boolean; publicChannel: boolean }
// Before the window says which posts it shows: the first picture of the newest ones, which its grid draws first.
const firstPosts = 12

// #638 (the user, 12-24: «채널 나갔다 들어올 때마다 사진 계속 다시그리는데»): what a channel showed when it was left, for this session — opened again it
// is there at once, and the watches begun anew replace it, as tdesktop draws the History it holds while it reads what came since. Let go with
// the access that read it, and by the lock.
// With the token of the snapshot they came in, as a room's (kept-histories.ts): the server is asked only for what changed since.
interface KeptPosts { rows: Map<string, FirestoreDocument>; token: WatchResumeToken | null; policy: PostPolicy; scope: PostScope; shown: Map<string, boolean> }
const keptChannels = 8

export class ChannelPosts {
  readonly visibilityEditor: ChannelPostVisibilityEditor
  readonly pinResolutionEditor: ChannelPostPinResolutionEditor
  readonly extraPinEditor: ChannelPostExtraPinEditor
  readonly pinEditor: ChannelPostPinEditor
  readonly comments: ChannelComments
  readonly media: ChannelPostMediaSession
  readonly pictures: ChannelPostPictures
  private rows = new Map<string, FirestoreDocument>()
  private token: WatchResumeToken | null = null
  private value: ChannelPostsSnapshot | null = null
  private stop: (() => void) | null = null
  private stopPolicy: (() => void) | null = null
  private policy: PostPolicy | null = null
  private reader: FirestoreReader | null = null
  private generation = 0
  private feedGeneration = 0
  private readonly kept = new Map<string, KeptPosts>()
  // What is shown is what was kept: the watches have not answered yet, and their «loading» takes nothing away.
  private fromKept = false
  constructor(private readonly uid: string, private readonly auth: ReadCredentials,
    private readonly source: (id: string) => { doc: FirestoreDocument; reader: FirestoreReader }, private readonly changed: () => void) { this.visibilityEditor = new ChannelPostVisibilityEditor(uid, auth, (request, exact) => this.visibilitySource(request, exact)); this.pinResolutionEditor = new ChannelPostPinResolutionEditor(uid, auth, (request, exact) => this.pinResolutionSource(request, exact)); this.extraPinEditor = new ChannelPostExtraPinEditor(uid, auth, (request, exact) => this.extraPinSource(request, exact)); this.pinEditor = new ChannelPostPinEditor(uid, auth, (request, exact) => this.pinSource(request, exact)); this.media = new ChannelPostMediaSession(auth, request => this.mediaSource(request), changed); this.pictures = new ChannelPostPictures(auth, key => this.pictureSource(key), changed, '__channel-post-picture'); this.comments = new ChannelComments(uid, auth, (request, exact) => this.commentSource(request, exact), changed) }
  // The open channel's posts among `ids`, with the moments they were posted (for its read mark).
  seenPosts(channelId: string, ids: readonly string[]): { id: string; position: MessagePosition; own: boolean }[] {
    const value = this.value
    if (!value || value.status !== 'ready' || value.channelId !== channelId) return []
    return value.posts.filter(post => ids.includes(post.id)).map(post => ({ id: post.id, position: { ...post.position }, own: post.own }))
  }
  get snapshot(): ChannelPostsSnapshot | null {
    const value = this.value
    if (!value) return null
    try {
      this.base(value.channelId)
      if (value.status === 'ready') this.validate(value.channelId)
      return { ...value, ...(value.status === 'ready' && this.fromKept ? { kept: true as const } : {}), authoring: value.status === 'ready' && this.policy ? channelPostAuthoring(this.uid, value.channelId, this.base(value.channelId).doc, this.policy.channel, this.policy.admin) : null, pins: value.status === 'ready' ? channelPostPinInfo(this.base(value.channelId).doc, value.posts, this.uid) : null, comments: this.comments.snapshot, media: this.media.snapshot,
        posts: value.posts.map(post => ({ ...post, likes: { ...post.likes }, position: { ...post.position },
          media: post.media.map(item => ({ ...item, picture: this.pictures.snapshot(`${value.channelId}/${post.id}/${item.index}`) })) })) }
    } catch (error) {
      // A list that is only being read is not a refusal, and this screen is opened from places the channels tab
      // is not beside (`startPolicy`): it waits, as it does for any other read.
      const waiting = error instanceof ChannelListUnavailable
      return { ...value, authoring: null, pins: null, status: waiting ? 'loading' : 'blocked', scope: null, comments: null, posts: [], media: null,
        message: waiting ? tr('내 채널 목록을 확인하고 있습니다.') : tr('지금은 이 채널의 게시물을 볼 수 없어요. 채널을 다시 열어 주세요.') }
    }
  }
  private base(id: string): { doc: FirestoreDocument; reader: FirestoreReader } {
    this.auth.signal.throwIfAborted()
    const source = this.source(id)
    if (this.reader && this.reader !== source.reader) throw new Error('Channel read lifetime changed')
    return source
  }
  private scope(id: string): PostScope | null {
    const current = this.base(id), policy = this.policy
    if (!policy) return null
    if ((policy.ownerId === this.uid && stringField(current.doc.fields, 'ownerId', 160) === this.uid) || policy.subscriber || policy.administrator) return 'member'
    return policy.publicChannel && publicChannelPosts(current.doc) ? 'public' : null
  }
  private validate(id: string): PostScope {
    const scope = this.scope(id)
    if (!scope || this.value?.scope !== scope) throw new Error('Post access changed')
    return scope
  }
  // The pictures a post shows in the channel: the same objects an opened post reads, through the same grant.
  private pictureSource(key: string): PictureSource {
    const value = this.value, [channelId, postId, rawIndex] = key.split('/')
    if (!value || value.status !== 'ready' || !channelId || !postId || value.channelId !== channelId) throw new Error('Post picture unavailable')
    const scope = this.validate(channelId), doc = this.rows.get(`${documents}/channels/${channelId}/posts/${postId}`)
    if (!doc) throw new Error('Post picture unavailable')
    decodeChannelPost(doc, channelId, scope, this.uid)
    const item = channelPostMedia(doc, channelId).items[Number(rawIndex)]
    if (!item?.path || item.kind === 'unsupported') throw new Error('Post picture unavailable')
    return { path: item.path, video: item.kind === 'video', postId, blur: item.blur, width: item.width ?? 0, height: item.height ?? 0 }
  }
  // #619 S12: what is painted asks for itself (tdesktop history_view_photo.cpp:354-355, overview_layout.cpp:454-455), so the window
  // says which posts are on screen, and one screen around them: `all` for one drawn whole (a card, the pinned post, an opened
  // post), else the one picture its tile draws. It was the newest 40 pictures, four of a post, however far one scrolled. What
  // was shown once stays wanted while the channel is open, the newest shown first.
  private shown = new Map<string, boolean>()
  showPictures(requestId: string, posts: readonly { id: string; all: boolean }[]): void {
    if (this.value?.requestId !== requestId) return
    for (const post of [...posts].reverse()) { const all = post.all || this.shown.get(post.id) === true; this.shown.delete(post.id); this.shown.set(post.id, all) }
    this.wantPictures(); this.changed()
  }
  private wantPictures(): void {
    const value = this.value
    if (!value || value.status !== 'ready') { this.pictures.setWanted([]); return }
    const byId = new Map(value.posts.map(post => [post.id, post])), keys: string[] = []
    const want = (id: string, all: boolean): void => {
      const items = byId.get(id)?.media.filter(item => item.available && item.kind !== 'unsupported') ?? []
      for (const item of all ? items : items.slice(0, 1)) keys.push(`${value.channelId}/${id}/${item.index}`)
    }
    for (const [id, all] of [...this.shown].reverse()) want(id, all)
    for (const post of value.posts.filter(post => post.media.length).slice(0, firstPosts)) want(post.id, false)
    this.pictures.setWanted(keys)
  }
  // #163: a video of a post on screen, as opening it would read it; null when it cannot be opened now.
  videoAhead(request: ChannelPostMediaRequest): AheadVideo | null {
    try { return request.presentation === 'video' ? channelVideoAhead(this.auth, this.mediaSource(request), request.postId) : null } catch { return null }
  }
  private mediaSource(request: ChannelPostMediaRequest): string {
    const value = this.value
    if (!value || value.status !== 'ready' || value.requestId !== request.requestId || value.channelId !== request.channelId) throw new Error('Post selection unavailable')
    const scope = this.validate(request.channelId)
    const doc = this.rows.get(`${documents}/channels/${request.channelId}/posts/${request.postId}`)
    // B566: a like or a new comment count does not close what is open (channelPostMediaPath).
    if (!doc) throw new Error('Post changed')
    decodeChannelPost(doc, request.channelId, scope, this.uid)
    const path = channelPostMediaPath(doc, request.channelId, request.index, request.presentation)
    if (!path) throw new Error('Post media unavailable')
    return path
  }
  reviewSource(request: PostRemovalTarget): { channel: FirestoreDocument; post: FirestoreDocument } {
    if (this.value?.requestId !== request.requestId || this.value.channelId !== request.channelId || this.value.status !== 'ready') throw new Error(tr('현재 게시물 검토를 다시 열어 주세요.'))
    const channel = this.base(request.channelId).doc, post = this.creationSource(request)
    if (documentVersion(channel) !== request.channelVersion || channelPostRevision(post) !== request.revision || stringField(post.fields, 'authorId', 160) !== this.uid) throw new Error(tr('검토한 본인 게시물 또는 채널이 변경되었습니다.'))
    return { channel, post }
  }
  postObservationScope(channelId: string, doc?: FirestoreDocument | null): string {
    if (this.value?.channelId !== channelId || this.value.status !== 'ready') throw new Error(tr('현재 채널 게시물을 먼저 불러와 주세요.'))
    const scope = this.validate(channelId)
    if (doc) {
      // Never disclose even a comparison outside the currently readable visibility scope.
      const visibility = doc.fields.visibility?.stringValue
      if (visibility !== 'public' && !(scope === 'member' && visibility === 'subscribers')) throw new Error(tr('현재 게시물의 공개 범위를 확인할 수 없습니다.'))
    }
    return JSON.stringify([this.generation, this.feedGeneration, this.value.requestId, channelId, scope])
  }
  authoringSource(channelId: string): PostCreationSource {
    if (this.value?.channelId !== channelId || this.value.status !== 'ready' || !this.policy) throw new Error(tr('현재 채널 게시물을 먼저 불러와 주세요.'))
    this.validate(channelId)
    const channel = this.base(channelId).doc, info = channelPostAuthoring(this.uid, channelId, channel, this.policy.channel, this.policy.admin)
    if (!info || info.permission !== 'allowed') throw new Error(tr('현재 글 작성 권한을 확인할 수 없습니다.'))
    return { channel, admin: this.policy.admin }
  }
  shareSource(request: ChannelShareRequest): void {
    if (!request.post || this.value?.requestId !== request.requestId) throw new Error(tr('현재 게시물 목록에서 공유 대상을 다시 선택해 주세요.'))
    const post = this.creationSource({ channelId: request.channelId, postId: request.post.id })
    decodeChannelPost(post, request.channelId, 'public', this.uid)
    if (channelPostRevision(post) !== request.post.revision) throw new Error(tr('현재 공개 게시물이 변경되었습니다. 공유 내용을 다시 확인해 주세요.'))
  }
  // Backlog #37 ①-가: a post to forward is one this account reads — a public post, or a subscribers-only one this list holds
  // for a member — at the revision the box was opened on. Its link stays public only (shareSource).
  forwardSource(request: ChannelShareRequest): { doc: FirestoreDocument; post: ChannelPostText } {
    if (!request.post || this.value?.requestId !== request.requestId) throw new Error(tr('현재 게시물 목록에서 공유 대상을 다시 선택해 주세요.'))
    const doc = this.creationSource({ channelId: request.channelId, postId: request.post.id })
    const post = decodeChannelPost(doc, request.channelId, 'member', this.uid)
    if (channelPostRevision(doc) !== request.post.revision) throw new Error(tr('현재 게시물이 변경되었습니다. 전달할 게시물을 다시 확인해 주세요.'))
    return { doc, post }
  }
  // #993: the post as the channel on screen has it, whatever list of it the share was opened from; null for another channel's.
  listed(channelId: string, postId: string): FirestoreDocument | null {
    try { return this.creationSource({ channelId, postId }) } catch { return null }
  }
  creationSource(target: { channelId: string; postId: string }): FirestoreDocument {
    const value = this.value
    if (!value || value.status !== 'ready' || value.channelId !== target.channelId) throw new Error(tr('현재 게시물을 다시 불러와 주세요.'))
    const scope = this.validate(target.channelId), doc = this.rows.get(`${documents}/channels/${target.channelId}/posts/${target.postId}`)
    if (!doc) throw new Error(tr('현재 게시물을 찾을 수 없습니다.'))
    decodeChannelPost(doc, target.channelId, scope, this.uid)
    return doc
  }
  private commentSource(request: ChannelCommentsRequest, exact: boolean): CommentSource {
    const value = this.value
    if (!value || value.status !== 'ready' || value.requestId !== request.requestId || value.channelId !== request.channelId) throw new Error('Post selection unavailable')
    const scope = this.validate(request.channelId), doc = this.rows.get(`${documents}/channels/${request.channelId}/posts/${request.postId}`)
    if (!doc || (exact && channelPostRevision(doc) !== request.revision)) throw new Error('Post changed')
    decodeChannelPost(doc, request.channelId, scope, this.uid)
    const { reader, doc: channel } = this.base(request.channelId)
    return { reader, post: doc, channel }
  }
  private visibilitySource(request: PostVisibilityRequest, exact: boolean): PostVisibilitySource {
    if (this.value?.requestId !== request.requestId || this.value.channelId !== request.channelId || this.value.status !== 'ready') throw new Error(tr('현재 채널 게시물을 다시 확인해 주세요.'))
    const channel = this.base(request.channelId).doc, post = this.creationSource(request)
    if (stringField(channel.fields, 'ownerId', 160) !== this.uid || stringField(post.fields, 'authorId', 160) !== this.uid) throw new Error(tr('현재 채널 소유자·게시물 작성자를 확인해 주세요.'))
    const source = { channel, post }
    if (exact) validatePostVisibility(this.uid, request, source)
    return source
  }
  private pinResolutionSource(request: ChannelPostPinResolution, exact: boolean): PinResolutionWriteSource {
    const value = this.value
    if (!value || value.status !== 'ready' || value.requestId !== request.requestId || value.channelId !== request.channelId) throw new Error(tr('현재 게시물 목록을 다시 확인해 주세요.'))
    const channel = this.base(request.channelId).doc, post = this.creationSource(request)
    if (stringField(channel.fields, 'ownerId', 160) !== this.uid) throw new Error(tr('현재 채널 소유자만 고정 정보를 변경할 수 있습니다.'))
    if (exact) {
      const reference = channelPinReference(channel)
      if (documentVersion(channel) !== request.channelVersion || reference.status !== 'known' || reference.postId !== request.postId || channelPostRevision(post) !== request.revision || editablePostText(post) === null || channelPostPinFlag(post) !== 'unpinned') throw new Error(tr('현재 채널 지정 대상과 꺼진 고정 표시가 변경되었습니다.'))
    }
    return { channel, post }
  }
  private extraPinSource(request: ChannelPostExtraPinRequest, exact: boolean): ExtraPinWriteSource {
    const value = this.value
    if (!value || value.status !== 'ready' || value.requestId !== request.requestId || value.channelId !== request.channelId) throw new Error(tr('현재 게시물 목록을 다시 확인해 주세요.'))
    const channel = this.base(request.channelId).doc, post = this.creationSource(request)
    if (stringField(channel.fields, 'ownerId', 160) !== this.uid) throw new Error(tr('현재 채널 소유자만 고정 정보를 변경할 수 있습니다.'))
    if (exact) {
      const reference = channelPinReference(channel)
      if (documentVersion(channel) !== request.channelVersion || reference.status === 'unknown' || reference.postId !== request.referenceId || reference.source !== request.referenceSource || reference.postId === request.postId || channelPostRevision(post) !== request.revision || editablePostText(post) === null || channelPostPinFlag(post) !== 'pinned') throw new Error(tr('현재 채널 대상과 게시물 고정 표시가 변경되었습니다.'))
    }
    return { channel, post }
  }
  private pinSource(request: ChannelPostPinEdit, exact: boolean): ChannelPinWriteSource {
    const value = this.value
    if (!value || value.status !== 'ready' || value.requestId !== request.requestId || value.channelId !== request.channelId) throw new Error(tr('현재 게시물 목록을 다시 확인해 주세요.'))
    this.validate(request.channelId)
    const channel = this.base(request.channelId).doc
    if (stringField(channel.fields, 'ownerId', 160) !== this.uid) throw new Error(tr('현재 채널 소유자만 고정 정보를 변경할 수 있습니다.'))
    const previous = request.previous ? this.creationSource({ channelId: request.channelId, postId: request.previous.postId }) : null
    const next = request.next ? this.creationSource({ channelId: request.channelId, postId: request.next.postId }) : null
    if (exact) {
      const info = channelPostPinInfo(channel, value.posts, this.uid)
      if (info.comparison !== 'compatible' || documentVersion(channel) !== request.channelVersion || info.reference.postId !== (request.previous?.postId ?? null)) throw new Error(tr('현재 고정 정보가 변경되었거나 일치하지 않습니다.'))
      for (const which of ['previous', 'next'] as const) {
        const post = which === 'previous' ? previous : next, expected = request[which]
        if (expected && (!post || channelPostRevision(post) !== expected.revision || editablePostText(post) === null || channelPostPinFlag(post) !== (which === 'previous' ? 'pinned' : 'unpinned'))) throw new Error(tr('고정 대상 게시물이 변경되었습니다.'))
      }
    }
    return { channel, previous, next }
  }
  // The uids in a loaded post's likedBy, for its likers list.
  likerUids(channelId: string, postId: string): string[] | null {
    const value = this.value
    if (!value || value.status !== 'ready' || value.channelId !== channelId) return null
    const doc = this.rows.get(`${documents}/channels/${channelId}/posts/${postId}`)
    return doc ? channelPostLikeState(doc, this.uid).members : null
  }
  private keep(): void {
    const value = this.value
    if (!value) return
    if (value.status !== 'ready' || !value.scope || !this.policy) { if (value.status !== 'loading') this.kept.delete(value.channelId); return }
    this.kept.delete(value.channelId)
    this.kept.set(value.channelId, { rows: new Map(this.rows), token: this.token, policy: this.policy, scope: value.scope, shown: new Map(this.shown) })
    for (const oldest of this.kept.keys()) { if (this.kept.size <= keptChannels) break; this.kept.delete(oldest) }
  }
  // Only what the channel's list and the same reach of this account still give.
  private adopt(): void {
    const value = this.value, kept = value ? this.kept.get(value.channelId) : undefined
    if (!value || !kept) return
    try {
      this.policy = kept.policy
      const scope = this.scope(value.channelId)
      if (scope !== kept.scope) throw new Error('Post access changed')
      const posts = this.decoded(kept.rows, value.channelId, scope)
      this.rows = new Map(kept.rows); this.token = kept.token; value.scope = scope; value.posts = posts; value.status = 'ready'; value.message = ''; this.fromKept = true
      for (const [id, all] of kept.shown) if (!this.shown.has(id)) this.shown.set(id, all)
      this.wantPictures()
    } catch { this.kept.delete(value.channelId); this.policy = null }
  }
  forget(): void { this.kept.clear() }
  private decoded(rows: Map<string, FirestoreDocument>, channelId: string, scope: PostScope): ChannelPostText[] {
    return [...rows.values()].map(doc => decodeChannelPost(doc, channelId, scope, this.uid)).sort((a, b) => comparePosition(b.position, a.position))
  }
  private clearFeed(): void {
    this.fromKept = false
    this.pinEditor.pause(); this.extraPinEditor.pause(); this.pinResolutionEditor.pause(); this.visibilityEditor.pause(); this.comments.clear()
    this.feedGeneration++; this.stop?.(); this.stop = null; this.rows.clear(); this.token = null; this.media.clear()
    // #619 S11 · #616: what was still coming, held back or refused is asked for anew when the channel is opened again.
    this.pictures.setWanted([])
    if (this.value) { this.value.authoring = null; this.value.posts = []; this.value.media = null; this.value.comments = null; this.value.scope = null }
  }
  private startFeed(): void {
    const request = this.value
    if (!request) return
    const source = this.base(request.channelId), scope = this.scope(request.channelId)
    if (scope && this.stop && request.scope === scope) { this.media.prune(); this.pinEditor.prune(); this.extraPinEditor.prune(); this.pinResolutionEditor.prune(); this.visibilityEditor.prune(); this.comments.prune(); return }
    // #996: put out of a public channel, only its public posts are left: what a subscriber saw goes now, not once the public ones have come.
    if (scope === 'public' && this.kept.get(request.channelId)?.scope === 'member') this.kept.delete(request.channelId)
    if (!this.fromKept || !scope || request.scope !== scope) this.clearFeed()
    if (!scope) { this.kept.delete(request.channelId); request.status = 'blocked'; request.message = tr('지금은 이 채널의 게시물을 볼 수 없어요. 채널을 다시 열어 주세요.'); return }
    if (!this.fromKept) { request.scope = scope; request.status = 'loading'; request.message = tr('확인된 접근 범위의 게시물을 불러오고 있습니다.') }
    const generation = this.generation, feedGeneration = this.feedGeneration
    const current = () => generation === this.generation && feedGeneration === this.feedGeneration && this.value === request
    // Explicit known visibility values retain the existing bounded index/query model.
    // Missing or future visibility values never become a permissive fallback.
    const filter = scope === 'public' ? { op: 'EQUAL', value: { stringValue: 'public' } } :
      { op: 'IN', value: { arrayValue: { values: [{ stringValue: 'public' }, { stringValue: 'subscribers' }] } } }
    this.stop = source.reader.watch({ query: { parent: `${documents}/channels/${request.channelId}`, structuredQuery: {
      from: [{ collectionId: 'posts' }], where: { fieldFilter: { field: { fieldPath: 'visibility' }, ...filter } }, limit: { value: 501 }
    } } }, this.auth.signal, {
      resumeToken: token => { if (current()) this.token = token },
      snapshot: rows => {
        if (!current()) return
        this.fromKept = false
        try {
          this.validate(request.channelId)
          if (rows.size > 500) { this.rows.clear(); this.media.clear(); this.pinEditor.pause(); this.extraPinEditor.pause(); this.pinResolutionEditor.pause(); this.visibilityEditor.pause(); this.comments.clear(); request.status = 'limit'; request.posts = []; request.message = tr('게시물이 많아 다 불러오지 못했어요.') }
          else { request.posts = this.decoded(rows, request.channelId, scope); this.rows = new Map(rows); request.status = 'ready'; request.message = ''; this.wantPictures(); this.media.prune(); this.pinEditor.prune(); this.extraPinEditor.prune(); this.pinResolutionEditor.prune(); this.visibilityEditor.prune(); this.comments.prune() }
        } catch { this.rows.clear(); this.media.clear(); this.pinEditor.pause(); this.extraPinEditor.pause(); this.pinResolutionEditor.pause(); this.visibilityEditor.pause(); this.comments.clear(); request.posts = []; request.status = 'error'; request.message = tr('게시물을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.') }
        this.changed()
      },
      // Telegram keeps a channel's posts on screen while the connection comes back; the next consistent snapshot
      // replaces them. Posts on their way or being changed carry on meanwhile (channel-operations.ts).
      reconnecting: () => {},
      state: (state, error) => {
        if (!current() || state === 'ready' || (state === 'loading' && this.fromKept)) return
        this.fromKept = false; this.rows.clear(); this.media.clear(); this.pinEditor.pause(); this.extraPinEditor.pause(); this.pinResolutionEditor.pause(); this.visibilityEditor.pause(); this.comments.clear(); request.posts = []; request.status = state
        request.message = state === 'loading' ? tr('게시물 연결을 확인하고 있습니다.') : tr('게시물을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')
        this.changed()
      }
    }, 501, 8 * 1024 * 1024, this.fromKept && this.token ? { token: this.token, documents: new Map(this.rows) } : undefined, { shared: true })
  }
  open(request: ChannelPostsRequest): void {
    this.keep(); this.clear(); this.shown.clear()
    this.pinEditor.open(request.requestId); this.extraPinEditor.open(request.requestId); this.pinResolutionEditor.open(request.requestId); this.visibilityEditor.open(request.requestId)
    this.value = { ...request, authoring: null, pins: null, comments: null, scope: null, status: 'loading', posts: [], media: null, message: tr('게시물 접근 범위를 확인하고 있습니다.') }
    this.startPolicy()
    this.changed()
  }
  // The channel list may still be being read when this screen is opened — from the chat list, a link, or a window
  // that starts with a channel open. That is not a refusal: the channel is named again as soon as the list arrives
  // (`prune`), the way Telegram's sections wait for the peer to be loaded instead of answering «not yours».
  private startPolicy(): void {
    const request = this.value
    if (!request || this.stopPolicy) return
    let source: ReturnType<ChannelPosts['base']>
    try { source = this.base(request.channelId); this.reader = source.reader }
    catch (error) {
      this.clearFeed(); this.policy = null
      const waiting = error instanceof ChannelListUnavailable
      request.status = waiting ? 'loading' : 'blocked'
      request.message = waiting ? tr('내 채널 목록을 확인하고 있습니다.') : tr('지금은 이 채널의 게시물을 볼 수 없어요. 채널을 다시 열어 주세요.')
      return
    }
    request.status = 'loading'; request.message = tr('게시물 접근 범위를 확인하고 있습니다.')
    this.adopt()
    const root = `${documents}/channels/${request.channelId}`, sub = `${root}/subscribers/${this.uid}`, admin = `${root}/admins/${this.uid}`
    const names = [root, sub, admin], generation = this.generation
    const current = () => generation === this.generation && this.value === request
    this.stopPolicy = source.reader.watch({ documents: { documents: names } }, this.auth.signal, {
      snapshot: rows => {
        if (!current() || !this.value) return
        try {
          this.base(request.channelId)
          if (rows.size > 3 || [...rows].some(([name, doc]) => !names.includes(name) || name !== doc.name)) throw new Error('Unexpected post policy scope')
          const channel = rows.get(root), subscriber = rows.get(sub)
          if (!channel || (subscriber?.fields.uid !== undefined && stringField(subscriber.fields, 'uid', 160) !== this.uid)) throw new Error('Post policy identity conflict')
          this.policy = { channel, admin: rows.get(admin), ownerId: identifier(stringField(channel.fields, 'ownerId', 160)), subscriber: rows.has(sub), administrator: rows.has(admin), publicChannel: publicChannelPosts(channel) }
          this.startFeed()
        } catch { this.policy = null; this.clearFeed(); this.value.status = 'error'; this.value.message = tr('게시물을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.') }
        this.changed()
      },
      // What this account may see in the channel does not change because the watch reconnects: keep it and the feed.
      reconnecting: () => {},
      state: state => {
        // With a policy, «loading» is only this watch beginning: what was kept is on screen (a watch that was current says `reconnecting`).
        if (!current() || !this.value || state === 'ready' || (state === 'loading' && this.policy)) return
        this.policy = null; this.clearFeed(); this.value.status = state
        this.value.message = state === 'loading' ? tr('게시물 접근 범위를 다시 확인하고 있습니다.') : tr('게시물을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')
        this.changed()
      }
    }, 3, 1024 * 1024, undefined, { shared: true })
    if (this.fromKept) this.startFeed()
  }
  prune(): void {
    if (!this.value) return
    try {
      this.base(this.value.channelId)
      if (!this.stopPolicy) { this.startPolicy(); return }
      if (this.policy) this.startFeed()
      this.media.prune()
    }
    catch (error) {
      // The list is only being read again: hold the request, and name the channel once more when it arrives.
      if (error instanceof ChannelListUnavailable) { this.hold(); return }
      const request = this.value; this.clear(); this.kept.delete(request.channelId)
      this.value = { requestId: request.requestId, channelId: request.channelId, authoring: null, pins: null, comments: null, scope: null, status: 'blocked', posts: [], media: null, message: tr('지금은 이 채널의 게시물을 볼 수 없어요. 채널을 다시 열어 주세요.') }
    }
  }
  // The channel list is read again from the start (a refresh, a list that failed, a lock): the open screen's request is
  // kept and its posts let go, and it is named again once the list is back (`prune`). The screen asks for its posts
  // only when it opens, so a request dropped here left it loading for good.
  hold(): void {
    if (!this.value) return
    this.keep(); this.clearFeed(); this.stopPolicy?.(); this.stopPolicy = null; this.policy = null; this.reader = null
    this.value.status = 'loading'; this.value.message = tr('내 채널 목록을 확인하고 있습니다.')
  }
  // Decide-86b N4: the channel whose screen is open (its posts handle), or none.
  get openChannelId(): string | null { return this.value?.channelId ?? null }
  administers(channelId: string): boolean { return this.value?.channelId === channelId && this.policy?.administrator === true }
  dismiss(requestId: string): void { if (this.value?.requestId === requestId) { this.keep(); this.clear(); this.changed() } }
  // SR14 #3: the account left the window, whose own close is refused now for an account no longer active.
  leaveWindow(): void { this.comments.leaveWindow(); this.media.leaveWindow(); if (this.value) this.dismiss(this.value.requestId) }
  clear(): void { if (this.value) { this.pinEditor.dismiss(this.value.requestId); this.extraPinEditor.dismiss(this.value.requestId); this.pinResolutionEditor.dismiss(this.value.requestId); this.visibilityEditor.dismiss(this.value.requestId) }; this.clearFeed(); this.generation++; this.stopPolicy?.(); this.stopPolicy = null; this.policy = null; this.reader = null; this.value = null }
}
