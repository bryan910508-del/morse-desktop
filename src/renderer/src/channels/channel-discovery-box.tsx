import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Copy, Download, Film, Heart, Image as ImageIcon, Link, Lock, Megaphone, MessageCircle, Play, Search } from 'lucide-react'
import { channelDiscoveryRequest } from '../../../shared/channel-discovery'
import { channelShareURL, publicChannelLinkRequest, publicChannelLinkTarget } from '../../../shared/channel-share'
import { channelShareable, type PublicChannelPost, type PublicChannelPreviewSnapshot } from '../../../shared/channel-public-preview'
import { desktop, useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { errorText, messageTime, positionTime, serviceDate } from '../app/format'
import { copyText } from '../app/clipboard'
import { joinOutcome, pressed } from '../app/channel-outcome'
import { trackWrite } from '../app/drafts'
import { waitFor } from '../app/contacts'
import { retainChannels } from '../app/channel-visibility'
import { Avatar } from '../ui/avatar'
import { ReadFailed, Spinner } from '../ui/controls'
import { Box } from '../ui/layers'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { postSafetyItems } from './post-menu'
import { CommentsThread } from './channel-comments-panel'
import { showChannelMedia } from './channel-media-viewer'
import { channelTypeLabel, feedAspect } from './channel-section'
import { inlineJpegSrc } from '../../../shared/media-metadata'
import { locale, tr } from '../../../shared/i18n'
import { subscriberCountText } from '../../../shared/channel-subscriber-count'
import { enqueueChannelOperation, likeView, useChannelOperations } from './channel-operations'
import { LinkedText } from '../history/linked-text'
import { ChannelCover } from './channel-cover'


function PreviewPost({ accountUid, post, likes, onLike, onMedia, onComments, onMenu }: {
  accountUid: string; post: PublicChannelPost; likes: { selected: boolean | null; count: number | null }
  onLike(): void; onMedia(index: number): void; onComments(): void; onMenu(point: { x: number; y: number }, link?: { url: string; email: boolean }): void
}) {
  const time = positionTime(post.position)
  // P2 gaps-85 L2 (history_view_context_menu.cpp:1427-1442): the link under the pointer, as the channel tab's post menu has it.
  return <article className="channel-post" onContextMenu={event => {
    event.preventDefault()
    const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>('a.bubble-link')
    onMenu(pointFor(event, event.currentTarget), anchor?.dataset.link ? { url: anchor.dataset.link, email: anchor.dataset.email !== undefined } : undefined)
  }}>
    {post.hasMedia && <div className="channel-post-media">
      {/* #619 S15: the post's own small blurred picture at its place, as in the channel tab the person came from, not a chip of words; a press
          opens the whole one. */}
      {post.media.map(item => item.available && inlineJpegSrc(item.blur) ? <button key={item.index} type="button" className="channel-post-picture" onClick={() => onMedia(item.index)}
        aria-label={item.kind === 'video' ? tr('동영상 {0} 열기', [item.index + 1]) : tr('사진 {0} 열기', [item.index + 1])} style={feedAspect(item.width ?? 0, item.height ?? 0) ? { aspectRatio: String(feedAspect(item.width ?? 0, item.height ?? 0)) } : undefined}>
        <img className="blurred" src={inlineJpegSrc(item.blur)} alt="" draggable={false} decoding="async" />
        <span className="channel-post-play">{item.kind === 'video' ? <Play size={18} fill="currentColor" /> : <Download size={20} />}</span>
      </button> : <button key={item.index} type="button" className="channel-media-chip" disabled={!item.available} onClick={() => onMedia(item.index)}>
        {item.kind === 'video' ? <Film size={16} /> : <ImageIcon size={16} />}{item.kind === 'video' ? tr('동영상') : item.kind === 'image' ? tr('사진') : tr('지원하지 않는 첨부')} {item.index + 1}
      </button>)}
      {post.mediaCount > post.media.length && <span className="channel-media-more">{tr('외 {0}개', [post.mediaCount - post.media.length])}</span>}
    </div>}
    {post.text && <p className="channel-post-text selectable"><LinkedText accountUid={accountUid} text={post.text} /></p>}
    <div className="channel-post-footer">
      <button type="button" className={`channel-like${likes.selected ? ' active' : ''}`} disabled={likes.selected === null} aria-pressed={likes.selected === true}
        aria-label={likes.selected ? tr('좋아요 취소') : tr('좋아요')} onClick={onLike}>
        <Heart size={14} fill={likes.selected ? 'currentColor' : 'none'} />{likes.count !== null && likes.count > 0 ? likes.count.toLocaleString(locale()) : ''}
      </button>
      <span className="channel-post-meta">{time !== null && <time dateTime={new Date(time).toISOString()}>{serviceDate(time)} {messageTime(time)}</time>}</span>
    </div>
    <button type="button" className="channel-post-comments" onClick={onComments}>
      <MessageCircle size={16} /><span>{post.commentCount ? tr('댓글 {0}개', [post.commentCount.toLocaleString(locale())]) : tr('댓글 남기기')}</span>
    </button>
  </article>
}

interface PostMediaPlace { postId: string; index: number }
// Public channel search with Telegram's channel preview: posts, likes, comments,
// media and sharing are available before joining.
function ChannelDiscoveryBox({ accountUid, initialLink, initialMedia, close }: { accountUid: string; initialLink?: string; initialMedia?: PostMediaPlace; close(): void }) {
  const [query, setQuery] = useState(''), [link, setLink] = useState(initialLink ?? '')
  const [searchId, setSearchId] = useState<string | null>(null), [previewId, setPreviewId] = useState<string | null>(null)
  const [error, setError] = useState(''), [joining, setJoining] = useState(false), [feedBusy, setFeedBusy] = useState(false)
  const [commentsPost, setCommentsPost] = useState<string | null>(null), [count, setCount] = useState(30)
  // #494: the code of the invitation link this preview was opened by; its «구독» joins with it.
  const [invite, setInvite] = useState<string | null>(null)
  // #519: that link asks the owner first — the button says so, and a request already waiting is waited for.
  const [inviteAsks, setInviteAsks] = useState(false)
  const [photoId, setPhotoId] = useState<string | null>(null), [memberId, setMemberId] = useState<string | null>(null)
  const search = useDesktop(state => { const value = state?.channelDiscovery; return searchId && value?.requestId === searchId ? value : null })
  const preview = useDesktop(state => { const value = state?.channelPublicPreview; return previewId && value?.requestId === previewId ? value : null })
  const previewChannel = preview?.channelId ?? null
  const operations = useChannelOperations(accountUid, previewChannel)
  const readyChannel = preview?.status === 'ready' && preview.metadata ? preview.channelId : null
  const listed = useDesktop(state => previewChannel ? Boolean(state?.channels?.items.some(item => item.id === previewChannel && item.status === 'ready' && (item.owned || item.subscriptionListed))) : false)
  useEffect(() => retainChannels(accountUid), [accountUid])
  // P2 gaps-73 L2 (api_chat_invite.cpp:728-734 chatInviteAlready → the chat; iOS AppRouter.swift:246-258): a link to a channel in
  // this account's list opens the channel screen, at the post it names, once the list says so.
  const linkTarget = useMemo(() => { try { return initialLink ? publicChannelLinkTarget(initialLink) : null } catch { return null } }, [initialLink])
  const linkListed = useDesktop(state => linkTarget ? Boolean(state?.channels?.items.some(item => item.id === linkTarget.channelId && item.status === 'ready' && (item.owned || item.subscriptionListed))) : false)
  useEffect(() => { if (linkListed && linkTarget) { close(); controller.openChannel(linkTarget.channelId, linkTarget.postId) } }, [linkListed])
  useEffect(() => () => { if (searchId) void window.morse.closeChannelDiscovery(accountUid, searchId).catch(() => {}) }, [accountUid, searchId])
  useEffect(() => {
    setCommentsPost(null); setCount(30)
    return () => { if (previewId) void window.morse.closePublicChannelPreview(accountUid, previewId).catch(() => {}) }
  }, [accountUid, previewId])
  // A closed channel's posts are its members' alone (canReadChannelPost), so they are not asked for.
  const publicChannel = preview?.status === 'ready' && preview.metadata?.access === 'public'
  // Review 11-25 11:0x ①: sharing asks the one rule — public, and not closed by the operator (channelShareable).
  const shareable = publicChannel && channelShareable(preview.metadata)
  useEffect(() => {
    if (publicChannel && !preview.postsRequested && previewId) void window.morse.loadPublicPreviewPosts(accountUid, previewId).catch(() => {})
  }, [publicChannel, preview?.postsRequested, previewId])
  // The channel photo, cover and the viewer's own join request are read with the preview.
  useEffect(() => {
    if (!previewId || !readyChannel) return
    const photos = crypto.randomUUID(), member = crypto.randomUUID()
    setPhotoId(photos); setMemberId(member)
    void window.morse.openPublicPreviewPhotos(accountUid, { requestId: photos, previewRequestId: previewId, channelId: readyChannel }).catch(() => {})
    void window.morse.openPublicPreviewMembership(accountUid, { requestId: member, channelId: readyChannel }).catch(() => {})
    return () => {
      void window.morse.closePublicPreviewPhotos(accountUid, photos).catch(() => {})
      void window.morse.closePublicPreviewMembership(accountUid, member).catch(() => {})
    }
  }, [accountUid, previewId, readyChannel])

  useEffect(() => {
    setInviteAsks(false)
    if (!readyChannel || !invite) return
    let current = true
    void window.morse.channelInviteAsks(accountUid, readyChannel, invite).then(asks => { if (current) setInviteAsks(asks) }).catch(() => {})
    return () => { current = false }
  }, [accountUid, readyChannel, invite])

  // #557: from a feed card of several pictures, at the one it was on, once the post is here.
  const mediaOpened = useRef(false)
  useEffect(() => {
    if (!initialMedia || mediaOpened.current || preview?.postStatus !== 'ready' || !preview.metadata) return
    const post = preview.posts.find(item => item.id === initialMedia.postId)
    if (!post) return
    mediaOpened.current = true
    if (post.media[initialMedia.index]?.available) showChannelMedia(accountUid, preview.channelId, preview.requestId, post, initialMedia.index, preview.metadata.name, 'public-preview')
  }, [preview])

  function runSearch(text = query): void {
    let request
    try { request = channelDiscoveryRequest({ requestId: crypto.randomUUID(), query: text }) }
    catch (reason) { setError(errorText(reason, tr('검색어를 확인해 주세요.'))); return }
    setError(''); setPreviewId(null); setSearchId(request.requestId)
    void window.morse.searchPublicChannels(accountUid, request).catch(reason => setError(errorText(reason, tr('채널을 찾지 못했습니다.'))))
  }
  // The way the preview shown was opened, for «다시 시도».
  const reopen = useRef((): void => {})
  function openLink(): void {
    reopen.current = openLink
    let request
    try { request = publicChannelLinkRequest({ requestId: crypto.randomUUID(), url: link }); setInvite(publicChannelLinkTarget(link).inviteCode ?? null) }
    catch (reason) { setError(errorText(reason, tr('채널 링크를 확인해 주세요.'))); return }
    setError(''); setPreviewId(request.requestId)
    void window.morse.openPublicChannelLink(accountUid, request).catch(reason => { setPreviewId(null); setError(errorText(reason, tr('채널 링크를 열지 못했습니다.'))) })
  }
  // A channel address pressed in a message opens its preview at once, as the iOS deep link sheet does.
  useEffect(() => { if (initialLink) openLink() }, [])
  function openRow(channelId: string, version: string): void {
    if (!searchId) return
    reopen.current = () => openRow(channelId, version)
    const id = crypto.randomUUID()
    setError(''); setInvite(null); setPreviewId(id)
    void window.morse.openPublicChannelPreview(accountUid, { requestId: id, searchRequestId: searchId, channelId, version })
      .catch(reason => { setPreviewId(null); setError(errorText(reason, tr('채널을 열지 못했습니다.'))) })
  }
  function open(channelId: string): void { close(); controller.openChannel(channelId) }
  async function join(): Promise<void> {
    if (!preview || joining) return
    const channelId = preview.channelId, unknown = pressed(accountUid, channelId), atOnce = Boolean(invite) && !inviteAsks
    setJoining(true)
    try {
      const result = await trackWrite(window.morse.joinChannel(accountUid, channelId, invite ?? undefined))
      if (result === 'pending') { setInvite(null); controller.toast(tr('구독 요청을 보냈어요. 채널 소유자 승인 후 입장됩니다.')) }
      else if (result === 'unconfirmed') { controller.toast(tr('구독 결과를 확인하고 있습니다. 잠시 후 채널 목록을 확인해 주세요.')); void unknown(joinOutcome(accountUid, channelId, atOnce)) }
      else {
        // B581 §4: subscribed, but the discussion is at its cap — said once, here, as Android says it after joining.
        controller.toast(result === 'joined-discussion-full' ? tr('채널을 구독했어요. 토론방은 인원이 다 차서 들어갈 수 없어요.') : tr('채널을 구독했습니다.'))
        await waitFor(() => desktop.value?.channels?.items.some(item => item.id === channelId && item.status === 'ready') ? true : null, 15000)
          .then(() => open(channelId)).catch(() => {})
      }
    } catch (reason) { controller.toast(errorText(reason, tr('채널을 구독하지 못했습니다.')), 'error') }
    finally { setJoining(false) }
  }
  function openFeed(): void {
    if (!previewId || feedBusy) return
    setFeedBusy(true); setCount(30)
    void window.morse.openPublicPreviewChannelFeed(accountUid, previewId)
      .catch(reason => controller.toast(errorText(reason, tr('채널 글 목록을 열지 못했습니다.')), 'error')).finally(() => setFeedBusy(false))
  }
  function share(state: PublicChannelPreviewSnapshot, kind: 'link' | 'text', post?: PublicChannelPost): void {
    if (!state.metadata) return
    const request = { requestId: state.requestId, channelId: state.channelId, channelVersion: state.metadata.version, ...(post ? { post: { id: post.id, revision: post.revision } } : {}) }
    void (kind === 'link' ? window.morse.copyPublicChannelLink(accountUid, request) : window.morse.copyPublicChannelShareText(accountUid, request))
      .then(() => controller.toast(kind === 'link' ? tr('링크를 복사했습니다.') : tr('공유 문구를 복사했습니다.')))
      .catch(reason => controller.toast(errorText(reason, tr('복사하지 못했습니다.')), 'error'))
  }
  function likeState(post: PublicChannelPost): { selected: boolean | null; count: number | null } {
    return likeView({ selected: post.likes.selected, count: post.likes.count }, operations, post.id)
  }
  // As on the channel screen: the heart changes at once and the device queue carries the choice (channel-operations.ts).
  function toggleLike(state: PublicChannelPreviewSnapshot, post: PublicChannelPost): void {
    const view = likeState(post)
    if (post.likes.status !== 'ready' || view.selected === null) { controller.toast(post.likes.message || tr('좋아요 상태를 확인하고 있습니다.')); return }
    void enqueueChannelOperation(accountUid, { kind: 'post-like', id: crypto.randomUUID(), channelId: state.channelId, postId: post.id, liked: !view.selected })
  }
  function openPostMenu(state: PublicChannelPreviewSnapshot, post: PublicChannelPost, point: { x: number; y: number }, link?: { url: string; email: boolean }): void {
    popupMenu.open(point, [
      { label: tr('댓글 보기'), icon: <MessageCircle size={18} />, onSelect: () => setCommentsPost(post.id) },
      link ? { label: link.email ? tr('이메일 복사') : tr('링크 복사'), icon: <Link size={18} />, onSelect: () => { const done = copyText(link.email ? link.url.replace(/^mailto:/, '') : link.url); controller.toast(done ? tr('복사했습니다.') : tr('복사하지 못했습니다.'), done ? 'default' : 'error') } } : null,
      post.text ? { label: tr('텍스트 복사'), icon: <Copy size={18} />, onSelect: () => { const copied = copyText(post.text); controller.toast(copied ? tr('텍스트를 복사했습니다.') : tr('텍스트를 복사하지 못했습니다.'), copied ? 'default' : 'error') } } : null,
      { label: tr('게시물 링크 복사'), icon: <Link size={18} />, onSelect: () => share(state, 'link', post) },
      { label: tr('공유 문구 복사'), icon: <Copy size={18} />, onSelect: () => share(state, 'text', post) },
      // As on the channel's own screen (iOS ChannelDetailView «신고»).
      !post.own ? 'separator' : null,
      ...postSafetyItems(accountUid, { id: state.channelId, name: state.metadata?.name ?? '' }, post)
    ])
  }

  const metadata = preview?.status === 'ready' ? preview.metadata : null
  const photos = preview?.photos?.requestId === photoId ? preview.photos : null
  const avatarUrl = photos?.avatar?.status === 'ready' ? photos.avatar.url : null, coverUrl = photos?.cover?.status === 'ready' ? photos.cover.url : null
  const membership = preview?.membership?.requestId === memberId && preview.membership.status === 'ready' ? preview.membership.info : null
  // B515: a request waiting for the owner, read from the server's joinRequests document, shows «승인 대기 중» on the button for as
  // long as it waits, in all three apps (user 11:4x «권장대로»); tdesktop keeps no such state and only toasts (apiwrap.cpp:1920-1924).
  const requested = membership?.joinRequest === 'pending'
  // An invitation joins at once past a request still waiting (channelMembership; iOS ChannelDetailView.swift:1936), unless it asks too.
  const waiting = requested && (!invite || inviteAsks)
  const commentTarget = commentsPost && preview?.postStatus === 'ready' ? preview.posts.find(post => post.id === commentsPost) ?? null : null
  const back = commentsPost ? () => setCommentsPost(null) : () => setPreviewId(null)
  return <Box title={previewId ? <span className="box-title-back"><button className="icon-button small" aria-label={commentsPost ? tr('미리보기로') : tr('검색으로')} onClick={back}><ArrowLeft size={18} /></button>{commentsPost ? tr('댓글') : tr('채널 미리보기')}</span> : tr('채널 찾기')}
    width={440} onClose={close} className="channel-discovery"
    buttons={previewId && metadata && !commentsPost ? listed
      ? <button className="button flat" onClick={() => open(metadata.id)}>{tr('채널 열기')}</button>
      : <button className="button flat" disabled={joining || waiting} onClick={() => { void join() }}>{joining && <Spinner size={14} />}{waiting ? tr('승인 대기 중') : inviteAsks ? tr('구독 요청', [], 'button') : tr('구독', [], 'join')}</button> : undefined}>
    {previewId ? !preview || preview.status === 'loading' ? <div className="empty-state"><Spinner size={22} /></div>
      : preview.status === 'error' ? <ReadFailed text={preview.message || tr('채널을 열 수 없습니다.')} again={() => reopen.current()} />
      : !metadata ? <div className="empty-state">{preview.message || tr('채널을 열 수 없습니다.')}</div>
        : commentsPost ? !commentTarget ? <div className="empty-state">{tr('게시물을 찾을 수 없습니다.')}</div>
          : <div className="channel-preview-comments">
            {commentTarget.text && <p className="channel-comments-post"><LinkedText accountUid={accountUid} text={commentTarget.text} /></p>}
            <CommentsThread key={commentTarget.id} accountUid={accountUid} channelId={preview.channelId} requestId={preview.requestId} post={commentTarget} surface="public-preview" copyProtected={false} onChannel={() => setCommentsPost(null)} />
          </div>
          : <div className="channel-preview">
            {coverUrl && <ChannelCover url={coverUrl} place="preview" />}
            <div className="info-cover">
              <Avatar name={metadata.name} url={avatarUrl} size={72} kind="channel" />
              <h2 className="selectable">{metadata.name}{metadata.access !== 'public' && <Lock size={15} aria-label={channelTypeLabel(metadata.access)} />}</h2>
              <span>{metadata.subscriberCount !== null ? subscriberCountText(metadata.subscriberCount) : channelTypeLabel(metadata.access)}</span>
            </div>
            {metadata.description && <p className="channel-preview-description selectable">{metadata.description}</p>}
            {metadata.tags && metadata.tags.length > 0 && <p className="channel-preview-tags">{metadata.tags.map(tag => `#${tag}`).join(' ')}</p>}
            {/* Sharing is offered for a channel that may be shared, as the channel screen offers it (publicSharing). */}
            {shareable && <div className="channel-preview-actions">
              <button className="button flat" onClick={() => share(preview, 'link')}><Link size={16} />{tr('링크 복사')}</button>
              <button className="button flat" onClick={() => share(preview, 'text')}><Copy size={16} />{tr('공유 문구 복사')}</button>
            </div>}
            {waiting && <p className="box-note">{tr('구독 요청을 보냈습니다. 채널 소유자의 승인을 기다리고 있습니다.')}</p>}
            {publicChannel && <>
            {preview.linkedPostId && <div className="channel-preview-linked"><span>{tr('공유받은 게시물만 표시하고 있습니다.')}</span>
              <button className="button flat" disabled={feedBusy} onClick={openFeed}>{feedBusy && <Spinner size={14} />}{tr('전체 글 보기')}</button></div>}
            <div className="section-label">{preview.linkedPostId ? tr('공유받은 게시물') : tr('최근 게시물')}</div>
            {preview.postStatus === 'loading' || preview.postStatus === 'idle' ? <div className="empty-state"><Spinner size={20} /></div>
              : preview.postStatus === 'error' ? <ReadFailed text={preview.postMessage || tr('게시물을 불러오지 못했습니다.')} again={() => { void window.morse.loadPublicPreviewPosts(accountUid, previewId).catch(reason => controller.toast(errorText(reason, tr('게시물을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')), 'error')) }} />
              : preview.postStatus !== 'ready' ? <div className="empty-state">{preview.postMessage || tr('게시물을 불러오지 못했습니다.')}</div>
                : !preview.posts.length ? <div className="empty-state">{tr('공개 게시물이 없습니다.')}</div>
                  : <div className="channel-preview-posts">
                    {preview.posts.slice(0, count).map(post => <PreviewPost key={post.id} accountUid={accountUid} post={post} likes={likeState(post)}
                      onLike={() => toggleLike(preview, post)} onMedia={index => showChannelMedia(accountUid, preview.channelId, preview.requestId, post, index, metadata.name, 'public-preview')}
                      onComments={() => setCommentsPost(post.id)} onMenu={(point, link) => openPostMenu(preview, post, point, link)} />)}
                    {count < preview.posts.length && <button className="button flat" onClick={() => setCount(value => value + 30)}>{tr('더 보기')}</button>}
                    {preview.postMessage && <p className="box-note">{preview.postMessage}</p>}
                  </div>}
            </>}
          </div>
      : <>
        <form className="channel-discovery-form" onSubmit={event => { event.preventDefault(); runSearch() }}>
          <label className="search-field"><Search size={16} /><input value={query} maxLength={200} placeholder={tr('채널 이름 또는 #태그')} data-autofocus onChange={event => setQuery(event.target.value)} /></label>
        </form>
        <form className="channel-discovery-form" onSubmit={event => { event.preventDefault(); openLink() }}>
          <label className="search-field"><Link size={16} /><input type="url" value={link} maxLength={2048} placeholder={tr('공유받은 채널 링크 붙여넣기')} onChange={event => setLink(event.target.value)} /></label>
        </form>
        {error && <p className="box-error" role="alert">{error}</p>}
        {!search ? <div className="empty-state"><Megaphone size={28} /><span>{tr('이름 앞부분이나 태그로 공개 채널을 찾을 수 있습니다.')}</span></div>
          : search.status === 'loading' ? <div className="empty-state"><Spinner size={22} /></div>
            : search.status === 'error' ? <ReadFailed text={search.message || tr('검색 결과를 불러오지 못했습니다.')} again={() => runSearch(search.query)} />
            : search.status !== 'ready' ? <div className="empty-state">{search.message || tr('검색 결과를 불러오지 못했습니다.')}</div>
              : !search.rows.length ? <div className="empty-state">{tr('일치하는 공개 채널이 없습니다.')}</div>
                : <div className="peer-list tall">
                  {search.rows.map(row => <button key={row.id} type="button" className="peer-row" onClick={() => openRow(row.id, row.version)}>
                    <Avatar name={row.name} size={42} kind="channel" />
                    <span className="peer-row-text"><strong className="ellipsis">{row.name}</strong>
                      <small className="ellipsis">{[row.subscriberCount !== null ? subscriberCountText(row.subscriberCount) : '', row.tags?.length ? row.tags.map(tag => `#${tag}`).join(' ') : row.description].filter(Boolean).join(' · ')}</small></span>
                  </button>)}
                  {search.limited && <p className="box-note channel-discovery-limit">{tr('결과가 많아 일부만 표시합니다. 더 구체적으로 검색해 보세요.')}</p>}
                </div>}
      </>}
  </Box>
}

export function showChannelDiscoveryBox(accountUid: string, initialLink?: string, initialMedia?: PostMediaPlace): void {
  controller.showLayer(close => <ChannelDiscoveryBox accountUid={accountUid} initialLink={initialLink} initialMedia={initialMedia} close={close} />)
}

// A channel of the account's list opens as the channel screen; any other opens the way its share link does, in this
// preview — a public one with its posts, a closed one with a join request.
export function openChannelOrPreview(accountUid: string, channelId: string, listed: boolean, postId: string | null = null, media: number | null = null): void {
  if (listed) controller.openChannel(channelId, postId, media)
  else showChannelDiscoveryBox(accountUid, channelShareURL(channelId, postId ?? undefined), postId && media !== null ? { postId, index: media } : undefined)
}
