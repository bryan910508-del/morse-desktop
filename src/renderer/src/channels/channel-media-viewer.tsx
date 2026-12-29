import { useEffect, useMemo, useRef, useState } from 'react'
import { InViewerWindow, useViewerWindow } from '../media/viewer-surface'
import { ViewerFullScreenButton } from '../media/viewer-full-screen-button'
import { leaveFullScreenOnEscape, useFocusAfterFullScreen, toggleVideoFullScreen, setVideoFilled, useVideoFilled, toggleViewerPlayback, videoFullScreenKey, viewerPlayKey, useViewerKeyboard, viewerCopyKey, HeldCopy, useSpaceHold, useVideoKeys } from '../media/viewer-keys'
import { channelVideoPlace, restoreVideoPosition, saveVideoPosition } from '../media/viewer-position'
import { applyStoredLevel, keepVideoLevel } from '../media/viewer-volume'
import { ZoomImage, type ZoomImageHandle } from '../media/zoom-image'
import { ViewerVideo } from '../media/viewer-video'
import { ChevronLeft, ChevronRight, Copy, Heart, MessageCircle, MoreHorizontal, X } from 'lucide-react'
import type { ChannelPostMediaItem } from '../../../shared/channel-post-media'
import type { ChannelHomeSnapshot } from '../../../shared/channel-home'
import { comparePosition, positionMilliseconds, type MessagePosition } from '../../../shared/model'
import { useProtectedLayer } from '../app/content-protection'
import { useDesktop } from '../app/store'
import { channelContentProtected } from '../../../shared/copy-protection'
import { controller } from '../app/ui'
import { copyImage } from '../app/copy-image'
import { useShortcut } from '../app/shortcuts'
import { useLineBack } from '../app/line-back'
import { videoLineLost } from '../media/video-error'
import { inlineJpegSrc } from '../../../shared/media-metadata'
import { bytes, errorText, fullTime } from '../app/format'
import { Spinner } from '../ui/controls'
import { locale, tr } from '../../../shared/i18n'
import { ChannelAvatar, relativeTime } from './channel-home'
import { commentCountFor, enqueueChannelOperation, likeView, useChannelOperations, useCommentNudges } from './channel-operations'
import { openComments } from './channel-ui'
import { openChannelOrPreview } from './channel-discovery-box'
import { filmLeft, filmStood } from './feed-film'
// 1-21 review ④: a video with sound pauses the voice player, as tdesktop's viewer does.
import { pausePlayback } from '../history/playback-bar'
import { usePowerSaving } from '../app/power-saving'
import { copyText } from '../app/clipboard'
import { popupMenu, pointFor, type MenuEntry } from '../ui/popup-menu'
import { postSafetyItems } from './post-menu'
import { openWithWriter } from './post-writer'
import { PostShareButton, postShare, useSharesPosts } from './post-share'
import { foldingPress, PostWords } from './post-words'
import { channelSound, channelVideoStops, stopAfterRemoval, videoStep, WheelSteps, type VideoStop } from './channel-video-steps'
import { useControlsRest } from '../media/viewer-idle'

// A channel feed the user reads as a member, or the read-only public preview.
export type ChannelSurface = 'channel' | 'public-preview'
export interface MediaPost { id: string; revision: string; own?: boolean; byChannel?: boolean; text: string; position: MessagePosition; media: ChannelPostMediaItem[]
  // #621: of the feed, each post is its own channel's.
  from?: { id: string; name: string; listed: boolean } }

// #621 (the user 12-23 «바로 풀 화면으로 가는게 좋지 않아?»; iOS ChannelFeedView.presentFeedPostFullscreen: the feed's own posts, each with its channel):
// what the viewer opened from the feed goes through. The one it shows stands while main still holds it, though newer posts pushed it out of the feed.
export function feedMediaPosts(home: Pick<ChannelHomeSnapshot, 'posts' | 'channels'>, shown: MediaPost | null = null): MediaPost[] {
  const names = new Map(home.channels.map(channel => [channel.id, channel]))
  const posts: MediaPost[] = home.posts.flatMap(post => {
    const channel = names.get(post.channelId)
    return channel ? [{ id: post.id, revision: post.revision, own: post.own, byChannel: post.byChannel, text: post.text, position: post.position, from: { id: channel.id, name: channel.name, listed: channel.listed },
      media: post.media.map((item, place) => { const picture = (post.pages ? post.pages[place] : place ? null : post.image) ?? null; return { ...item, blur: picture?.blur ?? '', picture } }) }] : []
  })
  if (!shown || posts.some(post => post.id === shown.id)) return posts
  const at = posts.findIndex(post => comparePosition(post.position, shown.position) < 0)
  return at < 0 ? [...posts, shown] : [...posts.slice(0, at), shown, ...posts.slice(at)]
}

// Media::View::OverlayWidget for channel posts; main keeps one media selection.
function ChannelMediaViewer({ accountUid, channelId: openedChannel, requestId, post: initialPost, initialIndex, from, title: openedTitle, surface, close }: {
  // from: where the film stood in its card (#453).
  accountUid: string; channelId: string; requestId: string; post: MediaPost; initialIndex: number; from: number | null; title: string; surface: ChannelSurface | 'feed'; close(): void
}) {
  // Review 11-30 21:0x F (#140, contracts/channel-video-feed.md §3-9): the post shown may change — ↑/↓ and a wheel notch
  // move through the channel's videos (channel-video-steps.ts), over the posts the feed or the preview shows now.
  const [post, setPost] = useState(initialPost)
  const channelId = post.from?.id ?? openedChannel, title = post.from?.name ?? openedTitle
  const home = useDesktop(state => surface === 'feed' ? state?.channelHome ?? null : null)
  const holding = useDesktop(state => surface === 'feed' && state?.channelHomeMedia?.postId === post.id)
  const fed = useMemo(() => home?.status === 'ready' ? feedMediaPosts(home, holding ? post : null) : null, [home, holding, post])
  const read = useDesktop(state => {
    if (surface === 'feed') return null
    if (surface === 'public-preview') { const value = state?.channelPublicPreview; return value?.requestId === requestId && value.channelId === channelId && value.postStatus === 'ready' ? value.posts : null }
    const value = state?.channels?.posts
    return value?.requestId === requestId && value.channelId === channelId && value.status === 'ready' ? value.posts : null
  })
  const listed: MediaPost[] | null = surface === 'feed' ? fed : read
  const stops = useMemo(() => listed ? channelVideoStops(listed) : [], [listed])
  const shownStops = useRef<VideoStop[]>(stops)
  const wheel = useRef(new WheelSteps())
  // §3-4 · #454 (the user 12-20): sound turned off stays off for the videos after it while the app runs; how loud is kept after it too (viewer-volume.ts).
  const items = post.media.filter(item => item.available)
  // Backlog #80: a channel that is not public has its post's words not copied here either; the public preview is public.
  const copyProtected = useDesktop(state => surface !== 'public-preview' && post.from?.listed !== false && channelContentProtected(state?.channels?.items.find(item => item.id === channelId)?.type))
  // #516 · #621: the viewer may stand in its own window after its channel or the feed is left.
  useProtectedLayer(copyProtected)
  const [index, setIndex] = useState(initialIndex)
  const [selectionId, setSelectionId] = useState(() => crypto.randomUUID())
  const [error, setError] = useState(''), [failed, setFailed] = useState(false)
  const player = useRef<HTMLVideoElement | null>(null)
  const zoom = useRef<ZoomImageHandle>(null)
  const stood = useRef<{ key: string; at: number } | null>(from === null ? null : { key: `${initialPost.id}:${initialIndex}`, at: from })
  const viewerWindow = useViewerWindow()
  // #516: the video filling the viewer (Ctrl/⌘+F, a double-click) lets go when the viewer closes.
  const filled = useVideoFilled()
  useEffect(() => () => setVideoFilled(false), [])
  useEffect(() => setVideoFilled(false), [post.id, index])
  const root = useRef<HTMLDivElement>(null)
  useFocusAfterFullScreen(root)
  useViewerKeyboard(root)
  // P2 gaps-6 #8: tdesktop's video keys (K · J/L; in full screen 0–9 · ←/→).
  const videoKeys = useVideoKeys(player, filled || (!viewerWindow.toggleFullScreen && viewerWindow.fullScreen))
  // Review 12-05 13:28 ①: Space held plays 2× · a video a minute or longer opens where it was left (as media-viewer.tsx).
  const spaceHold = useSpaceHold(player)
  const played = useRef<HTMLVideoElement | null>(null)
  const position = items.findIndex(item => item.index === index), item = items[position]
  // #535: a reel (≤ 0.57, iOS 1.0.34) is set down on the block below, black only above it; any other shape is centred.
  const tall = Boolean(item?.width && item.height && item.width / item.height <= 0.57)
  // A reel's drawn width (its height is the stage's): the block below is as wide, so the channel and the words lie on it.
  const stage = useRef<HTMLDivElement>(null)
  const [stageSize, setStageSize] = useState<[number, number] | null>(null)
  useEffect(() => {
    const element = stage.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => { if (entry) setStageSize([entry.contentRect.width, entry.contentRect.height]) })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // A reel's words lie over its foot: as high as they are, its video's own controls stand higher (info.css --post-over).
  const over = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = over.current
    if (!element) return
    const observer = new ResizeObserver(() => root.current?.style.setProperty('--post-over', `${element.offsetHeight}px`))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // #992: another post's words are one line again; the next picture of the same post leaves them as they are.
  const [wordsOpen, setWordsOpen] = useState(false), wordsPress = useRef(false)
  useEffect(() => { if (filled) setWordsOpen(false) }, [filled])
  const reelWidth = tall && stageSize && item?.width && item.height ? Math.min(stageSize[0], stageSize[1] * item.width / item.height) : null
  // #535: the post as the channel's screen holds it now — its heart and its comments follow the screen's, not the copy the
  // viewer was opened with.
  const live = useDesktop(state => surface === 'channel' && state?.channels?.posts?.channelId === channelId ? state.channels.posts.posts.find(each => each.id === post.id) ?? null : null)
  const card = home?.posts.find(each => each.id === post.id && each.channelId === channelId) ?? null
  const share = postShare(useSharesPosts(accountUid, channelId), accountUid, useDesktop(state => surface === 'public-preview' ? null : state?.channels?.items.find(each => each.id === channelId) ?? null), post)
  const channelAvatar = useDesktop(state => (state?.channels?.items.find(each => each.id === channelId) ?? (surface === 'feed' ? state?.channelHome?.channels.find(each => each.id === channelId) : null))?.avatar ?? null)
  const operations = useChannelOperations(accountUid, surface === 'public-preview' ? null : channelId)
  useCommentNudges()
  const likes = live ? likeView({ selected: live.likes.selected, count: live.likes.count }, operations, post.id) : card ? likeView({ selected: card.liked, count: card.likeCount }, operations, post.id) : { selected: null, count: null }
  const comments = commentCountFor(accountUid, channelId, post.id, live?.commentCount ?? card?.commentCount ?? null)
  function like(): void {
    if ((!card && live?.likes.status !== 'ready') || likes.selected === null) { controller.toast(live?.likes.message || tr('좋아요 상태를 확인하고 있습니다.')); return }
    void enqueueChannelOperation(accountUid, { kind: 'post-like', id: crypto.randomUUID(), channelId, postId: post.id, liked: !likes.selected })
  }
  const presentation: 'image' | 'video' = item?.kind === 'video' && item.videoAvailable ? 'video' : 'image'
  const media = useDesktop(state => { const value = surface === 'feed' ? state?.channelHomeMedia?.media : surface === 'public-preview' ? state?.channelPublicPreview?.media : state?.channels?.posts?.media; return value?.selectionId === selectionId ? value : null })
  useEffect(() => {
    setError(''); setFailed(false)
    const request = { requestId, channelId, postId: post.id, revision: post.revision, index, presentation, selectionId }
    void (surface === 'feed' ? window.morse.openChannelHomeMedia(accountUid, request) : surface === 'public-preview' ? window.morse.openPublicPreviewMedia(accountUid, request) : window.morse.openChannelPostMedia(accountUid, request))
      .catch(reason => setError(errorText(reason, tr('미디어를 열지 못했습니다.'))))
    return () => {
      filmLeft(channelId, post.id, index, played.current)
      saveVideoPosition(played.current, accountUid, channelVideoPlace(channelId, post.id, post.revision, index)); played.current = null
      player.current?.pause()
      void (surface === 'feed' ? window.morse.closeChannelHomeMedia(accountUid, selectionId) : surface === 'public-preview' ? window.morse.closePublicPreviewMedia(accountUid, selectionId) : window.morse.closeChannelPostMedia(accountUid, selectionId)).catch(() => {})
    }
  }, [selectionId])
  // #619 S13: what was shown and is gone though nothing refused it (the posts were read anew under it) is opened again, once a picture.
  // Only when that reading is over: before it main knows no post to open it from, and said the post had changed.
  const reading = useDesktop(state => (surface === 'feed' ? state?.channelHome?.status : surface === 'public-preview' ? state?.channelPublicPreview?.postStatus : state?.channels?.posts?.status) === 'loading')
  const had = useRef(''), again = useRef(-1)
  useEffect(() => {
    if (media?.status === 'ready') { had.current = selectionId; return }
    if (media || reading || had.current !== selectionId || again.current === index) return
    again.current = index; setSelectionId(crypto.randomUUID())
  }, [media, reading, selectionId, index])
  // P2 gaps-34 ★1: a video goes on when another app or window is clicked — tdesktop pauses only for a call
  // (media_view_overlay_widget.cpp:960-972); closing the viewer still stops it.
  const moveTo = (to: VideoStop): boolean => {
    const next = listed?.find(candidate => candidate.id === to.postId)
    if (!next) return false
    setPost(next); setIndex(to.index); setSelectionId(crypto.randomUUID()); setWordsOpen(false)
    return true
  }
  // From a video only: the stop one step away; a picture keeps ←/→ within its post.
  const stepVideo = (step: 1 | -1): void => {
    if (presentation !== 'video' || !listed) return
    const to = videoStep(listed, { postId: post.id, index }, step)
    if (to) moveTo(to)
  }
  // §3-8 (2-18 viewer-strip afterRemoval): the post on screen deleted — the next video still there, else the one before,
  // else the viewer closes.
  useEffect(() => {
    if (!listed) return
    if (listed.some(candidate => candidate.id === post.id)) { shownStops.current = stops; return }
    const to = stopAfterRemoval(shownStops.current, listed, { postId: post.id, index })
    if (!to || !moveTo(to)) close()
  }, [listed])
  // F2 (§3-5 · §3-9): once this video is ready, the next one's first part is kept ahead — not the one before, and none
  // while power saving is on (the next is then streamed when it is reached).
  const saving = usePowerSaving().active
  useEffect(() => {
    if (media?.status !== 'ready' || media.presentation !== 'video' || saving || !listed) return
    const to = videoStep(listed, { postId: post.id, index }, 1), next = to ? listed.find(candidate => candidate.id === to.postId) : null
    if (!to || !next) return
    const request = { requestId, channelId: next.from?.id ?? channelId, postId: next.id, revision: next.revision, index: to.index, selectionId: crypto.randomUUID(), presentation: 'video' as const }
    void (surface === 'feed' ? window.morse.prefetchChannelHomeMedia(accountUid, request) : surface === 'public-preview' ? window.morse.prefetchPublicPreviewMedia(accountUid, request) : window.morse.prefetchChannelPostMedia(accountUid, request)).catch(() => {})
  }, [media?.status, selectionId, saving])
  const go = (step: number): void => {
    const next = items[position + step]
    if (next) { setIndex(next.index); setSelectionId(crypto.randomUUID()) }
  }
  useShortcut(120, command => {
    // Esc reaches the window's shortcuts, not the viewer's own keys, once Chromium has ended a video's full screen with
    // it: above the layers (100), the viewer takes it then rather than close.
    if (command === 'back' && leaveFullScreenOnEscape('Escape')) return true
    if (command === 'previous-dialog') { go(-1); return true }
    if (command === 'next-dialog') { go(1); return true }
    return false
  })
  // #451 §2: the post's «•••» here too, for a picture with no words as well.
  const menuRows = (own: boolean): MenuEntry[] => [
    post.text && !copyProtected ? { label: tr('텍스트 복사'), icon: <Copy size={18} />, onSelect: () => { const copied = copyText(post.text); controller.toast(copied ? tr('텍스트를 복사했습니다.') : tr('텍스트를 복사하지 못했습니다.'), copied ? 'default' : 'error') } } : null,
    ...postSafetyItems(accountUid, { id: channelId, name: title }, { id: post.id, own })
  ].filter(row => row !== null)
  const url = media?.status === 'ready' && media.url && !failed ? media.url : null
  // #466: tdesktop has one viewer for a chat's and a channel's photo: ⌘/Ctrl+C copies it, or the frame the video is on.
  const held = useRef(new HeldCopy())
  useEffect(() => {
    held.current.shown(selectionId)
    const mark = url ? held.current.taken(selectionId) : null
    if (url && mark && media?.presentation === 'image' && !copyProtected) void copyImage(url, mark)
  }, [url, selectionId])
  function copy(): void {
    if (copyProtected) return
    if (!held.current.press(selectionId, Boolean(url)) || !url) return
    if (media?.presentation === 'video') { if (player.current) void copyImage(player.current) }
    else void copyImage(url)
  }
  const problem = error || (media?.status === 'error' ? media.message : '') || (failed ? tr('미디어를 표시하지 못했습니다. 다시 열어 주세요.') : '')
  // P2 gaps-11 #10 · #956: the bar, the arrows and a video's own controls rest as one (viewer-idle.ts).
  const resting = useControlsRest(root, problem ? 'other' : presentation === 'video' ? 'film' : 'picture', player)
  // #619 S10 · S22: asked for again when the line is back, and a video goes on from where it stood.
  const lineReady = useLineBack(Boolean(problem), () => setSelectionId(crypto.randomUUID()))
  const percent = media?.total ? Math.round(100 * media.loaded / Math.max(1, media.total)) : null
  // #619 S18: as the chat's viewer — the post's own picture at its place until the whole one is here, else its small blurred one.
  const [noEarly, setNoEarly] = useState('')
  const still = url && media?.presentation === 'image' ? url : null
  const picture = ((live ?? listed?.find(each => each.id === post.id))?.media.find(each => each.index === index)?.picture ?? item?.picture)?.url ?? null
  const drawn = presentation === 'image' ? picture : null, small = item?.blur ? inlineJpegSrc(item.blur) : null
  const early = [{ src: drawn, blurred: false }, { src: presentation === 'image' ? small : null, blurred: true }].flatMap(each => each.src && each.src !== noEarly
    ? [{ src: each.src, blurred: each.blurred, size: item?.width && item.height ? { width: item.width, height: item.height } : null }] : [])[0] ?? null
  const coming = <div className="media-viewer-loading" role="status"><Spinner size={34} /><span>{percent !== null ? `${percent}%` : media?.loaded ? bytes(media.loaded) : tr('불러오는 중')}</span></div>
  return <div ref={root} className={`media-viewer${viewerWindow.fullScreen ? ' full' : ''}${filled ? ' video-fill' : ''}${resting ? ' resting' : ''}`} data-own-window={viewerWindow.toggleFullScreen ? '' : undefined} data-copy-protected={copyProtected || undefined} data-tall={tall || undefined} data-words={wordsOpen || undefined} role="dialog" aria-modal="true" aria-label={tr('게시물 미디어')} tabIndex={-1} data-autofocus
    onKeyUp={event => { if (spaceHold.release(event)) { event.preventDefault(); event.stopPropagation() } }}
    onKeyDown={event => {
      if (leaveFullScreenOnEscape(event.key)) { event.preventDefault(); event.stopPropagation(); return }
      if (zoom.current?.key(event)) return
      if (media?.presentation === 'video' && videoFullScreenKey(event)) { event.preventDefault(); event.stopPropagation(); toggleVideoFullScreen(player.current, undefined, viewerWindow); return }
      if (viewerPlayKey(event)) { event.preventDefault(); event.stopPropagation(); if (!spaceHold.press(event)) toggleViewerPlayback(player.current); return }
      if (media?.presentation === 'video' && videoKeys(event)) return
      if (viewerCopyKey(event, root.current)) { event.preventDefault(); event.stopPropagation(); copy(); return }
      if (event.key === 'ArrowLeft') go(-1); else if (event.key === 'ArrowRight') go(1)
      else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && presentation === 'video') { event.preventDefault(); event.stopPropagation(); stepVideo(event.key === 'ArrowDown' ? 1 : -1) }
    }}
    onWheel={event => {
      if (presentation !== 'video') return
      const step = wheel.current.push(event.deltaY, event.deltaMode, event.timeStamp)
      if (step) stepVideo(step)
    }}
    onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
    <header className="media-viewer-top">
      <div className="media-viewer-meta">{items.length > 1 ? <span>{position + 1} / {items.length}</span> : null}</div>
      {menuRows(post.own === true).length > 0 && <button className="media-viewer-button" aria-label={tr('더 보기', [], 'menu')} title={tr('더 보기', [], 'menu')} aria-haspopup="menu" onClick={event => { const point = pointFor(event, event.currentTarget); openWithWriter(accountUid, channelId, post, own => popupMenu.open(point, menuRows(own))) }}><MoreHorizontal size={22} /></button>}
      {viewerWindow.toggleFullScreen && <ViewerFullScreenButton fullScreen={viewerWindow.fullScreen} onToggle={viewerWindow.toggleFullScreen} />}
      <button className="media-viewer-button" aria-label={tr('닫기')} onClick={close}><X size={22} /></button>
    </header>
    <div ref={stage} className="media-viewer-stage" {...foldingPress(wordsPress, wordsOpen, () => setWordsOpen(false))} onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
      {!url && !problem && !early && presentation !== 'video' && coming}
      {problem && <div className="media-viewer-loading" role="alert"><p>{problem}</p><button className="button secondary" onClick={() => setSelectionId(crypto.randomUUID())}>{tr('다시 시도')}</button></div>}
      {(still || (early && !url && !problem)) && <ZoomImage ref={zoom} key={selectionId} reel={tall} src={still} early={early} onEarlyError={() => setNoEarly(early?.src ?? '')} alt={tr('게시물 사진 {0}', [index + 1])} onError={() => setFailed(true)} onBackground={close}>{!still && coming}</ZoomImage>}
      {/* #636: the film stands from the first moment, at the size the post says (viewer-video.tsx). */}
      {presentation === 'video' && !problem && <ViewerVideo key={selectionId} player={player} mounted={element => { played.current = element; applyStoredLevel(element); element.muted = channelSound.muted }} src={url} size={item?.width && item.height ? { width: item.width, height: item.height } : null}
        pictures={[picture, small]} coming={coming} loop playsInline
        onVolumeChange={event => { channelSound.muted = event.currentTarget.muted; keepVideoLevel(event.currentTarget); if (!event.currentTarget.muted && !event.currentTarget.paused) pausePlayback() }} controlsList={viewerWindow.toggleFullScreen ? 'nodownload noremoteplayback nofullscreen' : 'nodownload noremoteplayback'} disablePictureInPicture
        onDoubleClick={event => { event.preventDefault(); toggleVideoFullScreen(player.current, undefined, viewerWindow) }} onPlay={event => { if (!event.currentTarget.muted) pausePlayback() }}
        onLoadedMetadata={event => { const kept = stood.current; stood.current = null; if (kept?.key === `${post.id}:${index}` && kept.at < event.currentTarget.duration) event.currentTarget.currentTime = kept.at
          else restoreVideoPosition(event.currentTarget, accountUid, channelVideoPlace(channelId, post.id, post.revision, index)) }}
        onError={event => { if (videoLineLost(event.currentTarget.error?.code, lineReady)) stood.current = { key: `${post.id}:${index}`, at: event.currentTarget.currentTime }; setFailed(true) }} />}
      {spaceHold.boosted && <div className="media-viewer-boost" aria-hidden="true">2×</div>}
    </div>
    {position > 0 && <button className="media-viewer-nav previous" aria-label={tr('이전')} onClick={() => go(-1)}><ChevronLeft size={32} /></button>}
    {position >= 0 && position < items.length - 1 && <button className="media-viewer-nav next" aria-label={tr('다음')} onClick={() => go(1)}><ChevronRight size={32} /></button>}
    {/* #535 (iOS 1.0.34, reports/ios/2026-12-22-535-fixed-trio.png): the channel, the words, then ♥ and comments, in
        a block of fixed place at the bottom; the public preview has no heart or comments of its own here. */}
    {/* A reel (review 12-22 20:0x, iOS 2a804d786) ends on the ♥ row: the channel and the words stand over its lower part. */}
    <footer className="media-viewer-post" style={reelWidth ? { width: reelWidth } : undefined}>
      <div className="media-viewer-post-room"><div className="media-viewer-post-over" ref={over}>
        <div className="media-viewer-post-author">
          <ChannelAvatar channel={{ id: channelId, name: title, avatar: channelAvatar }} size={36} />
          <span><strong className="ellipsis">{title}</strong><small title={fullTime(positionMilliseconds(post.position))}>{relativeTime(positionMilliseconds(post.position))}</small></span>
        </div>
        {/* P2 gaps-6 #11 (tdesktop refreshCaption, media_view_overlay_widget.cpp:4252-4275): the caption's links as the post's. */}
        {post.text && <PostWords accountUid={accountUid} text={post.text} open={wordsOpen} setOpen={setWordsOpen} />}
      </div></div>
      {surface !== 'public-preview' && <div className="media-viewer-post-actions">
        <button type="button" className={`media-viewer-post-action${likes.selected ? ' liked' : ''}`} onClick={like} aria-label={likes.selected ? tr('좋아요 취소') : tr('좋아요')} aria-pressed={likes.selected === true}>
          <Heart size={22} fill={likes.selected ? 'currentColor' : 'none'} />{likes.count ? likes.count.toLocaleString(locale()) : ''}
        </button>
        <button type="button" className="media-viewer-post-action" aria-label={tr('댓글')} onClick={() => { close(); if (post.from) openChannelOrPreview(accountUid, channelId, post.from.listed, post.id); if (post.from?.listed !== false) openComments(channelId, post.id) }}>
          <MessageCircle size={22} />{comments ? comments.toLocaleString(locale()) : ''}
        </button>
        {/* The box stands over the chat window, so the viewer goes first, as a chat's does (media-viewer.tsx forward). */}
        <PostShareButton onShare={share && (() => { close(); share() })} className="media-viewer-post-action" size={22} />
      </div>}
    </footer>
  </div>
}

export function showChannelMedia(accountUid: string, channelId: string, requestId: string, post: MediaPost, index: number, title: string, surface: ChannelSurface | 'feed' = 'channel'): void {
  const from = filmStood(channelId, post.id, index)
  controller.showLayer(close => <InViewerWindow close={close}><ChannelMediaViewer accountUid={accountUid} channelId={channelId} requestId={requestId} post={post} initialIndex={index} from={from} title={title} surface={surface} close={close} /></InViewerWindow>)
}
// #621: from the feed's own card, at the picture it shows; closed, the feed is where it was.
export function showFeedMedia(accountUid: string, post: MediaPost & { from: { id: string; name: string; listed: boolean } }, index: number): void {
  showChannelMedia(accountUid, post.from.id, crypto.randomUUID(), post, index, post.from.name, 'feed')
}
