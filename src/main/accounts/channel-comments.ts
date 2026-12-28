// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import type { CommentDraftTarget, CommentReplyTarget } from '../../shared/channel-comment-drafts'
import { channelPostRevision } from '../media/channel-post-media-document'
import type { ChannelCommentsRequest, ChannelCommentsSnapshot, ChannelCommentItem } from '../../shared/channel-comments'
import type { PendingCommentCreation } from '../../shared/channel-comment-creation'
import { comparePosition, type MessagePosition } from '../../shared/model'
import { identifier } from '../../shared/validation'
import type { FirestoreReader, ReadCredentials, WatchResume, WatchResumeToken } from '../network/firestore-rpc'
import { childId, documents, numberField, stringField, timestamp, type FirestoreDocument } from '../network/firestore-values'
import type { PeoplePhotoResolver } from './channel-people-photos'
import type { GroupPhotoImage } from '../../shared/group-photo'
import { PeerProfiles } from './peer-profiles'
import { LivePages } from './live-pages'
import { tr } from '../../shared/i18n'
import { recordHistoryStep } from '../platform/history-diagnostics'

export const commentsSkipped = (count: number): void => recordHistoryStep('comment-skipped', String(count))
function decode(doc: FirestoreDocument, request: ChannelCommentsRequest, uid: string): ChannelCommentItem {
  const id = childId(doc.name, `${documents}/channels/${request.channelId}/posts/${request.postId}/comments`), f = doc.fields
  if (stringField(f, 'channelId', 160) !== request.channelId || stringField(f, 'postId', 160) !== request.postId || typeof f.text?.stringValue !== 'string' || f.text.stringValue.length > 1000) throw new Error('Comment identity or text invalid')
  const authorId = identifier(stringField(f, 'authorId', 160))
  let position: MessagePosition | null = null
  try { if (f.createdAt?.timestampValue) position = timestamp(f.createdAt.timestampValue, id) } catch { /* Retain the row with an explicitly unknown date. */ }
  let parentId: string | null = null, parent: ChannelCommentItem['parent'] = 'none'
  if (f.parentCommentId !== undefined && f.parentCommentId.nullValue === undefined && f.parentCommentId.stringValue !== '') {
    try { parentId = identifier(f.parentCommentId.stringValue); parent = parentId === id ? 'invalid' : 'unavailable' }
    catch { parent = 'invalid' }
  }
  return { revision: channelPostRevision(doc), id, authorId, authorName: stringField(f, 'authorName', 512).trim() || tr('이름 정보 없음'), own: authorId === uid, text: f.text.stringValue, position, parent, parentId, parentAuthorName: stringField(f, 'parentAuthorName', 512).trim() }
}
// B332b: a comment that cannot be read — no text, the wrong shape, another post's — is left out on its own and only
// counted, as iOS (nil) and Android (skipped) leave it; the rest of the pane stays. One such document used to empty the
// whole pane with an error.
export function decodeChannelComments(docs: Iterable<FirestoreDocument>, request: ChannelCommentsRequest, uid: string,
  skipped: (count: number) => void = () => {}): ChannelCommentItem[] {
  const items: ChannelCommentItem[] = []
  let broken = 0
  for (const doc of docs) { try { items.push(decode(doc, request, uid)) } catch { broken++ } }
  if (broken) skipped(broken)
  const byId = new Map(items.map(item => [item.id, item]))
  for (const item of items) if (item.parent === 'unavailable' && item.parentId) {
    const parent = byId.get(item.parentId)
    if (parent) item.parent = parent.parent === 'none' ? 'present' : 'invalid'
  }
  items.sort((a, b) => a.position && b.position ? comparePosition(a.position, b.position) : a.position ? -1 : b.position ? 1 : a.id.localeCompare(b.id))
  return items
}
// #447 (contracts/447-owner-comments.md): a channel's owner is the channel on its posts — on a comment and in the list of
// who liked one, to everyone and to the owner, before a saved contact's name — as in its discussion and inquiry rooms.
export interface ChannelVoice { ownerId: string; name: string }
export function channelVoiceOf(doc: FirestoreDocument | null | undefined): ChannelVoice | null {
  const ownerId = doc ? stringField(doc.fields, 'ownerId', 160) : ''
  return ownerId ? { ownerId, name: stringField(doc!.fields, 'name', 512).trim() || tr('채널') } : null
}
export function channelCommentReplyName(doc: FirestoreDocument | undefined, request: ChannelCommentsRequest, uid: string, parent: CommentReplyTarget, voice: ChannelVoice | null): string {
  if (!doc || channelPostRevision(doc) !== parent.revision || decode(doc, request, uid).parent !== 'none') throw new Error(tr('현재 목록에서 원댓글을 확인할 수 없습니다.'))
  if (voice && stringField(doc.fields, 'authorId', 160) === voice.ownerId) return voice.name
  const name = doc.fields.authorName?.stringValue
  if (typeof name !== 'string' || !name.trim() || name.length > 512) throw new Error(tr('원댓글에 저장된 작성자 이름을 확인할 수 없습니다.'))
  return name
}
// Comments of a post as last received, kept for this session: a pane opened again, also while the connection is down,
// shows them at once and the first answer replaces them, as Telegram Desktop keeps a thread's loaded replies in memory
// while it reads them again. The most recent `limit` posts are kept; a lock forgets them.
// #989: with the token of their last answer, so the server is asked only for what changed since (kept-histories.ts).
export class ReceivedComments {
  private readonly posts = new Map<string, Map<string, FirestoreDocument>>()
  private readonly answers = new Map<string, WatchResume>()
  constructor(private readonly limit = 20) {}
  get(channelId: string, postId: string): Map<string, FirestoreDocument> | null {
    const key = `${channelId}/${postId}`, rows = this.posts.get(key)
    if (!rows) return null
    this.posts.delete(key); this.posts.set(key, rows)
    return rows
  }
  put(channelId: string, postId: string, rows: Map<string, FirestoreDocument>): void {
    const key = `${channelId}/${postId}`
    this.posts.delete(key); this.posts.set(key, new Map(rows))
    for (const oldest of this.posts.keys()) { if (this.posts.size <= this.limit) break; this.posts.delete(oldest); this.answers.delete(oldest) }
  }
  answered(channelId: string, postId: string, token: WatchResumeToken, rows: ReadonlyMap<string, FirestoreDocument>): void {
    const key = `${channelId}/${postId}`
    if (this.posts.has(key)) this.answers.set(key, { token, documents: new Map(rows) })
  }
  answer(channelId: string, postId: string): WatchResume | undefined { return this.answers.get(`${channelId}/${postId}`) }
  drop(channelId: string, postId: string): void { const key = `${channelId}/${postId}`; this.posts.delete(key); this.answers.delete(key) }
  forget(): void { this.posts.clear(); this.answers.clear() }
}
// A8 §4 (Telegram R-41): a comment shows its author as they are now — the name and picture of their public profile
// (publicProfiles/{authorId}, A7), read five people a target. The name the comment was written with stands in while
// that is unknown (not made yet, refused); a deleted account shows as one. B266/B153 §4: the picture follows the
// person's rule as anywhere — a contact's by the mutual rule, anyone else's only when shown to everyone — so the copy
// the comment keeps (authorPhotoURL, which no rule has looked at) is never drawn; older builds and Android read it.
// One rule for every list of comments: a channel this account follows, and one it looks at before following.
export class CommentAuthors {
  // The picture of an author who is this account's contact, by the contacts' mutual rule; undefined for anyone else
  // (ContactsSession.contactPhoto).
  contactPhoto: ((uid: string) => string | undefined) | null = null
  private readonly profiles: PeerProfiles
  constructor(uid: string, auth: ReadCredentials, changed: () => void) {
    this.profiles = new PeerProfiles(uid, auth, auth.signal, changed, undefined, 'authors', person => this.contactPhoto?.(person) !== undefined)
  }
  bind(reader: FirestoreReader | null, uids: Iterable<string>): void { this.profiles.bind(reader, uids) }
  name(uid: string, written: string): string { return this.profiles.withdrawn(uid) ? tr('탈퇴한 계정') : this.profiles.name(uid) || written }
  photo(uid: string): string | null {
    if (this.profiles.withdrawn(uid)) return null
    const contact = this.contactPhoto?.(uid)
    if (contact !== undefined) return contact || null
    // B153 §4: before an answer (or with the read refused, or offline), the last answer remembered for this account.
    return (this.profiles.hasAnswer(uid) ? this.profiles.profile(uid)?.photo : this.profiles.remembered(uid)) || null
  }
  clear(): void { this.profiles.clear() }
}
// A post's comments as they are shown: each author by CommentAuthors, the channel's owner as the channel.
export function shownComments(items: readonly ChannelCommentItem[], authors: CommentAuthors, people: PeoplePhotoResolver | null, voice: ChannelVoice | null, picture: GroupPhotoImage | null): ChannelCommentItem[] {
  const byId = new Map(items.map(item => [item.id, item]))
  const name = (uid: string, written: string): string => uid === voice?.ownerId ? voice.name : authors.name(uid, written)
  return items.map(item => {
    const parent = item.parentId ? byId.get(item.parentId) : undefined, channel = item.authorId === voice?.ownerId
    return { ...item, authorName: name(item.authorId, item.authorName), ...(channel ? { channel: true as const } : {}),
      parentAuthorName: parent && item.parentAuthorName ? name(parent.authorId, item.parentAuthorName) : item.parentAuthorName,
      photo: channel ? picture : people?.(item.authorId, authors.photo(item.authorId)) ?? null, position: item.position ? { ...item.position } : null }
  })
}
// #363: this account's comments the server does not have yet stand after the ones it has, as on the phones (iOS ChannelCommentsView.swift shownComments):
// a comment written is in its list at once, however many wait and whether or not there is a connection.
export function withWaiting(items: readonly ChannelCommentItem[], waiting: readonly PendingCommentCreation[]): ChannelCommentItem[] {
  const there = new Set(items.map(item => item.id)), roots = new Set(items.filter(item => item.parent === 'none').map(item => item.id))
  return [...items, ...waiting.filter(row => !there.has(row.id)).map((row): ChannelCommentItem => ({ revision: '', id: row.id, authorId: row.authorId, authorName: row.authorName, own: true, text: row.text,
    position: null, parent: !row.parent ? 'none' : roots.has(row.parent.id) ? 'present' : 'unavailable', parentId: row.parent?.id ?? null, parentAuthorName: row.parentAuthorName ?? '', waiting: row.state }))]
}
// The people whose public profiles the comments need: not the owner, who is never shown as a person here.
export function commentPeople(items: readonly ChannelCommentItem[], voice: ChannelVoice | null): Set<string> {
  return new Set(items.map(item => item.authorId).filter(uid => uid !== voice?.ownerId))
}
// `channel`: the channel's document as it is now, for its owner and name.
export interface CommentSource { reader: FirestoreReader; post: FirestoreDocument; channel?: FirestoreDocument }
export class ChannelComments {
  // Photos of the people listed, from the photo address this record keeps (see ChannelPeoplePhotos).
  people: PeoplePhotoResolver | null = null
  // The channel's own picture, for its owner's comments (#447).
  picture: ((channelId: string) => GroupPhotoImage | null) | null = null
  // This account's comments of a post still on their way (ChannelCommentCreation.waiting).
  waiting: ((channelId: string, postId: string) => readonly PendingCommentCreation[]) | null = null
  private rows = new Map<string, FirestoreDocument>()
  private value: ChannelCommentsSnapshot | null = null
  private reader: FirestoreReader | null = null
  private stop: (() => void) | null = null
  private generation = 0
  private readonly received = new ReceivedComments()
  private readonly pages = new LivePages('comments')
  private live = new Map<string, FirestoreDocument>()
  private reshow: (() => void) | null = null
  readonly authors: CommentAuthors
  constructor(private readonly uid: string, private readonly auth: ReadCredentials,
    private readonly source: (request: ChannelCommentsRequest, exact: boolean) => CommentSource, private readonly changed: () => void) {
    this.authors = new CommentAuthors(uid, auth, () => { if (this.value) this.changed() })
  }
  forget(): void { this.received.forget(); this.pages.clear() }
  private validate(request: ChannelCommentsRequest, exact = false): CommentSource {
    this.auth.signal.throwIfAborted()
    const source = this.source(request, exact), reader = source.reader
    if (this.reader && this.reader !== reader) throw new Error('Comment read lifetime changed')
    return source
  }
  replySource(target: CommentDraftTarget, parent: CommentReplyTarget): string {
    const value = this.value
    if (!value || value.status !== 'ready' || value.channelId !== target.channelId || value.postId !== target.postId) throw new Error(tr('현재 게시물의 댓글 목록을 다시 읽어 주세요.'))
    const { channel } = this.validate(value)
    const doc = this.rows.get(`${documents}/channels/${target.channelId}/posts/${target.postId}/comments/${parent.id}`)
    return channelCommentReplyName(doc, value, this.uid, parent, channelVoiceOf(channel))
  }
  get snapshot(): ChannelCommentsSnapshot | null {
    if (!this.value) return null
    try {
      const { channel } = this.validate(this.value)
      const items = this.value.status === 'ready' || this.value.status === 'loading' ? withWaiting(this.value.items, this.waiting?.(this.value.channelId, this.value.postId) ?? []) : this.value.items
      return { ...this.value, items: shownComments(items, this.authors, this.people, channelVoiceOf(channel), this.picture?.(this.value.channelId) ?? null) }
    }
    catch { return { ...this.value, status: 'blocked', items: [], message: tr('지금은 이 댓글을 볼 수 없어요. 게시물을 다시 열어 주세요.') } }
  }
  open(request: ChannelCommentsRequest): void {
    this.clear(); this.value = { ...request, status: 'loading', items: [], message: tr('댓글을 불러오는 중…') }
    let reader: FirestoreReader
    try { reader = this.validate(request, true).reader; this.reader = reader }
    catch { this.value.status = 'blocked'; this.value.message = tr('지금은 이 댓글을 볼 수 없어요. 게시물을 다시 열어 주세요.'); this.changed(); return }
    const generation = this.generation, current = () => generation === this.generation && this.value?.selectionId === request.selectionId
    const show = (rows: Map<string, FirestoreDocument>): void => {
      const items = decodeChannelComments(rows.values(), request, this.uid, commentsSkipped)
      this.rows = new Map(rows); this.value!.items = items; this.value!.status = 'ready'; this.value!.message = ''; this.value!.waiting = false
      this.authors.bind(this.reader, commentPeople(items, channelVoiceOf(this.validate(request).channel)))
    }
    this.pages.open(`${documents}/channels/${request.channelId}/posts/${request.postId}`)
    this.reshow = () => { show(this.pages.rows(this.live)); this.value!.more = this.pages.more }
    // What this post's comments were when last received stays on screen until the first answer replaces it.
    let earlier = false
    const waits = (): void => { if (this.value && !this.value.waiting) { this.value.waiting = true; this.changed() } }
    const kept = this.received.get(request.channelId, request.postId)
    if (kept) { try { show(kept); earlier = true } catch { this.rows.clear(); this.value.items = []; this.value.status = 'loading'; this.received.drop(request.channelId, request.postId) } }
    // No orderBy: missing dates remain observable instead of disappearing from the query.
    const from = earlier ? this.received.answer(request.channelId, request.postId) : undefined
    let answer: ReadonlyMap<string, FirestoreDocument> = from?.documents ?? new Map()
    this.stop = reader.watch({ query: { parent: `${documents}/channels/${request.channelId}/posts/${request.postId}`, structuredQuery: { from: [{ collectionId: 'comments' }], limit: { value: 101 } } } }, this.auth.signal, {
      resumeToken: token => { if (current()) this.received.answered(request.channelId, request.postId, token, answer) },
      snapshot: rows => {
        if (!current() || !this.value) return
        earlier = false
        try {
          this.validate(request)
          answer = rows; this.live = new Map(rows)
          const shown = this.pages.rows(rows)
          show(shown); this.value.more = this.pages.more; this.received.put(request.channelId, request.postId, shown)
        } catch { this.rows.clear(); this.received.drop(request.channelId, request.postId); this.value.items = []; this.value.status = 'error'; this.value.waiting = false; this.value.message = tr('댓글을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.') }
        this.changed()
      },
      // A post's comments stay on screen while their watch reconnects (Telegram keeps a thread's replies).
      reconnecting: error => { if (current() && earlier && error) waits() },
      // Before the first answer, a try that could not reach the server means the pane waits for the connection: it says
      // so, and comments received earlier stay on screen meanwhile.
      state: (state, error) => {
        if (!current() || !this.value || state === 'ready') return
        if (state === 'loading' && earlier) { if (error) waits(); return }
        this.rows.clear(); this.value.items = []; this.value.status = state; this.value.waiting = state === 'loading' && Boolean(error)
        this.value.message = state === 'loading' ? error ? tr('연결되면 댓글을 불러옵니다.') : tr('댓글 연결을 다시 확인하고 있습니다.') : tr('댓글을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.'); this.changed()
      }
    }, 101, 2 * 1024 * 1024, from, { shared: true })
    this.changed()
  }
  prune(): void {
    if (!this.value) return
    try { this.validate(this.value); }
    catch { const request = this.value; this.clear(); this.value = { ...request, status: 'blocked', items: [], message: tr('지금은 이 댓글을 볼 수 없어요. 게시물을 다시 열어 주세요.') } }
  }
  // Decide-76 C5: «더 보기» — the next page of this post's comments after the last one read.
  async more(selectionId: string): Promise<void> {
    const value = this.value, reader = this.reader
    if (!value || value.selectionId !== selectionId || value.status !== 'ready' || !reader || !this.live.size) return
    const generation = this.generation
    const current = (): boolean => generation === this.generation && this.value?.selectionId === selectionId
    this.validate(value)
    if (!await this.pages.next(reader, this.auth.signal, current)) return
    this.validate(value)
    this.reshow?.()
    this.changed()
  }
  // A comment written or deleted by this account, once the server has it.
  async look(channelId: string, postId: string, id: string): Promise<void> {
    const value = this.value, reader = this.reader
    if (!value || !reader || value.channelId !== channelId || value.postId !== postId) return
    this.validate(value)
    if (!await this.pages.look(reader, `${documents}/channels/${channelId}/posts/${postId}`, id, this.auth.signal)) return
    if (!this.value || !this.live.size || this.value.channelId !== channelId || this.value.postId !== postId) return
    this.validate(this.value); this.reshow?.(); this.changed()
  }
  dismiss(selectionId: string): void { if (this.value?.selectionId === selectionId) { this.clear(); this.changed() } }
  // SR14 #3: the account left the window, whose own close is refused now for an account no longer active.
  leaveWindow(): void { if (this.value) this.dismiss(this.value.selectionId) }
  clear(): void { if (this.value) this.rows.clear(); this.generation++; this.stop?.(); this.stop = null; this.reader = null; this.value = null; this.authors.clear(); this.pages.leave(); this.live = new Map(); this.reshow = null }
}
