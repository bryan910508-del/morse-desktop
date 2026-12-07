import { showPostLikers } from './post-likers-box'
import { fieldHeight } from '../history/field-height'
import { showReportBox } from '../boxes/report-box'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { takeJoinApprovedLine } from './join-approved-line'
import { AlignLeft, ArrowLeft, ChevronLeft, ChevronRight, Copy, Film, Globe, Heart, Image as ImageIcon, Images, Info, Layers, Link, Lock, MessageCircle, Pencil, Pin, PinOff, Plus, Send, ShieldOff, Trash2, Users, X, Flag } from 'lucide-react'
import type { ChannelSummary } from '../../../shared/channels'
import { channelContentProtected } from '../../../shared/copy-protection'
import type { ChannelPostsSnapshot, ChannelPostText } from '../../../shared/channel-posts'
import type { PostDraftRecord, PostDraftVisibility } from '../../../shared/channel-post-drafts'
import { composingKey } from '../../../shared/shortcuts'
import { useDesktop } from '../app/store'
import { controller, useUi } from '../app/ui'
import { useShortcut } from '../app/shortcuts'
import { errorText, messageTime, positionTime } from '../app/format'
import { copyText } from '../app/clipboard'
import { draftFlushers, trackWrite } from '../app/drafts'
import { DraftWriter } from '../app/channel-drafts'
import { publishPost, queuedPostText } from '../app/channel-publish'
import { prepareChannelPostPhoto } from '../photos/prepare-channel-post-photo'
import { maxPostPhotos } from '../../../shared/channel-post-photo'
import { retainChannels } from '../app/channel-visibility'
import { AvatarScope, PeerAvatar } from '../ui/avatar'
import { Spinner } from '../ui/controls'
import { Box, confirmBox } from '../ui/layers'
import { showPhotoViewer } from '../ui/photo-viewer'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { showTextEditBox } from '../boxes/text-edit-box'
import { postPinBase, preparePostPin } from './channel-post-pin-state'
import { canClearExtraPin, prepareExtraPin, preparePinResolution, referencedUnpinnedPost } from './channel-post-pin-extra-state'
import { preparePostVisibility, visibilityEditable } from './channel-post-visibility-state'
import { showChannelMedia } from './channel-media-viewer'
import { openComments } from './channel-ui'
import '../styles/channels.css'
import { usePostReads } from './post-reads'
import { locale, tr } from '../../../shared/i18n'
import { subscriberCountText } from '../../../shared/channel-subscriber-count'
import { commentCountFor, editView, enqueueChannelOperation, likeView, removedPosts, useChannelOperations, useCommentNudges } from './channel-operations'
import type { ChannelOperationItem } from '../../../shared/channel-operations'
import { roomRestrictedNotice } from '../../../shared/sanctions'
import { ChannelStoryRing } from './channel-stories'
import { LinkedText } from '../history/linked-text'

type Result = { outcome: 'saved' | 'rejected' | 'uncertain'; message: string }
// ChannelDetailView.ViewMode: the pictures as a grid, the writing as cards.
type ViewMode = 'media' | 'text'
// MorseChannelFeedPreviewAspect: a picture in the feed between 3:4 and 1.91:1, as the channel tab shows it.
function feedAspect(width: number, height: number): number | null {
  return width > 0 && height > 0 ? Math.min(Math.max(width / height, 3 / 4), 1.91) : null
}

const typeLabels: Record<ChannelSummary['type'], string> = { public: tr('공개 채널'), private: tr('비공개 채널'), invite: tr('초대 전용 채널'), unknown: tr('채널') }
// The same words wherever a channel says what kind it is: its screen, its information and its link preview.
export function channelTypeLabel(type: ChannelSummary['type']): string { return typeLabels[type] }

export function channelSubtitle(channel: ChannelSummary | null): string {
  if (channel?.status !== 'ready') return tr('채널')
  return [typeLabels[channel.type], channel.subscriberCount !== null ? subscriberCountText(channel.subscriberCount) : ''].filter(Boolean).join(' · ')
}

export function reportResult(task: Promise<Result>, success?: string): void {
  void trackWrite(task).then(result => {
    if (result.outcome === 'saved') { if (success) controller.toast(success) }
    else controller.toast(result.message, result.outcome === 'rejected' ? 'error' : 'default')
  }).catch(reason => controller.toast(errorText(reason, tr('요청을 처리하지 못했습니다.')), 'error'))
}

// HistoryView::ComposeControls for channel authors: the draft is kept on this
// device and one press publishes through the durable creation journal.
function photoDataURL(bytes: Uint8Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error(tr('사진 미리보기를 만들지 못했습니다.')))
    reader.readAsDataURL(new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }))
  })
}

function ChannelComposer({ accountUid, channelId, onSent }: { accountUid: string; channelId: string; onSent?(): void }) {
  const enterToSend = useDesktop(snapshot => snapshot?.preferences.enterToSend ?? true)
  const [text, setText] = useState(''), [visibility, setVisibility] = useState<PostDraftVisibility>('public')
  const [loaded, setLoaded] = useState(false), [sending, setSending] = useState(false)
  const [photos, setPhotos] = useState<{ id: string; bytes: Uint8Array; url: string }[]>([]), [picking, setPicking] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const latest = useRef<{ text: string; visibility: PostDraftVisibility }>({ text: '', visibility: 'public' })
  const dirty = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const writer = useMemo(() => new DraftWriter<PostDraftRecord>(() => window.morse.readPostDraft(accountUid, { channelId }),
    (expected, revision) => window.morse.savePostDraft(accountUid, { channelId, ...latest.current, expected, revision })), [accountUid, channelId])
  const flush = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current)
    if (!dirty.current) return
    dirty.current = false
    try { await writer.save() } catch (error) { dirty.current = true; throw error }
  }, [writer])
  useEffect(() => {
    let alive = true
    void writer.load().then(record => {
      if (!alive || dirty.current) return
      latest.current = { text: record.text, visibility: record.visibility }; setText(record.text); setVisibility(record.visibility)
    }).catch(() => {}).finally(() => { if (alive) setLoaded(true) })
    draftFlushers.add(flush)
    return () => { alive = false; draftFlushers.delete(flush); void flush().catch(() => {}) }
  }, [writer, flush])
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    // B286: measured on a copy, so the field never collapses to one line on the way (field-height.ts).
    const height = `${fieldHeight(element, 224)}px`
    if (element.style.height !== height) element.style.height = height
  }, [text])
  function change(next: { text: string; visibility: PostDraftVisibility }): void {
    latest.current = next; dirty.current = true; setText(next.text); setVisibility(next.visibility)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { void flush().catch(() => {}) }, 300)
  }
  async function send(): Promise<void> {
    const content = latest.current
    if (sending || !loaded || picking || (!content.text.trim() && !photos.length)) return
    setSending(true)
    clearTimeout(timer.current); dirty.current = false
    try {
      const saved = await writer.save()
      if (!saved.revision) throw new Error(tr('초안을 저장하지 못했습니다.'))
      latest.current = { text: '', visibility: saved.visibility }; setText('')
      const result = await publishPost(accountUid, { channelId, text: saved.text, visibility: saved.visibility, draftRevision: saved.revision }, photos.map(photo => photo.bytes))
      setPhotos([])
      if (result === 'queued') controller.toast(queuedPostText)
      await writer.load().catch(() => {})
      onSent?.()
    } catch (reason) {
      if (!latest.current.text) { latest.current = content; setText(content.text) }
      controller.toast(errorText(reason, tr('글을 게시하지 못했습니다.')), 'error')
      await writer.load().catch(() => {})
    } finally { setSending(false); field.current?.focus({ preventScroll: true }) }
  }
  // ChannelService.createPost: up to 10 photos per post.
  async function addPhotos(): Promise<void> {
    if (picking || sending || photos.length >= maxPostPhotos) return
    setPicking(true)
    try {
      const files = await window.morse.pickChannelPostPhotos(accountUid, maxPostPhotos - photos.length), prepared: typeof photos = []
      for (const file of files) {
        const bytes = await prepareChannelPostPhoto(file, new AbortController().signal)
        prepared.push({ id: crypto.randomUUID(), bytes, url: await photoDataURL(bytes) })
      }
      setPhotos(current => [...current, ...prepared].slice(0, maxPostPhotos))
    } catch (reason) { controller.toast(errorText(reason, tr('사진을 준비하지 못했습니다.')), 'error') }
    finally { setPicking(false) }
  }
  const subscribers = visibility === 'subscribers'
  return <div className="compose">
    {subscribers && <p className="compose-hint">{tr('구독자에게만 공개되는 글로 게시합니다.')}</p>}
    {photos.length > 0 && <div className="channel-compose-photos">{photos.map(photo => <div key={photo.id} className="channel-compose-photo">
      <img src={photo.url} alt="" />
      <button type="button" className="icon-button small" aria-label={tr('사진 빼기')} disabled={sending} onClick={() => setPhotos(current => current.filter(item => item.id !== photo.id))}><X size={14} /></button>
    </div>)}</div>}
    <div className="compose-row">
      <button className={`icon-button channel-compose-visibility${subscribers ? ' subscribers' : ''}`} disabled={!loaded || sending}
        aria-label={subscribers ? tr('공개 범위: 구독자 (눌러서 공개로 변경)') : tr('공개 범위: 공개 (눌러서 구독자로 변경)')}
        onClick={() => change({ ...latest.current, visibility: subscribers ? 'public' : 'subscribers' })}>{subscribers ? <Lock size={20} /> : <Globe size={20} />}</button>
      <button className="icon-button" aria-label={tr('사진 추가')} title={tr('사진 추가 (최대 10장)')} disabled={!loaded || sending || picking || photos.length >= maxPostPhotos} onClick={() => { void addPhotos() }}>{picking ? <Spinner size={18} /> : <ImageIcon size={20} />}</button>
      <textarea ref={field} className="compose-field" rows={1} value={text} maxLength={5000} disabled={!loaded || sending} placeholder={tr('채널에 글 쓰기')} aria-label={tr('채널 글 작성')}
        onChange={event => change({ ...latest.current, text: event.target.value })} onBlur={() => { void flush().catch(() => {}) }}
        onKeyDown={event => {
          if (event.key !== 'Enter' || composingKey(event.nativeEvent)) return
          const modifier = event.metaKey || event.ctrlKey
          if (enterToSend ? !event.shiftKey && !modifier && !event.altKey : modifier) { event.preventDefault(); void send() }
        }} />
      <button className="compose-send" aria-label={tr('게시')} disabled={!loaded || sending || picking || (!text.trim() && !photos.length)} onClick={() => { void send() }}>{sending ? <Spinner size={18} /> : <Send size={20} />}</button>
    </div>
  </div>
}

// ChannelDetailView.floatingComposeButton opens the composer as its own sheet, instead of keeping a
// message field under the channel: a channel is read, not talked in.
function showComposeBox(accountUid: string, channelId: string, name: string): void {
  controller.showLayer(close => <Box title={tr('{0}에 게시', [name])} width={520} onClose={close} className="channel-compose-box">
    <ChannelComposer accountUid={accountUid} channelId={channelId} onSent={close} />
  </Box>)
}

function PostView({ accountUid, post, comments, name, likes, edit, pinned, onLike, onLikers, onMedia, onComments, onMenu, onEditAgain, onEditDrop }: {
  accountUid: string; post: ChannelPostText; comments: number | null; name: string; likes: { selected: boolean | null; count: number | null }; edit: ChannelOperationItem | null; pinned: boolean
  onLike(): void; onLikers?(): void; onMedia(index: number): void; onComments(): void; onMenu(point: { x: number; y: number }): void
  onEditAgain?(): void; onEditDrop?(id: string): void
}) {
  // Words on their way or just confirmed are the post's words; refused ones leave the post its own.
  const text = edit && edit.state !== 'failed' && edit.text !== null ? edit.text : post.text
  const time = positionTime(post.position)
  return <article className="channel-post" onContextMenu={event => { event.preventDefault(); onMenu(pointFor(event, event.currentTarget)) }}>
    <div className="channel-post-head">
      <span className="channel-post-author ellipsis">{name}</span>
      <span className="channel-post-meta">
        {pinned && <Pin size={12} aria-label={tr('고정됨')} />}
        {post.visibility === 'subscribers' && <Lock size={12} aria-label={tr('구독자 공개')} />}
        {/* tdesktop history_view_bottom_info.cpp:486-500: «edited» before the time of a changed message. */}
        {post.edited && <span className="channel-post-edited">{tr('수정됨')}</span>}
        {time !== null && <time dateTime={new Date(time).toISOString()}>{messageTime(time)}</time>}
      </span>
    </div>
    {post.hasMedia && <div className="channel-post-media">
      {/* Instagram shows the picture at the card's full width; Telegram draws a channel post's media in
          the post itself, and a picture that is not there yet keeps its place. */}
      {post.media.map(item => item.picture && item.available
        ? <button key={item.index} type="button" className="channel-post-picture" onClick={() => onMedia(item.index)}
          aria-label={item.kind === 'video' ? tr('동영상 {0} 열기', [item.index + 1]) : tr('사진 {0} 열기', [item.index + 1])}
          style={feedAspect(item.picture.width, item.picture.height) ? { aspectRatio: String(feedAspect(item.picture.width, item.picture.height)) } : undefined}>
          {item.picture.status === 'ready' && item.picture.url
            ? <><img src={item.picture.url} alt="" draggable={false} decoding="async" />{item.picture.video && <span className="channel-post-play"><Film size={18} /></span>}</>
            : item.picture.status === 'error'
              ? <span className="channel-media-chip">{item.kind === 'video' ? <Film size={16} /> : <ImageIcon size={16} />}{item.kind === 'video' ? tr('동영상') : tr('사진')} {item.index + 1}</span>
              // The post's own blurred thumb is drawn while the picture is read, as Telegram draws it under a photo.
              : item.picture.blur ? <img className="blurred" src={item.picture.blur} alt="" draggable={false} decoding="async" />
                : <Spinner size={18} />}
        </button>
        : <button key={item.index} type="button" className="channel-media-chip" disabled={!item.available} onClick={() => onMedia(item.index)}>
          {item.kind === 'video' ? <Film size={16} /> : item.kind === 'image' ? <ImageIcon size={16} /> : <ImageIcon size={16} />}{item.kind === 'video' ? tr('동영상') : item.kind === 'image' ? tr('사진') : tr('지원하지 않는 첨부')} {item.index + 1}
        </button>)}
      {post.mediaCount > post.media.length && <span className="channel-media-more">{tr('외 {0}개', [post.mediaCount - post.media.length])}</span>}
    </div>}
    <div className="channel-post-footer">
      <button type="button" className={`channel-like${likes.selected ? ' active' : ''}`} disabled={likes.selected === null} aria-pressed={likes.selected === true}
        aria-label={likes.selected ? tr('좋아요 취소') : tr('좋아요')} onClick={onLike}>
        <Heart size={18} fill={likes.selected ? 'currentColor' : 'none'} />
      </button>
      {/* iOS PostLikersView opens from the like count. */}
      {likes.count !== null && likes.count > 0 && <button type="button" className="channel-like-count" disabled={!onLikers} aria-label={tr('좋아요 누른 사람')} onClick={onLikers}>{likes.count.toLocaleString(locale())}</button>}
      <button type="button" className="channel-post-comment-action" onClick={onComments} aria-label={tr('댓글')}>
        <MessageCircle size={18} />{comments ? comments.toLocaleString(locale()) : ''}
      </button>
    </div>
    {text && <p className="channel-post-text selectable"><LinkedText accountUid={accountUid} text={text} /></p>}
    {edit?.state === 'pending' && <p className="channel-post-edit">{tr('수정 중…')}</p>}
    {edit?.state === 'failed' && <p className="channel-post-edit failed" role="alert">
      <span>{tr('수정을 반영하지 못했습니다.')}</span>
      {onEditAgain && <button type="button" onClick={onEditAgain}>{tr('다시 수정')}</button>}
      {onEditDrop && <button type="button" onClick={() => onEditDrop(edit.id)}>{tr('취소')}</button>}
    </p>}
    <button type="button" className="channel-post-comments" onClick={onComments}>
      <span>{comments ? tr('댓글 {0}개 모두 보기', [comments.toLocaleString(locale())]) : tr('댓글 남기기')}</span>
    </button>
  </article>
}

// MorseThreeColumnMediaGrid with .portrait4x5 cells: the channel's pictures, three to a row.
function PostTile({ post, channelId, pinned, onOpen }: { post: ChannelPostText; channelId: string; pinned: boolean; onOpen(): void }) {
  const item = post.media.find(entry => entry.picture) ?? post.media[0]
  const picture = item?.picture ?? null
  return <button type="button" className="channel-tile" data-channel-id={channelId} data-post-id={post.id} onClick={onOpen}
    aria-label={post.text ? tr('게시물 열기: {0}', [post.text.slice(0, 40)]) : tr('게시물 열기')}>
    {picture?.status === 'ready' && picture.url ? <img src={picture.url} alt="" draggable={false} decoding="async" />
      : picture?.blur ? <img className="blurred" src={picture.blur} alt="" draggable={false} decoding="async" />
        : picture?.status === 'error' ? <span className="channel-tile-empty"><ImageIcon size={22} /></span>
          : <span className="channel-tile-empty"><Spinner size={20} /></span>}
    {picture?.video && <span className="channel-tile-play"><Film size={20} /></span>}
    {pinned ? <span className="channel-tile-badge"><Pin size={13} /></span>
      : post.mediaCount > 1 ? <span className="channel-tile-badge"><Layers size={13} /></span> : null}
  </button>
}

// GridPostFullScreenWrapper / MultiPostScrollView: a pressed picture opens its whole post, and the
// channel's other posts are one press away on either side.
function PostViewer({ posts, index, name, render, onIndex, onClose }: {
  posts: ChannelPostText[]; index: number; name: string; render(post: ChannelPostText): ReactNode; onIndex(next: number): void; onClose(): void
}) {
  const post = posts[index]
  const go = (step: number): void => { const next = index + step; if (next >= 0 && next < posts.length) onIndex(next) }
  useShortcut(90, command => {
    if (command === 'back') { onClose(); return true }
    if (command === 'previous-dialog') { go(-1); return true }
    if (command === 'next-dialog') { go(1); return true }
    return false
  })
  if (!post) return null
  return <div className="channel-viewer" role="dialog" aria-modal="true" aria-label={name}
    onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}
    onKeyDown={event => { if (event.key === 'ArrowLeft') go(-1); else if (event.key === 'ArrowRight') go(1) }}>
    <button className="channel-viewer-close" aria-label={tr('닫기')} data-autofocus onClick={onClose}><X size={22} /></button>
    {index > 0 && <button className="channel-viewer-nav previous" aria-label={tr('이전 게시물')} onClick={() => go(-1)}><ChevronLeft size={30} /></button>}
    {index < posts.length - 1 && <button className="channel-viewer-nav next" aria-label={tr('다음 게시물')} onClick={() => go(1)}><ChevronRight size={30} /></button>}
    <div className="channel-viewer-body" onMouseDown={event => event.stopPropagation()}>{render(post)}</div>
  </div>
}

// ChannelDetailView.profileHeader: the cover, the channel picture over it, the name, what the channel
// says about itself, and how many subscribers and posts it has.
function ChannelProfile({ accountUid, channelId, channel, posts, onDiscussion, discussion }: {
  accountUid: string; channelId: string; channel: ChannelSummary | null; posts: number | null; discussion: boolean; onDiscussion(): void
}) {
  const [coverRequestId] = useState(() => crypto.randomUUID())
  const ready = channel?.status === 'ready' ? channel : null
  const hasCover = Boolean(ready?.hasCover)
  useEffect(() => {
    if (!hasCover) return
    void window.morse.showChannelCover(accountUid, { requestId: coverRequestId, channelId }).catch(() => {})
    return () => { void window.morse.hideChannelCover(accountUid, coverRequestId).catch(() => {}) }
  }, [accountUid, channelId, coverRequestId, hasCover])
  const coverUrl = ready?.cover?.status === 'ready' ? ready.cover.url : null
  const avatarUrl = ready?.avatar?.status === 'ready' ? ready.avatar.url : null
  const name = ready?.name || tr('채널')
  return <header className="channel-profile">
    <div className="channel-profile-cover">{coverUrl ? <img src={coverUrl} alt="" draggable={false} /> : <span aria-hidden="true">{name.slice(0, 1)}</span>}</div>
    <div className="channel-profile-main">
      <PeerAvatar id={channelId} name={name} image={ready?.avatar ?? null} size={96} kind="channel" surface="channels" priority
        onOpen={avatarUrl ? () => showPhotoViewer(avatarUrl, name) : undefined} />
      <div className="channel-profile-text">
        <h1 className="selectable">{name}{ready && ready.type !== 'public' && <Lock size={15} aria-label={typeLabels[ready.type]} />}</h1>
        <p className="channel-profile-counts">
          <span><strong>{posts === null ? '—' : posts.toLocaleString(locale())}</strong> {tr('게시물', [], 'kind')}</span>
          <span><strong>{ready?.subscriberCount === null || ready?.subscriberCount === undefined ? '—' : ready.subscriberCount.toLocaleString(locale())}</strong> {tr('구독자')}</span>
        </p>
        {ready?.description && <p className="channel-profile-about selectable">{ready.description}</p>}
        {ready?.tags && ready.tags.length > 0 && <p className="channel-profile-tags">{ready.tags.map(tag => `#${tag}`).join(' ')}</p>}
        <div className="channel-profile-actions">
          {discussion && <button type="button" className="button secondary" onClick={onDiscussion}><MessageCircle size={16} />{tr('토론방')}</button>}
          <button type="button" className="button secondary" onClick={() => controller.toggleRight('info')}><Users size={16} />{tr('채널 정보')}</button>
        </div>
      </div>
    </div>
  </header>
}

// ChannelDetailView: the channel as its own screen — the profile, then its pictures as a grid and its
// writing as cards, the way iOS shows it. It is not a chat room, and does not look like one.
export function ChannelSection({ accountUid, channelId, oneColumn, leftmost }: { accountUid: string; channelId: string; oneColumn: boolean; leftmost: boolean }) {
  const channel = useDesktop(state => state?.channels?.items.find(item => item.id === channelId) ?? null)
  const [requestId] = useState(() => crypto.randomUUID())
  const [attempt, setAttempt] = useState(0)
  const snapshot = useDesktop(state => { const value = state?.channels?.posts; return value?.requestId === requestId && value.channelId === channelId ? value : null })
  const [count, setCount] = useState(30)
  const [mode, setMode] = useState<ViewMode>('media')
  const [viewing, setViewing] = useState<string | null>(null)
  // Likes, new words and deletes still on their way, drawn as done (channel-operations.ts).
  const operations = useChannelOperations(accountUid, channelId)
  useCommentNudges()
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => retainChannels(accountUid), [accountUid])
  useEffect(() => {
    void window.morse.openChannelPosts(accountUid, { requestId, channelId }).catch(reason => controller.toast(errorText(reason, tr('채널 게시물을 불러오지 못했습니다.')), 'error'))
    return () => { void window.morse.closeChannelPosts(accountUid, requestId).catch(() => {}) }
  }, [accountUid, channelId, requestId, attempt])
  const gone = useMemo(() => removedPosts(operations), [operations])
  const posts = useMemo(() => snapshot?.status === 'ready' ? snapshot.posts.filter(post => !gone.has(post.id)) : null, [snapshot, gone])
  // MorseChannelPostReadMarks: a post on screen here is read in this channel.
  usePostReads(accountUid, scroller, Boolean(posts?.length))
  const name = channel?.status === 'ready' ? channel.name : tr('채널')
  // Backlog #80: a channel that is not public is left out of screenshots and its words are not copied (shared/copy-protection.ts).
  const copyProtected = channelContentProtected(channel?.type)
  // B515: the first time this device opens a channel joined by an approved request, its line shows once (join-approved-line.ts).
  const [approvedLine, setApprovedLine] = useState<string | null>(null)
  const joinedByRequest = channel?.joinedByRequest === true
  useEffect(() => { if (takeJoinApprovedLine(accountUid, channelId, joinedByRequest)) setApprovedLine(channelId) }, [accountUid, channelId, joinedByRequest])
  const pinnedId = snapshot?.pins?.reference.status === 'known' ? snapshot.pins.reference.postId : null
  const pinnedPost = pinnedId ? posts?.find(post => post.id === pinnedId) ?? null : null
  const unresolvedPin = referencedUnpinnedPost(snapshot)
  // ChannelDetailView.filteredPosts: the pinned post has its own place above, and each tab keeps the
  // posts it is about — pictures in the grid, writing in the cards.
  const listed = useMemo(() => (posts ?? []).filter(post => post.id !== pinnedId), [posts, pinnedId])
  const filtered = useMemo(() => listed.filter(post => (mode === 'media' ? post.hasMedia : !post.hasMedia)), [listed, mode])
  const shown = useMemo(() => filtered.slice(0, count), [filtered, count])
  useEffect(() => { setCount(30) }, [mode])
  // The channel still names a post whose own pin flag is off; the owner chooses which side wins.
  const resolvePin = (action: 'restore' | 'clear'): void => {
    if (!snapshot) return
    try { reportResult(window.morse.resolveChannelPostPin(accountUid, preparePinResolution(snapshot, action)), action === 'restore' ? tr('게시물을 다시 고정했습니다.') : tr('고정을 비웠습니다.')) }
    catch (reason) { controller.toast(errorText(reason, tr('고정 정보를 다시 확인해 주세요.')), 'error') }
  }

  const loadOlder = (): void => { if (count < filtered.length) setCount(value => Math.min(filtered.length, value + 30)) }
  const onScroll = (): void => {
    const element = scroller.current
    if (element && element.scrollHeight - element.scrollTop - element.clientHeight < 400) loadOlder()
  }
  // A post opened from elsewhere — a discussion room's post card, the channel tab's feed — shows
  // itself, the way iOS opens it full screen (presentChannelPostFullscreen).
  const openedAt = useUi(state => state.channelId === channelId ? state.channelPostId : null)
  useEffect(() => {
    if (!openedAt || !posts) return
    const post = posts.find(item => item.id === openedAt)
    if (post) { setMode(post.hasMedia ? 'media' : 'text'); setViewing(post.id) }
    controller.clearChannelPost()
  }, [openedAt, posts])
  // A post that has gone (deleted, or filtered away) closes the viewer instead of showing nothing.
  const viewerPosts = useMemo(() => (pinnedPost ? [pinnedPost, ...filtered] : filtered), [pinnedPost, filtered])
  const viewingIndex = viewing ? viewerPosts.findIndex(post => post.id === viewing) : -1
  useEffect(() => { if (viewing && posts && viewingIndex < 0) setViewing(null) }, [viewing, posts, viewingIndex])

  function likeState(post: ChannelPostText): { selected: boolean | null; count: number | null } {
    return likeView({ selected: post.likes.selected, count: post.likes.count }, operations, post.id)
  }
  // The heart changes at once and the device queue carries the choice until the server shows it; a newer press
  // replaces one still waiting, so the post ends as it was last left (Android Q88, Telegram's sendReaction).
  function toggleLike(post: ChannelPostText): void {
    const view = likeState(post)
    if (post.likes.status !== 'ready' || view.selected === null) { controller.toast(post.likes.message || tr('좋아요 상태를 확인하고 있습니다.')); return }
    void enqueueChannelOperation(accountUid, { kind: 'post-like', id: crypto.randomUUID(), channelId, postId: post.id, liked: !view.selected })
  }

  // New words go to the device queue and show at once; words the server refused stay here for another try.
  function editPost(post: ChannelPostText): void {
    // Words the server has just confirmed are the post's words, whether or not its copy shows them yet: the edit starts
    // from them, and they are not a change to keep or drop.
    const shown = editView(operations, post.id), waiting = shown?.state === 'settled' ? null : shown
    const original = post.editableText === null ? null : shown?.state === 'settled' && shown.text !== null ? shown.text : post.editableText
    if (original === null) return
    showTextEditBox({ title: tr('게시물 수정'), label: tr('본문'), initial: waiting?.text ?? original, maxLength: 5000, multiline: true, allowEmpty: false,
      save: async text => {
        if (text === original) { if (waiting) await window.morse.discardChannelOperation(accountUid, waiting.id); return { outcome: 'saved', message: '' } }
        await trackWrite(window.morse.enqueueChannelOperation(accountUid, { kind: 'post-text', id: crypto.randomUUID(), channelId, postId: post.id, original, text }))
        return { outcome: 'saved', message: '' }
      } })
  }
  function openPostMenu(state: ChannelPostsSnapshot, post: ChannelPostText, point: { x: number; y: number }): void {
    const base = postPinBase(state), owner = state.pins?.owned === true
    const sharing = channel?.status === 'ready' ? channel.publicSharing : null
    const canPin = owner && Boolean(base) && post.pinFlag === 'unpinned' && post.editableText !== null
    const canUnpin = owner && base?.previous?.id === post.id
    const pin = (next: string | null): void => {
      try { reportResult(window.morse.saveChannelPostPin(accountUid, preparePostPin(state, next)), next ? tr('게시물을 고정했습니다.') : tr('고정을 해제했습니다.')) }
      catch (reason) { controller.toast(errorText(reason, tr('고정 정보를 다시 확인해 주세요.')), 'error') }
    }
    const clearExtra = (): void => {
      try { reportResult(window.morse.clearChannelPostExtraPin(accountUid, prepareExtraPin(state, post.id)), tr('별도 고정 표시를 해제했습니다.')) }
      catch (reason) { controller.toast(errorText(reason, tr('고정 정보를 다시 확인해 주세요.')), 'error') }
    }
    const visibility = (): void => {
      try { reportResult(window.morse.setPostVisibility(accountUid, preparePostVisibility(state, post.id)), tr('공개 범위를 변경했습니다.')) }
      catch (reason) { controller.toast(errorText(reason, tr('공개 범위를 다시 확인해 주세요.')), 'error') }
    }
    // Telegram takes a deleted post off the screen at once; the device queue deletes it on the server.
    const remove = async (): Promise<void> => {
      if (!await confirmBox({ title: tr('게시물 삭제'), text: tr('이 게시물을 채널에서 삭제할까요?'), confirm: tr('삭제'), danger: true })) return
      void enqueueChannelOperation(accountUid, { kind: 'post-delete', id: crypto.randomUUID(), channelId, postId: post.id })
    }
    popupMenu.open(point, [
      { label: tr('댓글 보기'), icon: <MessageCircle size={18} />, onSelect: () => openComments(channelId, post.id) },
      !copyProtected && post.text ? { label: tr('텍스트 복사'), icon: <Copy size={18} />, onSelect: () => { const copied = copyText(post.text); controller.toast(copied ? tr('텍스트를 복사했습니다.') : tr('텍스트를 복사하지 못했습니다.'), copied ? 'default' : 'error') } } : null,
      sharing && post.visibility === 'public' ? { label: tr('링크 복사'), icon: <Link size={18} />, onSelect: () => {
        void window.morse.copyListedChannelLink(accountUid, { requestId, channelId, channelVersion: sharing.version, post: { id: post.id, revision: post.revision } })
          .then(() => controller.toast(tr('게시물 링크를 복사했습니다.'))).catch(reason => controller.toast(errorText(reason, tr('링크를 복사하지 못했습니다.')), 'error'))
      } } : null,
      post.own || canPin || canUnpin || canClearExtraPin(state, post.id) ? 'separator' : null,
      canPin ? { label: base?.previous ? tr('이 게시물로 고정 교체') : tr('고정'), icon: <Pin size={18} />, onSelect: () => pin(post.id) } : null,
      canUnpin ? { label: tr('고정 해제'), icon: <PinOff size={18} />, onSelect: () => pin(null) } : null,
      canClearExtraPin(state, post.id) ? { label: tr('별도 고정 표시 해제'), icon: <PinOff size={18} />, onSelect: clearExtra } : null,
      post.own && post.editableText !== null ? { label: tr('수정'), icon: <Pencil size={18} />, onSelect: () => editPost(post) } : null,
      post.own && visibilityEditable(state, post.id) ? { label: post.visibility === 'public' ? tr('구독자에게만 공개') : tr('모두에게 공개'), icon: post.visibility === 'public' ? <Lock size={18} /> : <Globe size={18} />, onSelect: visibility } : null,
      // A1 §3-5 (Telegram's rule): the owner or a canDeleteMessages admin deletes any post, an author their own, whatever
      // comments or media it has; the server takes away its media, its discussion copy and the post count.
      (post.own || state.authoring?.moderates === true) && state.pins?.channelVersion ? { label: tr('삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void remove() } } : null,
      // iOS ChannelDetailView post menu «신고» (ChannelReportView .post).
      !post.own ? 'separator' : null,
      !post.own ? { label: tr('신고'), icon: <Flag size={18} />, danger: true, onSelect: () => showReportBox(accountUid, { type: 'post', targetId: post.id, channelId }, tr('신고')) } : null
    ])
  }

  const postCard = (post: ChannelPostText): ReactNode => <PostView accountUid={accountUid} post={post} comments={commentCountFor(accountUid, channelId, post.id, post.commentCount)} name={name} likes={likeState(post)} edit={editView(operations, post.id)} pinned={post.id === pinnedId}
    onEditAgain={() => editPost(post)} onEditDrop={id => { void window.morse.discardChannelOperation(accountUid, id).catch(() => {}) }}
    onLike={() => toggleLike(post)} onLikers={() => showPostLikers(accountUid, channelId, post.id)} onMedia={index => showChannelMedia(accountUid, channelId, requestId, post, index, name)}
    onComments={() => openComments(channelId, post.id)} onMenu={point => { if (snapshot) openPostMenu(snapshot, post, point) }} />

  const discussionChat = channel?.status === 'ready' && channel.discussion?.status === 'known' ? channel.discussion.chatId : null
  const discussionListed = useDesktop(state => discussionChat ? Boolean(state?.dialogs.some(dialog => dialog.id === discussionChat)) : false)
  const openDiscussion = async (): Promise<void> => {
    const version = channel?.status === 'ready' ? channel.version : null
    if (!discussionChat || !version) return
    if (!discussionListed) { controller.toggleRight('info'); return }
    try { controller.openChat((await window.morse.resolveChannelDiscussion(accountUid, { channelId, version, chatId: discussionChat })).chatId) }
    catch (reason) { controller.toast(errorText(reason, tr('토론방을 열지 못했습니다.')), 'error') }
  }
  const authoring = snapshot?.authoring ?? null
  // A10 §4 (Telegram restriction_reason): a channel the operator closed shows why instead of its posts.
  const closed = channel?.restricted === true
  const canPost = authoring?.permission === 'allowed' && !closed

  // The channels tab is not always beside this screen (a chat-list inquiry row and a shared link open it on
  // their own), so it asks for the channel's picture itself. Every mounted scope of one surface adds to the
  // same list, so this never replaces what the tab is showing.
  const storyList = useDesktop(state => state?.channelStories?.[channelId] ?? null)
  useEffect(() => {
    void window.morse.setChannelStoryScreen(accountUid, channelId).catch(() => {})
    return () => { void window.morse.setChannelStoryScreen(accountUid, null).catch(() => {}) }
  }, [accountUid, channelId])
  return <AvatarScope accountUid={accountUid} enabled surface="channels"><section className="channel-section" aria-label={name} data-copy-protected={copyProtected || undefined}>
    <header className={`top-bar${leftmost ? ' leftmost' : ''}`}>
      {oneColumn && <button className="icon-button" aria-label={tr('뒤로')} onClick={() => controller.closeChat()}><ArrowLeft size={20} /></button>}
      {/* B408 S2 (tdesktop: the top bar's userpic shows a peer's stories and opens them): a channel with stories now has its
          ring here, even one this account does not follow (getMorseChannelStories, channel-stories.ts setScreen). */}
      {storyList && <ChannelStoryRing accountUid={accountUid} channel={{ id: channelId, name, avatar: channel?.avatar ?? null }} owned={channel?.owned === true} size={40}
        onOpen={() => controller.toggleRight('info')} />}
      <button type="button" className="top-bar-peer" onClick={() => controller.toggleRight('info')}>
        {!storyList && <PeerAvatar id={channelId} name={name} image={channel?.avatar ?? null} size={40} kind="channel" surface="channels" priority />}
        <span className="top-bar-title"><strong className="ellipsis">{name}</strong><span className="ellipsis">{channelSubtitle(channel)}</span></span>
      </button>
      <button className="icon-button" aria-label={tr('채널 정보')} onClick={() => controller.toggleRight('info')}><Info size={20} /></button>
    </header>
    <div className="channel-page" ref={scroller} onScroll={onScroll}>
      <ChannelProfile accountUid={accountUid} channelId={channelId} channel={channel} posts={channel?.status === 'ready' ? channel.postCount : null}
        discussion={Boolean(discussionChat)} onDiscussion={() => { void openDiscussion() }} />
      {approvedLine === channelId && <div className="channel-service-line" role="status"><span className="service-pill">{tr('가입 요청이 승인되었어요.')}</span></div>}
      {unresolvedPin && <div className="channel-pin-status" role="status">
        <PinOff size={18} /><span>{tr('고정된 게시물의 고정 표시가 꺼져 있습니다.')}</span>
        <button className="button flat" onClick={() => resolvePin('restore')}>{tr('다시 고정')}</button>
        <button className="button flat" onClick={() => resolvePin('clear')}>{tr('고정 비우기')}</button>
      </div>}
      {closed && <div className="channel-feed-state" role="status"><ShieldOff size={34} /><span>{roomRestrictedNotice()}</span></div>}
      {!closed && pinnedPost && !unresolvedPin && <section className="channel-pinned-post" aria-label={tr('고정된 게시물')}>
        <span className="channel-pinned-label"><Pin size={13} />{tr('고정된 게시물')}</span>
        <div className="channel-post-row" data-channel-id={channelId} data-post-id={pinnedPost.id}>{postCard(pinnedPost)}</div>
      </section>}
      {!closed && <><div className="channel-tabs" role="tablist" aria-label={tr('보기 방식')}>
        <button type="button" role="tab" aria-selected={mode === 'media'} onClick={() => setMode('media')}><Images size={16} />{tr('미디어')}</button>
        <button type="button" role="tab" aria-selected={mode === 'text'} onClick={() => setMode('text')}><AlignLeft size={16} />{tr('글', [], 'tab')}</button>
      </div>
      {!snapshot || snapshot.status === 'loading' ? <div className="channel-feed-state" role="status"><Spinner size={26} /></div>
        : snapshot.status !== 'ready' ? <div className="channel-feed-state" role="status"><p>{snapshot.message || tr('채널 게시물을 불러오지 못했습니다.')}</p><button className="button secondary" onClick={() => setAttempt(value => value + 1)}>{tr('다시 시도')}</button></div>
          : !shown.length ? <div className="channel-feed-state">
            {mode === 'media' ? <ImageIcon size={34} /> : <AlignLeft size={34} />}
            <span>{mode === 'media' ? tr('아직 미디어 게시물이 없습니다') : tr('아직 글 게시물이 없습니다')}</span>
            {canPost && <button className="button secondary" onClick={() => showComposeBox(accountUid, channelId, name)}>{tr('첫 게시물 쓰기')}</button>}
          </div>
            : mode === 'media' ? <div className="channel-grid">
              {shown.map(post => <PostTile key={post.id} post={post} channelId={channelId} pinned={post.id === pinnedId} onOpen={() => setViewing(post.id)} />)}
            </div>
              : <div className="channel-cards">
                {shown.map(post => <div key={post.id} className="channel-post-row" data-channel-id={channelId} data-post-id={post.id}>{postCard(post)}</div>)}
              </div>}
      </>}
      {!closed && shown.length > 0 && count < filtered.length && <div className="channel-feed-more"><button className="button flat" onClick={loadOlder}>{tr('이전 게시물 더 보기')}</button></div>}
    </div>
    {canPost && viewingIndex < 0 && <button type="button" className="channel-compose-fab" aria-label={tr('새 게시물')} title={tr('새 게시물')} onClick={() => showComposeBox(accountUid, channelId, name)}><Plus size={26} /></button>}
    {viewingIndex >= 0 && <PostViewer posts={viewerPosts} index={viewingIndex} name={name} render={postCard}
      onIndex={next => setViewing(viewerPosts[next]?.id ?? null)} onClose={() => setViewing(null)} />}
  </section></AvatarScope>
}
