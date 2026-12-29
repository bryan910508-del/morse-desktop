import { inlineJpegSrc } from '../../../shared/media-metadata'
// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { usePostReads } from './post-reads'
import { PostShareButton, postShare, useSharesPosts } from './post-share'
import { useFeedMore } from './feed-more'
import { ArrowLeft, ChevronRight, CircleDashed, Compass, Copy, Download, Film, Heart, Image as ImageIcon, Megaphone, MessageCircle, MoreHorizontal, PenSquare, Play, Plus, Search } from 'lucide-react'
import { channelCategories, type ChannelCategoryId, type ChannelHomeChannel, type ChannelHomePost, type ChannelHomeSnapshot } from '../../../shared/channel-home'
import { channelDiscoveryRequest, type ChannelDiscoveryRow } from '../../../shared/channel-discovery'
import { positionMilliseconds } from '../../../shared/model'
import { desktop, useDesktop } from '../app/store'
import { copyText } from '../app/clipboard'
import { channelContentProtected } from '../../../shared/copy-protection'
import { postSafetyItems } from './post-menu'
import { openWithWriter } from './post-writer'
import { controller, useUi } from '../app/ui'
import { onScaleChange } from '../app/screen-scale'
import { useLineBack } from '../app/line-back'
import { retainChannels } from '../app/channel-visibility'
import { AvatarScope, Avatar, PeerAvatar } from '../ui/avatar'
import { Spinner } from '../ui/controls'
import { confirmBox } from '../ui/layers'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { showChannelCreateBox } from '../boxes/channel-create-box'
import { openChannelOrPreview as openChannel } from './channel-discovery-box'
import { openComments } from './channel-ui'
import { FeedFilm, FilmScreens, type FilmOf } from './feed-film'
import { FeedPages } from './feed-pages'
import { FilmScreen } from './film-chooser'
import { decodingOf, keepFeed, keptFeed, shownPictures } from './kept-channels'
import { feedMediaPosts, showFeedMedia } from './channel-media-viewer'
import { ChannelStoryRing, showChannelStoryComposer, useChannelStoryVisibility } from './channel-stories'
import { locale, tr } from '../../../shared/i18n'
import { subscriberCountText } from '../../../shared/channel-subscriber-count'
import { channelFeedAspect, type ChannelFeedView } from '../../../shared/photo-sizes'
import { commentCountFor, editView, enqueueChannelOperation, likeView, removedPosts, useChannelOperations, useCommentNudges } from './channel-operations'

const noChannels: ChannelHomeChannel[] = []

// ChannelFeedView.formatSubscribers, shared now with the channel subtitle and the discovery box.
function subscribers(count: number | null): string {
  return count === null ? '' : subscriberCountText(count)
}
// ChannelFeedTimelinePostCard.relativeTime.
export function relativeTime(time: number, now = Date.now()): string {
  const seconds = (now - time) / 1000
  if (seconds < 60) return tr('방금')
  if (seconds < 3600) return tr('{0}분 전', [Math.floor(seconds / 60)])
  if (seconds < 86400) return tr('{0}시간 전', [Math.floor(seconds / 3600)])
  if (seconds < 604800) return tr('{0}일 전', [Math.floor(seconds / 86400)])
  return new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric' }).format(time)
}
// MorseChannelFeedPreviewAspect: a picture between 3:4 and 1.91:1 (shared with main's choice of a server copy, B364).
const aspect = channelFeedAspect

export function ChannelAvatar({ channel, size }: { channel: Pick<ChannelHomeChannel, 'id' | 'name' | 'avatar'>; size: number }) {
  return <PeerAvatar id={channel.id} name={channel.name || tr('채널')} image={channel.avatar} size={size} kind="channel" surface="channels" />
}

function PostCard({ accountUid, post, channel, shares }: { accountUid: string; post: ChannelHomePost; channel: ChannelHomeChannel; shares: boolean }) {
  const time = positionMilliseconds(post.position)
  const open = (): void => { void window.morse.openedChannelHomePost(accountUid, post.channelId, post.id).catch(() => {}); openChannel(accountUid, post.channelId, channel.listed, post.id) }
  // #621: a picture or video opens over the feed, at the one shown; its name opens the channel, its words the post. One this app cannot show opens the post.
  const view = (page: number): void => {
    const shown = feedMediaPosts({ posts: [post], channels: [channel] })[0], item = shown?.media[page]
    if (shown?.from && item?.available) showFeedMedia(accountUid, { ...shown, text, from: shown.from }, item.index); else open()
  }
  const pages = post.pages && post.pages.length > 1 ? post.pages : null
  // #453: its film plays in the card.
  const filmOf = (page: number): FilmOf | null => { const item = post.media[page]; return item?.kind === 'video' && item.videoAvailable ? { surface: 'home', channelId: post.channelId, postId: post.id, revision: post.revision, index: item.index } : null }
  const film = pages ? null : filmOf(0)
  // P2 gaps-82 E1 (iOS ChannelFeedView.swift:523-528,549-554 initialFocus .comments): the comment button opens the post's comments too.
  const openThread = (): void => { open(); if (channel.listed) openComments(post.channelId, post.id) }
  const image = post.image
  // #616: held back by automatic download — the press gets it where it is, as a chat's photo; a video plays from its own screen.
  const held = image?.status === 'held' && !image.video
  const press = (): void => { if (held) void window.morse.fetchChannelPicture(accountUid, 'home', { channelId: post.channelId, postId: post.id, index: 0 }).catch(() => {}); else view(0) }
  // ChannelFeedInteractiveTimelineRow.toggleLike: the heart changes at once; the device queue carries the choice until
  // the server shows it, and a newer press replaces one still waiting (channel-operations.ts).
  const operations = useChannelOperations(accountUid, post.channelId)
  const likes = likeView({ selected: post.liked, count: post.likeCount }, operations, post.id)
  useCommentNudges()
  const comments = commentCountFor(accountUid, post.channelId, post.id, post.commentCount)
  const liked = likes.selected, likeCount = likes.count
  // New words on their way or just confirmed are the post's words here too, as on the channel's own screen.
  const edit = editView(operations, post.id)
  const text = edit && edit.state !== 'failed' && edit.text !== null ? edit.text : post.text
  function like(): void {
    if (liked === null) { open(); return }
    void enqueueChannelOperation(accountUid, { kind: 'post-like', id: crypto.randomUUID(), channelId: post.channelId, postId: post.id, liked: !liked })
  }
  // #451 §2: «•••» at the end of the name's line, and the right button anywhere on the post, without opening it.
  const copyProtected = channel.listed && channelContentProtected(desktop.value?.channels?.items.find(item => item.id === post.channelId)?.type)
  const share = postShare(shares, accountUid, useDesktop(state => shares ? state?.channels?.items.find(item => item.id === post.channelId) ?? null : null), post)
  const menuRows = Boolean(text && !copyProtected) || !post.own || (channel.listed && !channel.owned)
  const menu = (point: { x: number; y: number }): void => { if (menuRows) openWithWriter(accountUid, post.channelId, post, own => popupMenu.open(point, [
    text && !copyProtected ? { label: tr('텍스트 복사'), icon: <Copy size={18} />, onSelect: () => { const copied = copyText(text); controller.toast(copied ? tr('텍스트를 복사했습니다.') : tr('텍스트를 복사하지 못했습니다.'), copied ? 'default' : 'error') } } : null,
    ...postSafetyItems(accountUid, channel, { id: post.id, own }, true)
  ])) }
  return <article className="channel-home-post" data-copy-protected={copyProtected || undefined} data-channel-id={post.channelId} data-post-id={post.id}
    onContextMenu={event => { event.preventDefault(); menu(pointFor(event)) }}>
    <div className="channel-home-post-top">
    <button type="button" className="channel-home-post-header" onClick={() => openChannel(accountUid, channel.id, channel.listed)}>
      <ChannelAvatar channel={channel} size={32} />
      <span className="channel-home-post-name ellipsis">{channel.name}</span>
      <span className="channel-home-post-time">· {relativeTime(time)}</span>
      {post.promoted && <span className="channel-home-badge">{tr('홍보')}</span>}
    </button>
    {menuRows && <button type="button" className="icon-button small channel-home-post-more" aria-label={tr('더 보기', [], 'menu')} title={tr('더 보기', [], 'menu')} aria-haspopup="menu" onClick={event => menu(pointFor(event, event.currentTarget))}><MoreHorizontal size={18} /></button>}
    </div>
    {pages && <FeedPages accountUid={accountUid} channelId={post.channelId} postId={post.id} pages={pages} onOpen={view} filmOf={filmOf} />}
    {!pages && post.mediaCount > 0 && <div className="film-place"><button type="button" className="channel-home-post-body" onClick={press} aria-label={held ? tr('사진 내려받기') : image?.video ? tr('동영상 {0} 열기', [1]) : image ? tr('사진 {0} 열기', [1]) : tr('게시물 열기')}>
      {image?.status === 'ready' && image.url
        ? <span className="channel-home-post-image" style={{ aspectRatio: String(aspect(image.width, image.height)) }}>
          <img src={image.url} alt="" draggable={false} decoding={decodingOf(image.url)} />
          {image.video && <span className="channel-home-post-video"><Play size={18} fill="currentColor" /></span>}
        </span>
        : image && image.status !== 'error'
          // immediateThumbnailData: the post's own blurred thumb holds the place, at the picture's own shape.
          ? <span className={`channel-home-post-image${image.blur ? '' : ' placeholder'}`} style={image.width && image.height ? { aspectRatio: String(aspect(image.width, image.height)) } : undefined}>
            {inlineJpegSrc(image.blur) ? <img className="blurred" src={inlineJpegSrc(image.blur)} alt="" draggable={false} decoding="async" /> : held ? null : <Spinner size={18} />}
            {held ? <span className="channel-home-post-video media-download"><Download size={20} /></span> : image.status === 'held' && <span className="channel-home-post-video"><Play size={18} fill="currentColor" /></span>}
          </span>
          : <span className="channel-home-post-media">{image?.video ? <Film size={16} /> : <ImageIcon size={16} />}{tr('첨부 {0}개', [post.mediaCount])}</span>}
    </button>
    {film && <FeedFilm accountUid={accountUid} film={film} />}
    {post.mediaCount > 1 && image?.status === 'ready' && image.url && <span className="channel-home-post-count">1/{post.mediaCount}</span>}</div>}
    {text && <button type="button" className={`channel-home-post-body${post.mediaCount > 0 && !pages ? ' under' : ''}`} onClick={open} aria-label={tr('게시물 열기')}>
      <span className="channel-home-post-text">{text}</span>
    </button>}
    <div className="channel-home-post-footer">
      <button type="button" className={`channel-home-post-action${liked ? ' liked' : ''}`} onClick={like} aria-label={tr('좋아요')} aria-pressed={liked ?? undefined}>
        <Heart size={17} fill={liked ? 'currentColor' : 'none'} />{likeCount ? likeCount.toLocaleString(locale()) : ''}
      </button>
      <button type="button" className="channel-home-post-action" onClick={openThread} aria-label={comments ? tr('댓글 {0}개', [comments.toLocaleString(locale())]) : tr('댓글')}><MessageCircle size={17} />{comments ? comments.toLocaleString(locale()) : ''}</button>
      <PostShareButton onShare={share} className="channel-home-post-action" size={17} />
    </div>
  </article>
}

function Feed({ accountUid, home }: { accountUid: string; home: ChannelHomeSnapshot }) {
  const byId = useMemo(() => new Map(home.channels.map(channel => [channel.id, channel])), [home.channels])
  // A deleted post leaves the tab at once, as it leaves the channel's own screen (Telegram takes a deleted message away
  // locally: tdesktop Histories::deleteMessages); the tab's copy is read again once the server has it (channel-home.ts).
  const operations = useChannelOperations(accountUid, null)
  const posts = useMemo(() => home.posts.filter(post => !removedPosts(operations.filter(item => item.channelId === post.channelId)).has(post.id)), [home.posts, operations])
  const mine = home.mine, shares = useSharesPosts(accountUid)
  // ChannelFeedView.presentChannelPlusAnchorMenu: one channel per account, a post goes to it.
  function plusMenu(point: { x: number; y: number }): void {
    popupMenu.open(point, [
      { label: tr('채널 만들기'), icon: <Megaphone size={18} />, onSelect: () => { void createChannel() } },
      { label: tr('게시물', [], 'kind'), icon: <PenSquare size={18} />, onSelect: () => { if (mine) controller.openChannel(mine.id); else showChannelCreateBox(accountUid) } },
      { label: tr('채널 스토리'), icon: <CircleDashed size={18} />, onSelect: () => { if (mine) showChannelStoryComposer(accountUid, mine); else showChannelCreateBox(accountUid) } }
    ])
  }
  async function createChannel(): Promise<void> {
    if (!mine) { showChannelCreateBox(accountUid); return }
    if (await confirmBox({ title: tr('채널이 이미 있어요'), text: tr('계정당 1개의 채널만 만들 수 있어요.'), confirm: tr('내 채널로 이동') })) controller.openChannel(mine.id)
  }
  const empty = !mine && !home.subscribed.length && !posts.length
  const feedPosts = useRef<HTMLDivElement>(null)
  usePostReads(accountUid, feedPosts, posts.length > 0)
  useFeedMore(accountUid, feedPosts, home.more, posts.length)
  // #638: the tab left and opened again is where it was, its pictures in the first frame.
  useLayoutEffect(() => {
    const page = (): HTMLElement | null => feedPosts.current?.closest<HTMLElement>('.channel-home') ?? null, shown = page(), kept = keptFeed(accountUid)
    if (shown && kept) shown.scrollTop = kept.scrollTop
    return () => { const left = page(); if (left) keepFeed(accountUid, { scrollTop: left.scrollTop, pictures: shownPictures(left) }) }
  }, [accountUid])
  useChannelStoryVisibility(accountUid, [...(mine ? [mine.id] : []), ...home.subscribed.map(channel => channel.id)])
  const strip = home.subscribed.map(channel => ({ channel, owned: channel.owned }))
  const [films] = useState(() => new FilmScreen())
  return <>
    <div className="channel-home-actions">
      <button type="button" className="channel-home-chip" onClick={() => controller.setChannelExplore(true)}><Compass size={16} />{tr('채널 탐색')}</button>
      <button type="button" className="icon-button small" aria-label={tr('만들기')} title={tr('만들기')} onClick={event => plusMenu(pointFor(event, event.currentTarget))}><Plus size={20} /></button>
    </div>
    {home.status === 'loading' && empty ? <div className="dialogs-empty" role="status"><Spinner size={22} /></div>
      : home.status === 'error' && empty ? <Unread again={() => { void window.morse.refreshChannelHome(accountUid).catch(() => {}) }} />
      : empty ? <div className="dialogs-empty">
        <Megaphone size={40} />
        <strong>{tr('아직 채널이 없어요')}</strong>
        <button type="button" className="button secondary" onClick={() => showChannelCreateBox(accountUid)}>{tr('채널 만들기')}</button>
      </div>
      : <>
        {mine && <div className="channel-home-mine">
          <ChannelStoryRing accountUid={accountUid} channel={mine} owned size={36} onOpen={() => controller.openChannel(mine.id)} />
          <button type="button" className="channel-home-mine-open" onClick={() => controller.openChannel(mine.id)}>
            <span className="channel-home-mine-name ellipsis">{mine.name}</span>
            <span className="channel-home-badge">MY</span>
            <span className="channel-home-mine-count">{subscribers(mine.subscriberCount)}</span>
            <ChevronRight size={14} className="channel-home-chevron" />
          </button>
        </div>}
        {home.subscribed.length > 0 && <section className="channel-home-strip" aria-label={tr('구독 중', [], 'strip')}>
          <span className="channel-home-label">{tr('구독 중', [], 'strip')}</span>
          <div className="channel-home-strip-row">
            {home.subscribed.map(channel => <div key={channel.id} className="channel-home-strip-item" title={channel.name}>
              <ChannelStoryRing accountUid={accountUid} channel={channel} owned={channel.owned} size={52} order={strip} onOpen={() => openChannel(accountUid, channel.id, channel.listed)} />
              <button type="button" className="ellipsis" onClick={() => openChannel(accountUid, channel.id, channel.listed)}>{channel.name}</button>
            </div>)}
          </div>
        </section>}
        {/* MorseChannelFeedReadTracker: a post of the feed on screen is read in its channel. */}
        <div ref={feedPosts} style={{ display: 'contents' }}>
          <FilmScreens.Provider value={films}>{posts.map(post => { const channel = byId.get(post.channelId); return channel ? <PostCard key={`${post.promoted ? 'p' : 'f'}:${post.id}`} accountUid={accountUid} post={post} channel={channel} shares={shares} /> : null })}</FilmScreens.Provider>
          {home.more === 'loading' && <div className="channel-home-more" role="status"><Spinner size={20} /></div>}
          {home.more === 'error' && <div className="channel-home-more" role="alert">
            <span>{tr('게시물을 불러오지 못했습니다.')}</span>
            <button type="button" className="button secondary" onClick={() => { void window.morse.moreChannelHome(accountUid).catch(() => {}) }}>{tr('다시 시도')}</button>
          </div>}
          <div data-feed-end="" />
        </div>
      </>}
  </>
}

function ChannelRow({ channel, onOpen }: { channel: { id: string; name: string; description: string; subscriberCount: number | null; avatar?: ChannelHomeChannel['avatar'] }; onOpen(): void }) {
  return <button type="button" className="channel-home-row" onClick={onOpen}>
    {channel.avatar !== undefined ? <ChannelAvatar channel={{ id: channel.id, name: channel.name, avatar: channel.avatar }} size={52} /> : <Avatar name={channel.name} size={52} kind="channel" />}
    <span className="channel-home-row-body">
      <strong className="ellipsis">{channel.name}</strong>
      <span className="ellipsis">{subscribers(channel.subscriberCount)}</span>
      {channel.description && <span className="ellipsis">{channel.description}</span>}
    </span>
    <ChevronRight size={14} className="channel-home-chevron" />
  </button>
}

// A list that could not be read is not an empty one.
function Unread({ again }: { again(): void }) {
  useLineBack(true, again)
  return <div className="dialogs-empty" role="alert">
    <p>{tr('채널 목록을 불러오지 못했습니다.')}</p>
    <button type="button" className="button secondary" onClick={again}>{tr('다시 시도')}</button>
  </div>
}

function Explore({ accountUid, home, query }: { accountUid: string; home: ChannelHomeSnapshot | null; query: string }) {
  const [tab, setTab] = useState<'trending' | 'new'>('trending')
  const [searchId, setSearchId] = useState<string | null>(null)
  const search = useDesktop(state => searchId && state?.channelDiscovery?.requestId === searchId ? state.channelDiscovery : null)
  const listed = useDesktop(state => state?.channels?.items)
  const listedIds = useMemo(() => new Set((listed ?? []).filter(item => item.status === 'ready').map(item => item.id)), [listed])
  const text = query.trim(), [again, setAgain] = useState(0)
  // What the dropped line left unanswered is asked again once it is back.
  useLineBack(search?.status === 'error', () => setAgain(value => value + 1))
  // ChannelExplorePane.runSearch: public channels by name prefix and tag, 150 ms after typing stops.
  useEffect(() => {
    if (!text) { setSearchId(null); return }
    let request: ReturnType<typeof channelDiscoveryRequest>
    try { request = channelDiscoveryRequest({ requestId: crypto.randomUUID(), query: text }) } catch { setSearchId(null); return }
    const timer = setTimeout(() => {
      setSearchId(request.requestId)
      void window.morse.searchPublicChannels(accountUid, request).catch(() => {})
    }, 150)
    return () => { clearTimeout(timer); void window.morse.closeChannelDiscovery(accountUid, request.requestId).catch(() => {}) }
  }, [accountUid, text, again])
  const back = (): void => { controller.setQuery(''); controller.setChannelExplore(false); void window.morse.closeChannelCategory(accountUid).catch(() => {}) }
  const category = home?.category ?? null
  const categoryInfo = category ? channelCategories.find(item => item.id === category.id) : undefined

  if (text) return <div className="channel-home-explore">
    <button type="button" className="channel-home-back" onClick={back}><ArrowLeft size={16} />{tr('채널 탐색')}</button>
    <span className="channel-home-section-title">{tr('검색 결과')}</span>
    {!search || search.status === 'loading' ? <div className="dialogs-empty" role="status"><Spinner size={22} /></div>
      : search.status === 'ready' && search.rows.length ? <div className="channel-home-list">
        {search.rows.map((row: ChannelDiscoveryRow) => <ChannelRow key={row.id} channel={row} onOpen={() => openChannel(accountUid, row.id, listedIds.has(row.id))} />)}
      </div>
      : <div className="dialogs-empty"><Search size={36} /><p>{search.status === 'ready' ? tr('검색 결과가 없어요')
        : search.nameResult === 'permission' || search.tagResult === 'permission' ? search.message : tr('검색하지 못했어요. 잠시 후 다시 시도해 주세요.')}</p></div>}
  </div>

  if (category) return <div className="channel-home-explore">
    <button type="button" className="channel-home-back" onClick={() => { void window.morse.closeChannelCategory(accountUid).catch(() => {}) }}><ArrowLeft size={16} />{tr('채널 탐색')}</button>
    <h2 className="channel-home-category-title"><span aria-hidden="true">{categoryInfo?.emoji}</span>{categoryInfo?.title}</h2>
    {category.status === 'loading' ? <div className="dialogs-empty" role="status"><Spinner size={22} /></div>
      : category.channels.length ? <div className="channel-home-list">
        {category.channels.map(channel => <ChannelRow key={channel.id} channel={channel} onOpen={() => openChannel(accountUid, channel.id, channel.listed)} />)}
      </div>
      : category.status === 'error' ? <Unread again={() => { void window.morse.openChannelCategory(accountUid, category.id).catch(() => {}) }} />
      : <div className="dialogs-empty"><Search size={36} /><p>{tr('이 카테고리에 아직 채널이 없어요')}</p></div>}
  </div>

  // ChannelExplorePane.railChannels: promoted channels first, then the chosen list without them.
  const base = tab === 'trending' ? home?.discover.trending ?? noChannels : home?.discover.newest ?? noChannels
  const promoted = home?.discover.promoted ?? noChannels
  const rail = [...promoted, ...base.filter(channel => !promoted.some(item => item.id === channel.id))].slice(0, 12)
  return <div className="channel-home-explore">
    <button type="button" className="channel-home-back" onClick={back}><ArrowLeft size={16} />{tr('채널', [], 'folder')}</button>
    <span className="channel-home-section-title">{tr('카테고리')}</span>
    <div className="channel-home-categories">
      {channelCategories.map(item => <button key={item.id} type="button" className="channel-home-category" onClick={() => { void window.morse.openChannelCategory(accountUid, item.id satisfies ChannelCategoryId).catch(() => {}) }}>
        <span className="channel-home-category-emoji" aria-hidden="true">{item.emoji}</span>
        <span className="ellipsis">{item.title}</span>
        <ChevronRight size={12} className="channel-home-chevron" />
      </button>)}
    </div>
    <div className="channel-home-rail-header">
      <span className="channel-home-section-title">{tr('추천 채널')}</span>
      <span className="channel-home-segments" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'trending'} onClick={() => setTab('trending')}>{tr('인기 채널')}</button>
        <button type="button" role="tab" aria-selected={tab === 'new'} onClick={() => setTab('new')}>{tr('새로운 채널')}</button>
      </span>
    </div>
    {!home || home.discover.status === 'loading' ? <div className="dialogs-empty" role="status"><Spinner size={22} /></div>
      : !rail.length && home.discover.status === 'error' ? <Unread again={() => { void window.morse.refreshChannelHome(accountUid).catch(() => {}) }} />
      : !rail.length ? <p className="channel-home-note">{tr('이 카테고리에 아직 채널이 없어요')}</p>
      : <div className="channel-home-rail">
        {rail.map(channel => <button key={channel.id} type="button" className="channel-home-card" onClick={() => openChannel(accountUid, channel.id, channel.listed)}>
          <span className="channel-home-card-photo"><ChannelAvatar channel={channel} size={56} /></span>
          <strong className="ellipsis">{channel.name}</strong>
          <span className="ellipsis">{subscribers(channel.subscriberCount)}</span>
        </button>)}
      </div>}
  </div>
}

// iOS ChannelFeedView (the channel tab): my channel, the «구독 중» strip, recent posts of subscribed
// channels, and ChannelExplorePane with search, categories and recommended channels.
export function ChannelHome({ accountUid, query }: { accountUid: string; query: string }) {
  const home = useDesktop(state => state?.channelHome ?? null)
  const exploring = useUi(state => state.channelExplore) || Boolean(query.trim())
  useEffect(() => retainChannels(accountUid), [accountUid])
  const scroll = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // B364: the feed's width in CSS px and the screen's pixel ratio, so main fetches the smallest server copy that fills
    // a post's picture. The list's own width when it is there, else the column's (a little wider: never too small). A
    // feed that grows by more than a tenth, in the screen's own pixels, says so again (#619 S16: so does a move to a sharper screen).
    let said = 0
    const view = (): ChannelFeedView | undefined => {
      const element = scroll.current, list = element?.querySelector('.channel-home-list')
      const width = (list ?? element)?.getBoundingClientRect().width ?? 0
      return width > 0 ? { width, scale: window.devicePixelRatio || 1 } : undefined
    }
    const open = (): void => { const next = view(); said = Math.max(said, next ? next.width * next.scale : 0); void window.morse.openChannelHome(accountUid, next).catch(() => {}) }
    open()
    const visible = (): void => { if (!document.hidden) open() }
    const grown = (): void => { const next = view(); if (next && next.width * next.scale > said * 1.1) open() }
    const resized = new ResizeObserver(grown), stopScale = onScaleChange(grown)
    if (scroll.current) resized.observe(scroll.current)
    document.addEventListener('visibilitychange', visible)
    return () => { resized.disconnect(); stopScale(); document.removeEventListener('visibilitychange', visible); void window.morse.closeChannelHome(accountUid).catch(() => {}) }
  }, [accountUid])
  return <AvatarScope accountUid={accountUid} enabled surface="channels">
    <div ref={scroll} className="dialogs-scroll channel-home">
      {exploring ? <Explore accountUid={accountUid} home={home} query={query} />
        : home ? <Feed accountUid={accountUid} home={home} /> : <div className="dialogs-empty" role="status"><Spinner size={22} /></div>}
    </div>
  </AvatarScope>
}
