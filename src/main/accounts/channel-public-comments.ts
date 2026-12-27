import { channelPostRevision } from '../media/channel-post-media-document'
import type { CommentDraftTarget, CommentReplyTarget } from '../../shared/channel-comment-drafts'
import type { FirestoreDocument } from '../network/firestore-values'
import type { ChannelCommentsRequest, ChannelCommentsSnapshot } from '../../shared/channel-comments'
import type { FirestoreReader, ReadCredentials } from '../network/firestore-rpc'
import { documents, stringField, numberField } from '../network/firestore-values'
import { channelCommentReplyName, channelVoiceOf, CommentAuthors, commentPeople, commentsSkipped, decodeChannelComments, ReceivedComments, shownComments, type CommentSource } from './channel-comments'
import type { GroupPhotoImage } from '../../shared/group-photo'
import type { PeoplePhotoResolver } from './channel-people-photos'
import { tr } from '../../shared/i18n'
// Public reads and explicit own-comment removal share the current parent lifetime.
export class PublicChannelComments {
  // Photos of the people listed, from the photo address this record keeps (see ChannelPeoplePhotos).
  people: PeoplePhotoResolver | null = null
  // The channel's own picture, for its owner's comments (#447).
  picture: ((channelId: string) => GroupPhotoImage | null) | null = null
  // B266/B153 §4: the authors as a followed channel's comments show them (one rule, ChannelComments' CommentAuthors).
  readonly authors: CommentAuthors
  private rows = new Map<string, FirestoreDocument>()
  private value: ChannelCommentsSnapshot | null = null
  private reader: FirestoreReader | null = null
  private stop: (() => void) | null = null
  private generation = 0
  private readonly received = new ReceivedComments()
  constructor(private readonly uid: string, private readonly auth: ReadCredentials,
    private readonly source: (request: ChannelCommentsRequest, exact: boolean) => CommentSource, private readonly changed: () => void) {
    this.authors = new CommentAuthors(uid, auth, () => { if (this.value) this.changed() })
  }
  forget(): void { this.received.forget() }
  private validate(request: ChannelCommentsRequest, exact = false): CommentSource {
    this.auth.signal.throwIfAborted()
    const source = this.source(request, exact), reader = source.reader
    if (this.reader && this.reader !== reader) throw new Error('Public comments lifetime changed')
    return source
  }
  replySource(target: CommentDraftTarget, parent: CommentReplyTarget): string {
    const value = this.value
    if (!value || value.status !== 'ready' || value.channelId !== target.channelId || value.postId !== target.postId) throw new Error(tr('현재 공개 게시물의 댓글 목록을 다시 읽어 주세요.'))
    const { channel } = this.validate(value)
    const doc = this.rows.get(`${documents}/channels/${target.channelId}/posts/${target.postId}/comments/${parent.id}`)
    return channelCommentReplyName(doc, value, this.uid, parent, channelVoiceOf(channel))
  }
  get snapshot(): ChannelCommentsSnapshot | null {
    if (!this.value) return null
    try {
      const { channel } = this.validate(this.value)
      return { ...this.value, items: shownComments(this.value.items, this.authors, this.people, channelVoiceOf(channel), this.picture?.(this.value.channelId) ?? null) }
    }
    catch { return { ...this.value, status: 'blocked', items: [], message: tr('현재 공개 게시물의 댓글 접근을 확인할 수 없습니다.') } }
  }
  open(request: ChannelCommentsRequest): void {
    this.clear();
    this.value = { ...request, status: 'loading', items: [], message: tr('공개 게시물의 댓글을 불러오는 중…') }
    let reader: FirestoreReader
    try { reader = this.validate(request, true).reader; this.reader = reader }
    catch { this.value.status = 'blocked'; this.value.message = tr('현재 공개 게시물에서 댓글을 다시 선택해 주세요.'); this.changed(); return }
    const generation = this.generation, current = (): boolean => generation === this.generation && this.value?.selectionId === request.selectionId
    const show = (rows: Map<string, FirestoreDocument>): void => {
      this.value!.items = decodeChannelComments(rows.values(), request, this.uid, commentsSkipped); this.rows = new Map(rows)
      this.authors.bind(this.reader, commentPeople(this.value!.items, channelVoiceOf(this.validate(request).channel)))
      this.value!.status = 'ready'; this.value!.message = ''; this.value!.waiting = false
    }
    // As ChannelComments: the comments last received for this post stay on screen until the first answer.
    let earlier = false
    const waits = (): void => { if (this.value && !this.value.waiting) { this.value.waiting = true; this.changed() } }
    const kept = this.received.get(request.channelId, request.postId)
    if (kept) { try { show(kept); earlier = true } catch { this.rows.clear(); this.value.items = []; this.value.status = 'loading'; this.received.drop(request.channelId, request.postId) } }
    const from = earlier ? this.received.answer(request.channelId, request.postId) : undefined
    let answer: ReadonlyMap<string, FirestoreDocument> = from?.documents ?? new Map()
    this.stop = reader.watch({ query: { parent: `${documents}/channels/${request.channelId}/posts/${request.postId}`, structuredQuery: { from: [{ collectionId: 'comments' }], limit: { value: 101 } } } }, this.auth.signal, {
      resumeToken: token => { if (current()) this.received.answered(request.channelId, request.postId, token, answer) },
      snapshot: rows => {
        if (!current() || !this.value) return
        earlier = false
        try {
          this.validate(request)
          answer = rows
          if (rows.size > 100) { this.rows.clear(); this.received.drop(request.channelId, request.postId); this.value.items = []; this.value.status = 'limit'; this.value.waiting = false; this.value.message = tr('댓글이 100개를 넘습니다. 일부 목록을 전체처럼 표시하지 않습니다.') }
          else { show(rows); this.received.put(request.channelId, request.postId, rows) }
        } catch { this.rows.clear(); this.received.drop(request.channelId, request.postId); this.value.items = []; this.value.status = 'error'; this.value.waiting = false; this.value.message = tr('댓글의 현재 부모 게시물·소속·내용을 확인하지 못했습니다.') }
        this.changed()
      },
      // The comments stay on screen while their watch reconnects.
      reconnecting: error => { if (current() && earlier && error) waits() },
      state: (state, error) => {
        if (!current() || !this.value || state === 'ready') return
        if (state === 'loading' && earlier) { if (error) waits(); return }
        this.rows.clear(); this.value.items = []; this.value.status = state; this.value.waiting = state === 'loading' && Boolean(error)
        this.value.message = state === 'loading' ? error ? tr('연결되면 댓글을 불러옵니다.') : tr('댓글 연결을 확인하고 있습니다.') : tr('현재 댓글을 읽지 못했습니다. 공개 게시물과 연결을 다시 확인해 주세요.'); this.changed()
      }
    }, 101, 2 * 1024 * 1024, from, { shared: true })
    this.changed()
  }
  prune(): void { if (!this.value) return; try { this.validate(this.value); } catch { this.clear() } }
  dismiss(selectionId: string): void { if (this.value?.selectionId === selectionId) { this.clear(); this.changed() } }
  async close(): Promise<void> { this.clear(); }
  clear(): void { if (this.value) this.rows.clear(); this.generation++; this.stop?.(); this.stop = null; this.reader = null; this.value = null; this.authors.clear() }
}
