import { ChannelImages } from './channel-images'
import type { PublicChannelPhotosRequest } from '../../shared/channel-public-preview'
import { channelShareText, channelShareURL, publicChannelLinkTarget, type PublicChannelLinkRequest, type ChannelShareRequest } from '../../shared/channel-share'
import { ChannelMembershipReader } from './channel-membership-info'
import type { ChannelPostLikeRequest } from '../../shared/channel-post-like'
import { PublicChannelComments } from './channel-public-comments'
import type { CommentSource } from './channel-comments'
import type { ChannelCommentsRequest } from '../../shared/channel-comments'
import { ChannelPostMediaSession } from './channel-post-media'
import type { ChannelPostMediaRequest } from '../../shared/channel-post-media'
import { channelPostMediaPath, channelPostRevision } from '../media/channel-post-media-document'
import type { FirestoreDocument } from '../network/firestore-values'
import type { PublicChannelPreviewRequest, PublicChannelPreviewSnapshot } from '../../shared/channel-public-preview'
import { comparePosition } from '../../shared/model'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { documents, documentVersion, ReadFailure } from '../network/firestore-values'
import { linkedChannelMetadata, publicChannelMetadata, shareableChannelMetadata } from './channel-discovery-values'
import { decodeChannelPost } from './channel-posts'
import { tr } from '../../shared/i18n'
import { closedChannelMetadata, previewMorseChannel, type ChannelPreviewAnswer } from '../api/channel-preview-api'
type PreviewSelection = Omit<PublicChannelPreviewRequest, 'searchRequestId'> & { searchRequestId: string | null; linkedPostId?: string | null }
// answered: a closed channel shown from previewMorseChannel's answer, whose document is not read (A8 S-a); its photo is the
// answer's, held as the one field the photo reader looks at.
interface PreviewOwner { root: FirestoreDocument | null; answered: FirestoreDocument | null; request: PreviewSelection; reader: FirestoreReader; abort: AbortController; stopRoot: (() => void) | null; stopPosts: (() => void) | null; feedGeneration: number }
// Telegram's channel preview before joining. A channel found by search is public, and shows its posts. A channel named
// by its plain share link may be any channel, as on iOS (ChannelDetailView opens it and joinMorseChannel decides): a
// closed one shows what its document says — name, pictures, description, subscribers — and never its posts, which
// only its members may read (canReadChannelPost), so no read of them is made for anyone. Review 11-30 21:0x C (A8 S-a,
// contracts/A8-stage3-private-channel-doc.md §4): a link asks the server first (previewMorseChannel, as Telegram asks
// checkChatInvite before joining — JoinLink.swift:174-192); a closed channel this account is not in is shown from that
// answer and its document is not read, so the S-b rule leaves this screen working. A public channel, or one this account
// is in, is read and watched as before.
export class ChannelPublicPreview {
  readonly avatars: ChannelImages
  readonly cover: ChannelImages
  private photoSelection: PublicChannelPhotosRequest | null = null
  readonly membership: ChannelMembershipReader
  readonly comments: PublicChannelComments
  readonly media: ChannelPostMediaSession
  private linkLookup: { requestId: string; abort: AbortController; reader: FirestoreReader } | null = null
  private rows = new Map<string, FirestoreDocument>()
  private closed = false
  private owner: PreviewOwner | null = null
  private value: PublicChannelPreviewSnapshot | null = null
  // #1215: whether joining by the invitation this preview was opened by asks the owner, as the server said when it was opened.
  private invited: { channelId: string; code: string; asks: boolean } | null = null
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: () => boolean,
    private readonly selection: (request: PublicChannelPreviewRequest) => void, private readonly changed: () => void) { this.avatars = new ChannelImages(auth, id => this.membershipSource(id).doc, () => this.publish(), 'avatar', 'public-preview'); this.cover = new ChannelImages(auth, id => this.membershipSource(id).doc, () => this.publish(), 'cover', 'public-preview'); this.membership = new ChannelMembershipReader(uid, auth, id => this.membershipSource(id), () => this.publish(), true); this.media = new ChannelPostMediaSession(auth, request => this.mediaSource(request), () => this.publish(), '__public-channel-post-media'); this.comments = new PublicChannelComments(uid, auth, (request, exact) => this.commentSource(request, exact), () => this.publish()) }
  get snapshot(): PublicChannelPreviewSnapshot | null {
    const v = this.value
    return !v || this.closed || !this.allowed() ? null : { ...v, photos: this.photoSelection && v.status === 'ready' ? { requestId: this.photoSelection.requestId, avatar: this.avatars.snapshot(v.channelId), cover: this.cover.snapshot(v.channelId) } : null, membership: this.membership.snapshot, comments: this.comments.snapshot, media: this.media.snapshot, metadata: v.metadata ? { ...v.metadata, created: { ...v.metadata.created }, tags: v.metadata.tags ? [...v.metadata.tags] : null } : null, posts: v.posts.map(post => ({ ...post, likes: { ...post.likes }, media: post.media.map(item => ({ ...item })), position: { ...post.position } })) }
  }
  openPhotos(request: PublicChannelPhotosRequest): void {
    this.membershipSource(request.channelId)
    if (this.value?.requestId !== request.previewRequestId) throw new Error(tr('현재 공개 미리보기에서 사진을 다시 선택해 주세요.'))
    this.clearPhotos(); this.photoSelection = request
    this.avatars.setVisible([request.channelId]); this.cover.setVisible([request.channelId]); this.publish()
  }
  dismissPhotos(requestId: string): void {
    if (this.photoSelection?.requestId !== requestId) return
    this.clearPhotos(); this.publish()
  }
  private clearPhotos(): void { this.photoSelection = null; this.avatars.clear(); this.cover.clear() }
  shareText(request: ChannelShareRequest): string {
    this.shareLink(request)
    const name = publicChannelMetadata(this.membershipSource(request.channelId).doc).name
    return channelShareText(name, request.channelId, request.post?.id)
  }
  shareLink(request: ChannelShareRequest): string {
    const source = this.membershipSource(request.channelId)
    // Only a public channel the operator has not closed is offered for sharing, as from the channel screen (ChannelsSession.shareLink).
    shareableChannelMetadata(source.doc)
    if (this.owner?.request.requestId !== request.requestId || documentVersion(source.doc) !== request.channelVersion) throw new Error(tr('현재 공개 채널이 변경되었습니다. 링크를 다시 선택해 주세요.'))
    if (request.post && channelPostRevision(this.creationSource({ channelId: request.channelId, postId: request.post.id })) !== request.post.revision) throw new Error(tr('현재 공개 게시물이 변경되었습니다. 링크를 다시 선택해 주세요.'))
    return channelShareURL(request.channelId, request.post?.id)
  }
  private membershipSource(channelId: string): { doc: FirestoreDocument; reader: FirestoreReader; answered?: true } {
    const owner = this.owner, value = this.value
    if (!owner || !this.current(owner) || !(owner.root || owner.answered) || !value || value.status !== 'ready' || !value.metadata || value.channelId !== channelId) throw new Error(tr('현재 공개 채널 정보를 먼저 확인해 주세요.'))
    return owner.root ? { doc: owner.root, reader: owner.reader } : { doc: owner.answered!, reader: owner.reader, answered: true }
  }
  currentDocument(channelId: string): FirestoreDocument | null { try { return this.membershipSource(channelId).doc } catch { return null } }
  creationSource(target: { channelId: string; postId: string }): FirestoreDocument {
    const owner = this.owner, value = this.value
    if (!owner || !this.current(owner) || !value || value.status !== 'ready' || !value.metadata || value.postStatus !== 'ready' || value.channelId !== target.channelId) throw new Error(tr('현재 공개 미리보기의 게시물을 다시 불러와 주세요.'))
    const post = this.rows.get(`${documents}/channels/${target.channelId}/posts/${target.postId}`)
    if (!post) throw new Error(tr('현재 공개 게시물을 찾을 수 없습니다.'))
    decodeChannelPost(post, target.channelId, 'public', this.uid)
    return post
  }
  private commentSource(request: ChannelCommentsRequest, exact: boolean): CommentSource {
    const owner = this.owner, value = this.value
    if (!owner || !this.current(owner) || !value || value.status !== 'ready' || !value.metadata || value.postStatus !== 'ready' || value.requestId !== request.requestId || value.channelId !== request.channelId) throw new Error('Public comment scope changed')
    const doc = this.rows.get(`${documents}/channels/${request.channelId}/posts/${request.postId}`)
    if (!doc || (exact && channelPostRevision(doc) !== request.revision)) throw new Error('Public parent post changed')
    decodeChannelPost(doc, request.channelId, 'public', this.uid)
    return { reader: owner.reader, post: doc, ...(owner.root ? { channel: owner.root } : {}) }
  }
  private mediaSource(request: ChannelPostMediaRequest): string {
    const owner = this.owner, value = this.value
    if (!owner || !this.current(owner) || !value || value.status !== 'ready' || !value.metadata || value.postStatus !== 'ready' || value.requestId !== request.requestId || value.channelId !== request.channelId) throw new Error('Public preview media scope changed')
    const doc = this.rows.get(`${documents}/channels/${request.channelId}/posts/${request.postId}`)
    // B566: a like or a new comment count does not close what is open (channelPostMediaPath).
    if (!doc) throw new Error('Public post changed')
    decodeChannelPost(doc, request.channelId, 'public', this.uid)
    const path = channelPostMediaPath(doc, request.channelId, request.index, request.presentation)
    if (!path) throw new Error('Public post media unavailable')
    return path
  }
  private current(owner: PreviewOwner): boolean { return !this.closed && this.owner === owner && !owner.abort.signal.aborted && !this.auth.signal.aborted && this.allowed() }
  private publish(): void { if (!this.closed) this.changed() }
  private clearPosts(owner: PreviewOwner, status: PublicChannelPreviewSnapshot['postStatus'] = 'idle'): void {
    owner.feedGeneration++; owner.stopPosts?.(); owner.stopPosts = null; this.rows.clear(); this.media.clear(); this.comments.clear();
    if (this.owner === owner && this.value) { this.value.posts = []; this.value.postStatus = status; this.value.postMessage = '' }
  }
  // Null: not opened by this invitation, or by a server that has no such answer.
  invitationAsks(channelId: string, code: string): boolean | null { return this.invited?.channelId === channelId && this.invited.code === code ? this.invited.asks : null }
  pause(): void { this.invited = null; this.clearPhotos(); const lookup = this.linkLookup; this.linkLookup = null; lookup?.abort.abort(); lookup?.reader.close(); this.membership.clear(); const owner = this.owner; if (this.value) this.owner = null; this.value = null; this.rows.clear(); this.media.clear(); this.comments.clear(); if (owner) { owner.abort.abort(); owner.stopRoot?.(); owner.stopPosts?.(); owner.reader.close() }; this.publish() }
  dismiss(requestId: string): void { if (this.value?.requestId === requestId || this.linkLookup?.requestId === requestId) this.pause() }
  // SR14 #3: the account left the window, whose own close is refused now for an account no longer active.
  leaveWindow(): void { this.pause() }
  open(request: PublicChannelPreviewRequest): void {
    if (this.closed || !this.allowed()) throw new Error(tr('현재 계정과 잠금을 확인해 주세요.'))
    this.selection(request)
    this.begin(request)
  }
  async openLink(request: PublicChannelLinkRequest): Promise<void> {
    if (this.closed || !this.allowed()) throw new Error(tr('현재 계정과 잠금을 확인해 주세요.'))
    const { channelId, postId } = publicChannelLinkTarget(request.url)
    this.pause()
    const lookup = { requestId: request.requestId, abort: new AbortController(), reader: new FirestoreReader(this.auth) }
    this.linkLookup = lookup
    const signal = AbortSignal.any([this.auth.signal, lookup.abort.signal, AbortSignal.timeout(40000)])
    const validate = (): void => { signal.throwIfAborted(); if (this.closed || !this.allowed() || this.linkLookup !== lookup) throw new Error(tr('채널을 다시 열어 주세요.')) }
    try {
      const answer = await this.ask(channelId, signal, request.inviteCode)
      validate()
      const told = (): void => { if (answer && request.inviteCode) this.invited = { channelId, code: request.inviteCode, asks: answer.requestNeeded } }
      if (answer && !answer.isPublic && !answer.joined) { this.beginAnswered(request.requestId, answer); told(); return }
      const doc = await this.readRoot(lookup.reader, channelId, signal, validate)
      validate()
      let metadata: ReturnType<typeof linkedChannelMetadata>
      try {
        if (!doc) throw new Error('Channel missing')
        metadata = linkedChannelMetadata(doc)
      } catch { throw new Error(tr('채널을 찾지 못했습니다.')) }
      if (metadata.id !== channelId) throw new Error(tr('채널 링크 대상이 다릅니다.'))
      // A closed channel's post is its members' alone: its link shows the channel.
      this.begin({ requestId: request.requestId, searchRequestId: null, channelId, linkedPostId: metadata.access === 'public' ? postId : null, version: metadata.version }); told()
    } finally { if (this.linkLookup === lookup) this.linkLookup = null; lookup.abort.abort(); lookup.reader.close() }
  }
  // previewMorseChannel's answer; a field, so a check can stand in for the server.
  private readonly ask = (channelId: string, signal: AbortSignal, inviteCode?: string): Promise<ChannelPreviewAnswer | null> => previewMorseChannel(this.auth, channelId, signal, inviteCode)
  private readRoot(reader: FirestoreReader, channelId: string, signal: AbortSignal, validate: () => void): Promise<FirestoreDocument | null> {
    return reader.getDocument(`${documents}/channels/${channelId}`, signal, validate)
  }
  // A closed channel before joining, from the answer alone: its name, description, photo and subscribers, the join state
  // from this account's own records (ChannelMembershipReader, answered), and never its posts or its document.
  private beginAnswered(requestId: string, answer: ChannelPreviewAnswer): void {
    this.pause()
    const path = `${documents}/channels/${answer.channelId}`
    const answered: FirestoreDocument = { name: path, fields: answer.photoURL ? { photoURL: { stringValue: answer.photoURL } } : {} }
    const request: PreviewSelection = { requestId, searchRequestId: null, channelId: answer.channelId, linkedPostId: null, version: '0:0' }
    const owner: PreviewOwner = { root: null, answered, request, reader: new FirestoreReader(this.auth), abort: new AbortController(), stopRoot: null, stopPosts: null, feedGeneration: 0 }
    this.owner = owner
    this.value = { ...request, photos: null, linkedPostId: null, membership: null, comments: null, media: null, status: 'ready', metadata: closedChannelMetadata(answer), message: '', postsRequested: false, postStatus: 'idle', posts: [], postMessage: '' }
    this.publish()
  }
  private begin(request: PreviewSelection): void {
    this.pause()
    const owner: PreviewOwner = { root: null, answered: null, request, reader: new FirestoreReader(this.auth), abort: new AbortController(), stopRoot: null, stopPosts: null, feedGeneration: 0 }
    this.owner = owner
    this.value = { ...request, photos: null, linkedPostId: request.linkedPostId ?? null, membership: null, comments: null, media: null, status: 'loading', metadata: null, message: tr('선택한 채널의 현재 공개 정보를 확인하고 있습니다.'), postsRequested: Boolean(request.linkedPostId), postStatus: 'idle', posts: [], postMessage: '' }
   
    const path = `${documents}/channels/${request.channelId}`
    owner.stopRoot = owner.reader.watch({ documents: { documents: [path] } }, owner.abort.signal, {
      snapshot: rows => {
        if (!this.current(owner) || !this.value) return
        try {
          const doc = rows.get(path)
          if (!doc || rows.size !== 1 || doc.name !== path) throw new Error('Selected channel missing')
          // Search finds public channels, and a search result stays one; a link may name any channel.
          const metadata = owner.request.searchRequestId === null ? linkedChannelMetadata(doc) : publicChannelMetadata(doc)
          this.value.metadata = metadata; owner.root = doc; this.value.status = 'ready'
          this.value.message = metadata.access === 'public' ? tr('현재 공개 채널 정보입니다. 내 채널 목록이나 구독 상태를 변경하지 않습니다.') : ''
          this.avatars.prune(); this.cover.prune()
          if (metadata.access !== 'public') {
            // A channel that closed while it was shown takes its posts away with it.
            if (this.value.postsRequested || owner.stopPosts) { this.value.postsRequested = false; this.value.linkedPostId = null; owner.request.linkedPostId = null; this.clearPosts(owner) }
          } else if (this.value.postsRequested && !owner.stopPosts) this.startPosts(owner)
        } catch { owner.root = null; this.clearPhotos(); this.membership.clear(); this.value.metadata = null; this.value.status = 'blocked'; this.value.message = tr('지금은 이 채널을 볼 수 없어요. 없어졌거나 공개 범위가 바뀌었을 수 있어요.'); this.clearPosts(owner, 'blocked') }
        this.publish()
      },
      // The channel stays shown while its watch reconnects.
      reconnecting: () => {},
      state: (state, error) => {
        if (!this.current(owner) || !this.value || state === 'ready') return
        owner.root = null; this.clearPhotos(); this.membership.clear(); this.value.metadata = null; this.value.status = state; this.clearPosts(owner, 'blocked')
        this.value.message = state === 'loading' ? tr('현재 채널 정보의 연결을 확인하고 있습니다.') : error?.code === 'permission' ? tr('지금은 이 채널을 볼 수 없어요. 없어졌거나 공개 범위가 바뀌었을 수 있어요.') : tr('채널을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')
        this.publish()
      }
    }, 1, 2 * 1024 * 1024, undefined, { shared: true }) // Then its posts, their comments and the join state on the same stream, one after another.
    this.publish()
  }
  openChannelFeed(requestId: string): void {
    const owner = this.owner, value = this.value
    if (!owner || !this.current(owner) || !value || value.requestId !== requestId || value.status !== 'ready' || !value.metadata || !value.linkedPostId) throw new Error(tr('현재 공유 게시물의 공개 채널 정보를 확인해 주세요.'))
    value.linkedPostId = null; owner.request.linkedPostId = null
    this.loadPosts(requestId)
  }
  loadPosts(requestId: string): void {
    const owner = this.owner, value = this.value
    if (!owner || !this.current(owner) || !value || value.requestId !== requestId || value.status !== 'ready' || value.metadata?.access !== 'public') throw new Error(tr('현재 공개 채널 정보를 먼저 확인해 주세요.'))
    value.postsRequested = true; this.startPosts(owner); this.publish()
  }
  private startPosts(owner: PreviewOwner): void {
    const value = this.value
    if (!this.current(owner) || !value || value.status !== 'ready' || value.metadata?.access !== 'public') return
    this.clearPosts(owner)
    value.postStatus = 'loading'; value.postMessage = tr('현재 공개 게시물을 불러오고 있습니다.')
    const generation = owner.feedGeneration
    const current = (): boolean => this.current(owner) && generation === owner.feedGeneration && this.value === value && value.status === 'ready' && Boolean(value.metadata)
    const linkedPath = value.linkedPostId ? `${documents}/channels/${value.channelId}/posts/${value.linkedPostId}` : null
    const target = linkedPath ? { documents: { documents: [linkedPath] } } : { query: { parent: `${documents}/channels/${value.channelId}`, structuredQuery: {
      from: [{ collectionId: 'posts' }], where: { fieldFilter: { field: { fieldPath: 'visibility' }, op: 'EQUAL', value: { stringValue: 'public' } } }, limit: { value: 501 }
    } } }
    owner.stopPosts = owner.reader.watch(target, owner.abort.signal, {
      snapshot: rows => {
        if (!current()) return
        try {
          if (linkedPath && (rows.size > 1 || [...rows].some(([name, doc]) => name !== linkedPath || doc.name !== linkedPath))) throw new Error('Linked post scope mismatch')
          if (linkedPath && rows.size === 0) { this.rows.clear(); this.media.clear(); this.comments.clear(); value.postStatus = 'blocked'; value.posts = []; value.postMessage = tr('게시물을 찾을 수 없습니다.') }
          else if (rows.size > 500) { this.rows.clear(); this.media.clear(); this.comments.clear(); value.postStatus = 'limit'; value.posts = []; value.postMessage = tr('공개 게시물 500개 한도를 넘었습니다. 일부 목록을 전체처럼 표시하지 않습니다.') }
          else {
            value.posts = [...rows.values()].map(doc => {
              const p = decodeChannelPost(doc, value.channelId, 'public', this.uid)
              return { id: p.id, own: p.own, revision: p.revision, likes: p.likes, media: p.media, text: p.text, position: p.position, hasMedia: p.hasMedia, mediaCount: p.mediaCount, likeCount: p.likeCount, commentCount: p.commentCount }
            }).sort((a, b) => comparePosition(b.position, a.position))
            this.rows = new Map(rows); value.postStatus = 'ready'; value.postMessage = ''; this.media.prune(); this.comments.prune();
          }
        } catch { this.rows.clear(); this.media.clear(); this.comments.clear(); value.posts = []; value.postStatus = 'error'; value.postMessage = tr('게시물을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.') }
        this.publish()
      },
      // Its posts stay shown while their watch reconnects.
      reconnecting: () => {},
      state: (state, error) => {
        if (!current() || state === 'ready') return
        this.rows.clear(); this.media.clear(); this.comments.clear(); value.posts = []; value.postStatus = state
        value.postMessage = state === 'loading' ? tr('공개 게시물의 연결을 확인하고 있습니다.') : tr('게시물을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')
        this.publish()
        if (value.linkedPostId && state === 'error' && error?.code === 'permission' && error.reason !== 'UNAUTHENTICATED') void this.linkedPostRefused(owner, value, value.linkedPostId, current)
      }
    }, linkedPath ? 1 : 501, linkedPath ? 2 * 1024 * 1024 : 8 * 1024 * 1024, undefined, { shared: true })
  }
  // #880 (iOS MorseChannelPostMiss): the rules read the post itself, so a deleted one is refused to whoever does not subscribe, as one for subscribers is. The
  // channel's record of deleted posts, which whoever sees the channel may read, tells the two apart; not read, the first word stays.
  private async linkedPostRefused(owner: PreviewOwner, value: PublicChannelPreviewSnapshot, postId: string, current: () => boolean): Promise<void> {
    let gone: boolean
    try { gone = Boolean(await owner.reader.getDocument(`${documents}/channels/${value.channelId}/deletedPosts/${postId}`, owner.abort.signal, () => { if (!current()) throw new ReadFailure('cancelled') })) } catch { return }
    if (!current() || value.postStatus !== 'error') return
    value.postStatus = 'blocked'; value.postMessage = gone ? tr('게시물을 찾을 수 없습니다.') : tr('구독자만 볼 수 있는 게시물이에요'); this.publish()
  }
  async close(): Promise<void> { this.closed = true; this.pause(); this.avatars.close(); this.cover.close(); await this.comments.close() }
}
