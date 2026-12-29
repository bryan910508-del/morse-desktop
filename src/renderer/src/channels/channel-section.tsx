import { inlineJpegSrc } from '../../../shared/media-metadata'
import { showPostLikers } from './post-likers-box'
import { postSafetyItems } from './post-menu'
import { openWithWriter } from './post-writer'
import { showChannelPostForwardBox } from '../boxes/channel-forward-box'
import { PostShareButton, postShare, useSharesPosts } from './post-share'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ReactNode, Fragment } from 'react'
import { takeJoinApprovedLine } from './join-approved-line'
import { AlignLeft, ArrowLeft, ChevronLeft, ChevronRight, Copy, Download, Film, Forward, Globe, Heart, Image as ImageIcon, Images, Info, Layers, Link, Lock, MessageCircle, Pencil, Pin, PinOff, Play, Plus, ShieldOff, Trash2, X } from 'lucide-react'
import type { ChannelSummary } from '../../../shared/channels'
import { channelContentProtected } from '../../../shared/copy-protection'
import type { ChannelPostsSnapshot, ChannelPostText } from '../../../shared/channel-posts'
import type { ChannelHomeImage } from '../../../shared/channel-home'
import { useDesktop } from '../app/store'
import { useVideoShown } from '../history/video-shown'
import { controller, useUi } from '../app/ui'
import { useShortcut } from '../app/shortcuts'
import { errorText, fullTime, initials, messageTime, positionTime, sameDay, serviceDate } from '../app/format'
import { copyText } from '../app/clipboard'
import { trackWrite } from '../app/drafts'
import { retainChannels } from '../app/channel-visibility'
import { AvatarScope, PeerAvatar } from '../ui/avatar'
import { Spinner } from '../ui/controls'
import { confirmBox } from '../ui/layers'
import { keptWords } from '../ui/words-box'
import { showPhotoViewer } from '../ui/photo-viewer'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { showTextEditBox } from '../boxes/text-edit-box'
import { postPinBase, preparePostPin } from './channel-post-pin-state'
import { canClearExtraPin, prepareExtraPin, preparePinResolution, referencedUnpinnedPost } from './channel-post-pin-extra-state'
import { audienceEditable, closedChannel, preparePostVisibility, shownAudience } from './channel-post-visibility-state'
import { showChannelMedia } from './channel-media-viewer'
import { showComposeBox } from './channel-post-box'
import { MoreButton, onPostBlank } from './post-press'
import { gridVideoStop } from './channel-video-steps'
import { openComments } from './channel-ui'
import '../styles/channels.css'
import { usePostReads } from './post-reads'
import { cancelPost } from '../app/channel-publish'
import { uploadPercent } from '../../../shared/channel-post-creation'
import { useShownPosts } from './shown-posts'
import { SwipeBack, useSwipeBack } from '../history/use-swipe'
import { ChannelAbout, placeWithoutAbout } from './channel-about'
import { ChannelCover } from './channel-cover'
import { FeedFilm, FilmScreens } from './feed-film'
import { FilmScreen } from './film-chooser'
import { decodingOf, drawnPosts, dropKeptChannel, keepChannel, keptChannel, narrowed, pressedPost, shownPictures, type ChannelViewMode } from './kept-channels'
import { locale, tr } from '../../../shared/i18n'
import { subscriberCountText } from '../../../shared/channel-subscriber-count'
import { commentCountFor, editView, enqueueChannelOperation, likeView, removedPosts, useChannelOperations, useCommentNudges } from './channel-operations'
import type { ChannelOperationItem } from '../../../shared/channel-operations'
import { roomRestrictedNotice } from '../../../shared/sanctions'
import { ChannelStoryRing } from './channel-stories'
import { LinkedText } from '../history/linked-text'

// P2 gaps-9 ★1 (HistoryView::Element date bar, history_view_element.cpp:2665-2681): a band with the day over the first post of
// each day in the cards — the first card too, and none for a post with no time yet.
const postDayBand = (before: ChannelPostText | undefined, post: ChannelPostText): boolean => {
  const time = positionTime(post.position)
  if (time === null) return false
  const prior = before ? positionTime(before.position) : null
  return prior === null || !sameDay(prior, time)
}

type Result = { outcome: 'saved' | 'rejected' | 'uncertain'; message: string }
// MorseChannelFeedPreviewAspect: a picture in the feed between 3:4 and 1.91:1, as the channel tab shows it.
export function feedAspect(width: number, height: number): number | null {
  return width > 0 && height > 0 ? Math.min(Math.max(width / height, 3 / 4), 1.91) : null
}

const typeLabels: Record<ChannelSummary['type'], string> = { public: tr('공개 채널'), private: tr('비공개 채널'), invite: tr('비공개 채널'), unknown: tr('채널') }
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

// #163: a post's video is fetched ahead while its picture is on screen, under the limit for channels.
function PostPicture({ accountUid, channelId, requestId, post, item, ...button }: {
  accountUid: string; channelId: string; requestId: string; post: ChannelPostText; item: ChannelPostText['media'][number]
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const place = useRef<HTMLButtonElement>(null), selectionId = useRef(crypto.randomUUID())
  useVideoShown(place, item.kind === 'video' && item.videoAvailable, shown => {
    void window.morse.channelVideoShown(accountUid, { requestId, channelId, postId: post.id, revision: post.revision, index: item.index, selectionId: selectionId.current, presentation: 'video' }, shown).catch(() => {})
  }, `${accountUid}/${requestId}/${post.id}/${item.index}`)
  return <div className="film-place"><button ref={place} type="button" className="channel-post-picture" {...button} />
    {item.kind === 'video' && item.videoAvailable && <FeedFilm accountUid={accountUid} film={{ surface: 'channel', requestId, channelId, postId: post.id, revision: post.revision, index: item.index }} />}</div>
}

function PostView({ accountUid, channelId, requestId, post, comments, name, likes, edit, pinned, onLike, onLikers, onMedia, onFetch, onComments, onShare, onMenu, onEditAgain, onEditDrop }: {
  accountUid: string; channelId: string; requestId: string; post: ChannelPostText; comments: number | null; name: string; likes: { selected: boolean | null; count: number | null }; edit: ChannelOperationItem | null; pinned: boolean
  onLike(): void; onLikers?(): void; onMedia(index: number): void; onFetch(index: number): void; onComments(): void; onShare: (() => void) | null; onMenu(point: { x: number; y: number }): void
  onEditAgain?(): void; onEditDrop?(id: string): void
}) {
  // Words on their way or just confirmed are the post's words; refused ones leave the post its own.
  const text = edit && edit.state !== 'failed' && edit.text !== null ? edit.text : post.text
  const time = positionTime(post.position)
  // It only gives the like, as on both phones (addLike, likeOnDoubleTap): one there already stays.
  return <article className="channel-post" onContextMenu={event => { event.preventDefault(); onMenu(pointFor(event, event.currentTarget)) }}
    onDoubleClick={event => { if (likes.selected === false && onPostBlank(event.target, event.clientX, event.clientY)) { window.getSelection()?.removeAllRanges(); onLike() } }}>
    <div className="channel-post-head">
      <span className="channel-post-author ellipsis">{name}</span>
      <span className="channel-post-meta">
        {pinned && <Pin size={12} aria-label={tr('고정됨')} />}
        {post.visibility === 'subscribers' && <Lock size={12} aria-label={tr('구독자 공개')} />}
        {/* tdesktop history_view_bottom_info.cpp:486-500: «edited» before the time of a changed message. */}
        {post.edited && <span className="channel-post-edited">{tr('편집됨')}</span>}
        {time !== null && <time dateTime={new Date(time).toISOString()} title={fullTime(time)}>{messageTime(time)}</time>}
      </span>
    </div>
    {post.hasMedia && <div className="channel-post-media">
      {/* Instagram shows the picture at the card's full width; Telegram draws a channel post's media in
          the post itself, and a picture that is not there yet keeps its place. */}
      {post.media.map(item => item.picture && item.available
        ? <PostPicture key={item.index} accountUid={accountUid} channelId={channelId} requestId={requestId} post={post} item={item} onClick={() => { if (heldPicture(item.picture)) onFetch(item.index); else onMedia(item.index) }}
          aria-label={heldPicture(item.picture) ? tr('사진 내려받기') : item.kind === 'video' ? tr('동영상 {0} 열기', [item.index + 1]) : tr('사진 {0} 열기', [item.index + 1])}
          style={feedAspect(item.picture.width, item.picture.height) ? { aspectRatio: String(feedAspect(item.picture.width, item.picture.height)) } : undefined}>
          {item.picture.status === 'ready' && item.picture.url
            ? <><img src={item.picture.url} alt="" draggable={false} decoding={decodingOf(item.picture.url)} />{item.picture.video && <span className="channel-post-play"><Play size={18} fill="currentColor" /></span>}</>
            : item.picture.status === 'error'
              ? <span className="channel-media-chip">{item.kind === 'video' ? <Film size={16} /> : <ImageIcon size={16} />}{item.kind === 'video' ? tr('동영상') : tr('사진')} {item.index + 1}</span>
              // The post's own blurred thumb is drawn while the picture is read, as Telegram draws it under a photo.
              : <>{inlineJpegSrc(item.picture.blur) ? <img className="blurred" src={inlineJpegSrc(item.picture.blur)} alt="" draggable={false} decoding="async" />
                : item.picture.status !== 'held' && <Spinner size={18} />}
              {item.picture.status === 'held' && <span className="channel-post-play">{item.picture.video ? <Play size={18} fill="currentColor" /> : <Download size={20} />}</span>}</>}
        </PostPicture>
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
      {likes.count !== null && likes.count > 0 && <button type="button" className="channel-like-count" disabled={!onLikers} aria-label={tr('좋아요 {0}', [likes.count.toLocaleString(locale())])} onClick={onLikers}>{likes.count.toLocaleString(locale())}</button>}
      <button type="button" className="channel-post-comment-action" onClick={onComments} aria-label={comments ? tr('댓글 {0}개 모두 보기', [comments.toLocaleString(locale())]) : tr('댓글')}>
        <MessageCircle size={18} />{comments ? comments.toLocaleString(locale()) : ''}
      </button>
      <PostShareButton onShare={onShare} className="channel-post-comment-action" size={18} />
      <MoreButton onMenu={onMenu} />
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

// #616: a photo automatic download held back has its arrow here as in a chat, and the press gets it where it is
// (history_view_photo.cpp:445-456, message.tsx MediaTile). A video keeps its play mark: a press opens it.
const heldPicture = (picture: ChannelHomeImage | null | undefined): boolean => picture?.status === 'held' && !picture.video
const fetchPicture = (accountUid: string, channelId: string, postId: string, index: number): void => { void window.morse.fetchChannelPicture(accountUid, 'channel', { channelId, postId, index }).catch(() => {}) }

// MorseThreeColumnMediaGrid with .portrait4x5 cells: the channel's pictures, three to a row.
function PostTile({ accountUid, post, channelId, pinned, onOpen, onMenu }: { accountUid: string; post: ChannelPostText; channelId: string; pinned: boolean; onOpen(): void; onMenu(point: { x: number; y: number }): void }) {
  const item = post.media.find(entry => entry.picture) ?? post.media[0]
  const picture = item?.picture ?? null, held = heldPicture(picture)
  return <button type="button" className="channel-tile" data-channel-id={channelId} data-post-id={post.id} onClick={() => { if (held && item) fetchPicture(accountUid, channelId, post.id, item.index); else onOpen() }}
    onContextMenu={event => { event.preventDefault(); onMenu(pointFor(event)) }}
    aria-label={held ? tr('사진 내려받기') : post.text ? tr('게시물 열기: {0}', [post.text.slice(0, 40)]) : tr('게시물 열기')}>
    {picture?.status === 'ready' && picture.url ? <img src={picture.url} alt="" draggable={false} decoding={decodingOf(picture.url)} />
      : inlineJpegSrc(picture?.blur) ? <img className="blurred" src={inlineJpegSrc(picture?.blur)} alt="" draggable={false} decoding="async" />
        : held ? null
        : picture?.status === 'error' || picture?.status === 'held' ? <span className="channel-tile-empty"><ImageIcon size={22} /></span>
          : <span className="channel-tile-empty"><Spinner size={20} /></span>}
    {held ? <span className="channel-tile-play"><Download size={20} /></span> : picture?.video && <span className="channel-tile-play"><Play size={20} fill="currentColor" /></span>}
    {pinned ? <span className="channel-tile-badge"><Pin size={13} /></span>
      : post.mediaCount > 1 ? <span className="channel-tile-badge"><Layers size={13} /></span> : null}
  </button>
}

// GridPostFullScreenWrapper / MultiPostScrollView: a pressed picture opens its whole post, and the
// channel's other posts are one press away on either side.
function PostViewer({ posts, index, name, render, onIndex, onClose }: {
  posts: ChannelPostText[]; index: number; name: string; render(post: ChannelPostText): ReactNode; onIndex(next: number): void; onClose(): void
}) {
  const post = posts[index], [films] = useState(() => new FilmScreen())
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
    <div className="channel-viewer-body" onMouseDown={event => event.stopPropagation()}><FilmScreens.Provider value={films}>{render(post)}</FilmScreens.Provider></div>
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
    {/* A cover on its way has its place already: nothing under it moves when it comes. */}
    {hasCover && ready?.cover?.status !== 'error' ? <ChannelCover url={coverUrl} place="profile" name={name} /> : <div className="channel-cover none"><span aria-hidden="true">{initials(name)}</span></div>}
    <div className="channel-profile-main">
      <PeerAvatar id={channelId} name={name} image={ready?.avatar ?? null} size={96} kind="channel" surface="channels" priority
        onOpen={avatarUrl ? () => showPhotoViewer(avatarUrl, name) : undefined} />
      <div className="channel-profile-text">
        <h1 className="selectable">{name}{ready && ready.type !== 'public' && <Lock size={15} aria-label={typeLabels[ready.type]} />}</h1>
        <p className="channel-profile-counts">
          <span><strong>{posts === null ? '—' : posts.toLocaleString(locale())}</strong> {tr('게시물', [], 'kind')}</span>
          <span><strong>{ready?.subscriberCount === null || ready?.subscriberCount === undefined ? '—' : ready.subscriberCount.toLocaleString(locale())}</strong> {tr('구독자')}</span>
        </p>
        {ready?.description && <ChannelAbout key={channelId} accountUid={accountUid} text={ready.description} />}
        {ready?.tags && ready.tags.length > 0 && <p className="channel-profile-tags">{ready.tags.map(tag => `#${tag}`).join(' ')}</p>}
        {/* #685: the channel's own window opens from the bar above, by its name and its ⓘ; a second button here did the same. */}
        {discussion && <div className="channel-profile-actions">
          <button type="button" className="button secondary" onClick={onDiscussion}><MessageCircle size={16} />{tr('토론방')}</button>
        </div>}
      </div>
    </div>
  </header>
}

// ChannelDetailView: the channel as its own screen — the profile, then its pictures as a grid and its
// writing as cards, the way iOS shows it. It is not a chat room, and does not look like one.
// #658: a post of this channel whose photos and videos are going up, its box closed: how far it is, and the way to stop it. #1085: and one
// that waits for the line; stopped, its words and pictures are in the box again.
function PostOnItsWay({ accountUid, channelId, onStopped }: { accountUid: string; channelId: string; onStopped: () => void }) {
  const percent = useDesktop(state => { const value = state?.postCreation; return value?.pending?.channelId !== channelId ? null : value.progress ? uploadPercent(value.progress) : value.waiting ? -1 : null })
  return percent === null ? null : <div className="channel-pin-status" role="status">
    <Spinner size={18} /><span>{percent < 0 ? tr('보내는 중') : `${tr('업로드 중')} ${percent}%`}</span>
    <button className="button flat" onClick={() => { void cancelPost(accountUid, true).then(done => { if (done) onStopped() }) }}>{tr('전송 취소')}</button>
  </div>
}

export function ChannelSection({ accountUid, channelId, oneColumn, leftmost }: { accountUid: string; channelId: string; oneColumn: boolean; leftmost: boolean }) {
  const channel = useDesktop(state => state?.channels?.items.find(item => item.id === channelId) ?? null)
  const [requestId] = useState(() => crypto.randomUUID())
  const [attempt, setAttempt] = useState(0)
  const said = useDesktop(state => { const value = state?.channels?.posts; return value?.requestId === requestId && value.channelId === channelId ? value : null })
  const listStatus = useDesktop(state => state?.channels?.status ?? null)
  // #638: opened again, the channel is drawn as it was left until main's posts are here; they stay while main reads its list again.
  const [kept] = useState(() => keptChannel(accountUid, channelId))
  const last = useRef<ChannelPostsSnapshot | null>(kept ? { ...kept.posts, requestId } : null)
  if (said && (said.status !== 'loading' || narrowed(said, last.current))) last.current = said.status === 'ready' ? said : null
  const snapshot = drawnPosts(said, last.current, listStatus, channel)
  const [count, setCount] = useState(kept?.count ?? 30)
  const [mode, setModeOnly] = useState<ChannelViewMode>(kept?.mode ?? 'media')
  const setMode = (next: ChannelViewMode): void => { if (next !== mode) { setModeOnly(next); setCount(30) } }
  const [viewing, setViewing] = useState<string | null>(null)
  // #453: the page's own films; an opened post's stand in another screen over it, and the page's rest.
  const [films] = useState(() => new FilmScreen())
  // Likes, new words and deletes still on their way, drawn as done (channel-operations.ts).
  const operations = useChannelOperations(accountUid, channelId)
  useCommentNudges()
  const scroller = useRef<HTMLDivElement>(null)
  const place = useRef({ mode, count }); place.current = { mode, count }
  useLayoutEffect(() => {
    const element = scroller.current
    if (element && kept) element.scrollTop = kept.scrollTop
    return () => {
      const posts = last.current
      if (element && posts) keepChannel(accountUid, channelId, { posts, ...place.current, scrollTop: placeWithoutAbout(element), pictures: shownPictures(element.parentElement ?? element) })
      else dropKeptChannel(accountUid, channelId)
    }
  }, [accountUid, channelId])
  useEffect(() => retainChannels(accountUid), [accountUid])
  // Backlog #37 ①-가: «전달» on a subscribers-only post only while channel_forward_media is on (main asks again on send).
  const [forwardMedia, setForwardMedia] = useState(false)
  useEffect(() => {
    let live = true
    void window.morse.channelForwardMediaOn(accountUid).then(on => { if (live) setForwardMedia(on) }, () => { if (live) setForwardMedia(false) })
    return () => { live = false }
  }, [accountUid, channelId])
  // #993: whether a post here is shared with friends as contracts/993 says; asked with the channel, so that the box for a new one opens as it stays.
  const sharesPosts = useSharesPosts(accountUid, channelId)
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
  const openedAt = useUi(state => state.channelId === channelId ? state.channelPostId : null), openedMedia = useUi(state => state.channelId === channelId ? state.channelPostMedia : null)
  useEffect(() => {
    if (!openedAt) return
    const post = pressedPost(openedAt, posts, said)
    if (post === 'wait') return
    if (post) { setMode(post.hasMedia ? 'media' : 'text'); setViewing(post.id) }
    else controller.toast(tr('게시물을 찾을 수 없습니다.'))
    // #557: from a feed card of several pictures, at the one it was on, over the post.
    if (post && openedMedia !== null && post.media[openedMedia]?.available) showChannelMedia(accountUid, channelId, requestId, post, openedMedia, name)
    controller.clearChannelPost()
  }, [openedAt, posts, said])
  // One that does not come does not open by itself long after (a line that was down).
  useEffect(() => {
    if (!openedAt) return
    const late = setTimeout(() => controller.clearChannelPost(), 30_000)
    return () => clearTimeout(late)
  }, [openedAt])
  // A post that has gone (deleted, or filtered away) closes the viewer instead of showing nothing.
  const viewerPosts = useMemo(() => (pinnedPost ? [pinnedPost, ...filtered] : filtered), [pinnedPost, filtered])
  const viewingIndex = viewing ? viewerPosts.findIndex(post => post.id === viewing) : -1
  useEffect(() => { if (viewing && posts && viewingIndex < 0) setViewing(null) }, [viewing, posts, viewingIndex])
  useShownPosts(accountUid, requestId, scroller, Boolean(posts?.length), viewing)
  const screen = useRef<HTMLElement>(null)
  const swipe = useSwipeBack(screen, () => { if (viewingIndex >= 0) setViewing(null); else controller.closeChat() })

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
  async function editPost(post: ChannelPostText): Promise<void> {
    // Words the server has just confirmed are the post's words, whether or not its copy shows them yet: the edit starts
    // from them, and they are not a change to keep or drop.
    const shown = editView(operations, post.id), waiting = shown?.state === 'settled' ? null : shown
    const original = post.editableText === null ? null : shown?.state === 'settled' && shown.text !== null ? shown.text : post.editableText
    if (original === null) return
    const kept = await keptWords(accountUid, 'post-edit', channelId, post.id)
    showTextEditBox({ title: tr('게시물 수정'), label: tr('본문'), initial: waiting?.text ?? original, kept, maxLength: 5000, multiline: true, allowEmpty: false,
      save: async text => {
        if (text === original) { if (waiting) await window.morse.discardChannelOperation(accountUid, waiting.id); return { outcome: 'saved', message: '' } }
        await trackWrite(window.morse.enqueueChannelOperation(accountUid, { kind: 'post-text', id: crypto.randomUUID(), channelId, postId: post.id, original, text }))
        return { outcome: 'saved', message: '' }
      } })
  }
  function openPostMenu(state: ChannelPostsSnapshot, post: ChannelPostText, point: { x: number; y: number }): void {
    if (state.authoring?.role !== 'administrator') { postMenu(state, post, point); return }
    openWithWriter(accountUid, channelId, post, own => postMenu(state, own === post.own ? post : { ...post, own }, point))
  }
  function postMenu(state: ChannelPostsSnapshot, post: ChannelPostText, point: { x: number; y: number }): void {
    const base = postPinBase(state), owner = state.pins?.owned === true
    const sharing = channel?.status === 'ready' ? channel.publicSharing : null, share = postShare(sharesPosts, accountUid, channel, post)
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
      try { reportResult(window.morse.setPostVisibility(accountUid, preparePostVisibility(state, post.id, sharesPosts)), tr('공개 범위를 변경했습니다.')) }
      catch (reason) { controller.toast(errorText(reason, tr('공개 범위를 다시 확인해 주세요.')), 'error') }
    }
    // Telegram takes a deleted post off the screen at once; the device queue deletes it on the server.
    const remove = async (): Promise<void> => {
      if (!await confirmBox({ title: tr('게시물 삭제'), text: tr('게시물과 댓글이 모두에게서 삭제돼요. 되돌릴 수 없어요.'), confirm: tr('삭제'), danger: true })) return
      void enqueueChannelOperation(accountUid, { kind: 'post-delete', id: crypto.randomUUID(), channelId, postId: post.id })
    }
    popupMenu.open(point, [
      { label: tr('댓글 보기'), icon: <MessageCircle size={18} />, onSelect: () => openComments(channelId, post.id) },
      !copyProtected && post.text ? { label: tr('텍스트 복사'), icon: <Copy size={18} />, onSelect: () => { const copied = copyText(post.text); controller.toast(copied ? tr('텍스트를 복사했습니다.') : tr('텍스트를 복사하지 못했습니다.'), copied ? 'default' : 'error') } } : null,
      // Review 11-24 19:2x (B585 (다), step 1 — ① ②): tdesktop's channel post menu forwards; here the post goes into chats as
      // its share card, where its link is shared (as «링크 복사»), as iOS and Android send it. Backlog #37 ①-가: a
      // subscribers-only post too while channel_forward_media is on — as copies only, its link being for subscribers.
      // Review 11-30 18:0x ③: one that can go neither as media copies nor as its words is not offered (tdesktop allowsForward).
      // #993: any post of a channel this account is in, once posts may be shared.
      share ? { label: tr('전달'), icon: <Forward size={18} />, onSelect: share }
        : sharing && (post.visibility === 'public' || (post.visibility === 'subscribers' && forwardMedia && post.forwardsAsCopy === true)) ? { label: tr('전달'), icon: <Forward size={18} />, onSelect: () => showChannelPostForwardBox(accountUid, { requestId, channelId, channelVersion: sharing.version, post: { id: post.id, revision: post.revision } }) } : null,
      sharing && post.visibility === 'public' ? { label: tr('링크 복사'), icon: <Link size={18} />, onSelect: () => {
        void window.morse.copyListedChannelLink(accountUid, { requestId, channelId, channelVersion: sharing.version, post: { id: post.id, revision: post.revision } })
          .then(() => controller.toast(tr('게시물 링크를 복사했습니다.'))).catch(reason => controller.toast(errorText(reason, tr('링크를 복사하지 못했습니다.')), 'error'))
      } } : null,
      post.own || canPin || canUnpin || canClearExtraPin(state, post.id) ? 'separator' : null,
      // #927: the phones' order — edit, pin, delete, then what a reader does about the channel.
      post.own && post.editableText !== null ? { label: tr('수정'), icon: <Pencil size={18} />, onSelect: () => { void editPost(post) } } : null,
      canPin ? { label: base?.previous ? tr('이 게시물로 고정 교체') : tr('고정'), icon: <Pin size={18} />, onSelect: () => pin(post.id) } : null,
      canUnpin ? { label: tr('고정 해제'), icon: <PinOff size={18} />, onSelect: () => pin(null) } : null,
      canClearExtraPin(state, post.id) ? { label: tr('별도 고정 표시 해제'), icon: <PinOff size={18} />, onSelect: clearExtra } : null,
      post.own && audienceEditable(state, post.id, sharesPosts) ? { label: shownAudience(state, post, sharesPosts) === 'open' ? tr('구독자에게만 공개') : tr('모두에게 공개'), icon: shownAudience(state, post, sharesPosts) === 'open' ? <Lock size={18} /> : <Globe size={18} />, onSelect: visibility } : null,
      // A1 §3-5 (Telegram's rule): the owner or a canDeleteMessages admin deletes any post, an author their own, whatever
      // comments or media it has; the server takes away its media, its discussion copy and the post count.
      (post.own || state.authoring?.moderates === true) && state.pins?.channelVersion ? { label: tr('삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void remove() } } : null,
      // iOS ChannelDetailView post menu «신고» (ChannelReportView .post), and #451's «구독 취소».
      !post.own ? 'separator' : null,
      ...postSafetyItems(accountUid, { id: channelId, name }, post)
    ])
  }

  const postCard = (post: ChannelPostText): ReactNode => <PostView accountUid={accountUid} post={post} channelId={channelId} requestId={requestId} comments={commentCountFor(accountUid, channelId, post.id, post.commentCount)} name={name} likes={likeState(post)} edit={editView(operations, post.id)} pinned={post.id === pinnedId}
    onEditAgain={() => { void editPost(post) }} onEditDrop={id => { void window.morse.discardChannelOperation(accountUid, id).catch(() => {}) }}
    onLike={() => toggleLike(post)} onLikers={() => showPostLikers(accountUid, channelId, post.id)} onMedia={index => showChannelMedia(accountUid, channelId, requestId, post, index, name)} onFetch={index => fetchPicture(accountUid, channelId, post.id, index)}
    onComments={() => openComments(channelId, post.id)} onShare={postShare(sharesPosts, accountUid, channel, post)} onMenu={point => { if (snapshot) openPostMenu(snapshot, post, point) }} />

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
  const chooses = closedChannel(snapshot, sharesPosts)

  // The channels tab is not always beside this screen (a chat-list inquiry row and a shared link open it on
  // their own), so it asks for the channel's picture itself. Every mounted scope of one surface adds to the
  // same list, so this never replaces what the tab is showing.
  const storyList = useDesktop(state => state?.channelStories?.[channelId] ?? null)
  useEffect(() => {
    void window.morse.setChannelStoryScreen(accountUid, channelId).catch(() => {})
    return () => { void window.morse.setChannelStoryScreen(accountUid, null).catch(() => {}) }
  }, [accountUid, channelId])
  // P2 gaps-68 C1 (history_widget.cpp:2635-2655 setInnerFocus): the posts take the focus, so PageUp/PageDown/Space scroll them.
  useEffect(() => { scroller.current?.focus({ preventScroll: true }) }, [channelId])
  return <AvatarScope accountUid={accountUid} enabled surface="channels"><section ref={screen} className="channel-section" aria-label={name} data-copy-protected={copyProtected || undefined}>
    <SwipeBack frames={swipe} />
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
    <div className="channel-page" ref={scroller} tabIndex={-1} data-region-focus onScroll={onScroll}>
      <ChannelProfile accountUid={accountUid} channelId={channelId} channel={channel} posts={channel?.status === 'ready' ? channel.postCount : null}
        discussion={Boolean(discussionChat)} onDiscussion={() => { void openDiscussion() }} />
      <PostOnItsWay accountUid={accountUid} channelId={channelId} onStopped={() => { if (canPost) showComposeBox(accountUid, channelId, name, channel?.type, chooses) }} />
      {approvedLine === channelId && <div className="channel-service-line" role="status"><span className="service-pill">{tr('구독 요청이 승인되었어요.')}</span></div>}
      {unresolvedPin && <div className="channel-pin-status" role="status">
        <PinOff size={18} /><span>{tr('고정된 게시물의 고정 표시가 꺼져 있습니다.')}</span>
        <button className="button flat" onClick={() => resolvePin('restore')}>{tr('다시 고정')}</button>
        <button className="button flat" onClick={() => resolvePin('clear')}>{tr('고정 비우기')}</button>
      </div>}
      {closed && <div className="channel-feed-state" role="status"><ShieldOff size={34} /><span>{roomRestrictedNotice()}</span></div>}
      {!closed && pinnedPost && !unresolvedPin && <section className="channel-pinned-post" aria-label={tr('고정된 게시물')}>
        <span className="channel-pinned-label"><Pin size={13} />{tr('고정된 게시물')}</span>
        <div key={pinnedPost.id} className="channel-post-row" data-channel-id={channelId} data-post-id={pinnedPost.id}><FilmScreens.Provider value={viewingIndex < 0 ? films : null}>{postCard(pinnedPost)}</FilmScreens.Provider></div>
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
            {canPost && <button className="button secondary" onClick={() => showComposeBox(accountUid, channelId, name, channel?.type, chooses)}>{posts?.length ? tr('새 게시물') : tr('첫 게시물 쓰기')}</button>}
          </div>
            : mode === 'media' ? <div className="channel-grid">
              {shown.map(post => <PostTile key={post.id} accountUid={accountUid} post={post} channelId={channelId} pinned={post.id === pinnedId} onOpen={() => { const stop = gridVideoStop(post); if (stop) showChannelMedia(accountUid, channelId, requestId, post, stop.index, name); else setViewing(post.id) }}
                onMenu={point => { if (snapshot) openPostMenu(snapshot, post, point) }} />)}
            </div>
              : <div className="channel-cards">
                {shown.map((post, index) => <Fragment key={post.id}>{postDayBand(shown[index - 1], post) && <div className="channel-date-band"><span>{serviceDate(positionTime(post.position)!)}</span></div>}
                  <div className="channel-post-row" data-channel-id={channelId} data-post-id={post.id}>{postCard(post)}</div></Fragment>)}
              </div>}
      </>}
      {!closed && shown.length > 0 && count < filtered.length && <div className="channel-feed-more"><button className="button flat" onClick={loadOlder}>{tr('이전 게시물 더 보기')}</button></div>}
    </div>
    {canPost && viewingIndex < 0 && <button type="button" className="channel-compose-fab" aria-label={tr('새 게시물')} title={tr('새 게시물')} onClick={() => showComposeBox(accountUid, channelId, name, channel?.type, chooses)}><Plus size={26} /></button>}
    {viewingIndex >= 0 && <PostViewer posts={viewerPosts} index={viewingIndex} name={name} render={postCard}
      onIndex={next => setViewing(viewerPosts[next]?.id ?? null)} onClose={() => setViewing(null)} />}
  </section></AvatarScope>
}
