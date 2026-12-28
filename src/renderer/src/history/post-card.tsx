import { useEffect, useRef, useState, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import { Download, Music, Play } from 'lucide-react'
import { channelFeedAspect } from '../../../shared/photo-sizes'
import { inlineJpegSrc } from '../../../shared/media-metadata'
import { maxShownPostCards, postCardKey, postCardRatio, postCardText, type PostCard, type PostCardStanding, type PostCardView, type ShownPostCard } from '../../../shared/post-card'
import { tr } from '../../../shared/i18n'
import { retainChannels } from '../app/channel-visibility'
import { joinOutcome, pressed as pressing } from '../app/channel-outcome'
import { waitFor } from '../app/contacts'
import { trackWrite } from '../app/drafts'
import { errorText } from '../app/format'
import { desktop, useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { decodingOf } from '../channels/kept-channels'
import { Avatar } from '../ui/avatar'
import { Spinner } from '../ui/controls'
import { Box } from '../ui/layers'

// #993 (contracts/993-share-channel-post.md §3 · ㉢): a channel's post for its subscribers only, as a card in a chat. Someone outside the channel sees the
// server's blurred picture with a lock and may ask to join right there; for a subscriber the same card shows the post. One this account sent stays as the
// friend sees it, without a button.

// The cards on screen, told to the main process, which listens to how this account stands with their channels (main/accounts/post-cards.ts).
interface Seen { accountUid: string; card: ShownPostCard; visible: boolean }
const seen = new Map<Element, Seen>(), observers = new Map<Element | null, IntersectionObserver>()
let timer: ReturnType<typeof setTimeout> | null = null
const told = new Map<string, string>()
function tell(): void {
  timer ??= setTimeout(() => {
    timer = null
    const accounts = new Map<string, ShownPostCard[]>([...told.keys()].map(uid => [uid, []]))
    for (const { accountUid, card, visible } of seen.values()) {
      if (!visible) continue
      const list = accounts.get(accountUid) ?? []
      accounts.set(accountUid, list)
      if (list.length < maxShownPostCards && !list.some(item => postCardKey(item) === postCardKey(card) && item.own === card.own)) list.push(card)
    }
    for (const [uid, cards] of accounts) {
      const now = JSON.stringify(cards)
      if ((told.get(uid) ?? '[]') === now) continue
      if (cards.length) told.set(uid, now); else told.delete(uid)
      void window.morse.showPostCards(uid, cards).catch(() => {})
    }
  }, 50)
}
// Asked for a screen ahead of being seen, so that a card scrolled to is whole already.
function show(element: Element, accountUid: string, card: ShownPostCard): () => void {
  const root = element.closest('.history-scroll'), observer = observers.get(root) ?? new IntersectionObserver(changes => {
    for (const change of changes) { const item = seen.get(change.target); if (item) item.visible = change.isIntersecting }
    tell()
  }, { root, rootMargin: '800px 0px' })
  observers.set(root, observer); seen.set(element, { accountUid, card, visible: false }); observer.observe(element)
  return () => {
    observer.unobserve(element); seen.delete(element); tell()
    if (![...seen.keys()].some(other => other.closest('.history-scroll') === root)) { observer.disconnect(); observers.delete(root) }
  }
}

const useCard = (card: PostCard): PostCardView | null => useDesktop(state => state?.postCards?.find(item => item.channelId === card.channelId && item.postId === card.postId) ?? null)

// The post itself: its channel, with the picture or video over it, as its address opens it. The channel's screen shows channels of this account's list
// alone, which has one just joined a moment later.
async function openPost(accountUid: string, card: PostCard): Promise<void> {
  const release = retainChannels(accountUid)
  try { await waitFor(() => desktop.value?.channels?.items.some(item => item.id === card.channelId) ? true : null, 5000) } catch { /* It opens all the same, and says what it finds. */ } finally { release() }
  if (desktop.value?.activeAccountUid === accountUid) controller.openChannel(card.channelId, card.postId, card.kind === 'image' || card.kind === 'video' ? 0 : null)
}

// Asking to join: a public channel lets one in at once, a private one asks its owner. What the server answers decides, not the card.
const joining = new Set<string>()
async function join(accountUid: string, card: PostCard, inPlace = false): Promise<void> {
  const key = `${accountUid}/${card.channelId}`
  if (joining.has(key)) return
  joining.add(key)
  const unknown = pressing(accountUid, card.channelId)
  try {
    const result = await trackWrite(window.morse.joinChannel(accountUid, card.channelId))
    if (result === 'joined' && inPlace) controller.toast(tr('구독했어요'))
    else if (result === 'pending') controller.toast(tr('구독 요청을 보냈어요'))
    else if (result === 'unconfirmed') { controller.toast(tr('구독 결과를 확인하고 있습니다. 잠시 후 채널 목록을 확인해 주세요.')); void unknown(joinOutcome(accountUid, card.channelId, false)) }
    else if (result === 'joined-discussion-full') controller.toast(tr('채널을 구독했어요. 토론방은 인원이 다 차서 들어갈 수 없어요.'))
  } catch (reason) { controller.toast(errorText(reason, tr('채널을 구독하지 못했습니다.')), 'error') }
  finally { joining.delete(key) }
}

const askLabel = (card: PostCard, standing: PostCardStanding): string => standing === 'requested' ? tr('요청함') : card.isPublic ? tr('구독') : tr('구독 요청', [], 'button')

// Pressing the blurred picture: what the channel is, and the same button. It closes by itself once this account is let in, and the post opens.
function JoinBox({ accountUid, card, close }: { accountUid: string; card: PostCard; close(): void }): ReactElement {
  const view = useCard(card), standing = view?.standing ?? 'unknown', [busy, setBusy] = useState(false)
  const done = useRef(false)
  useEffect(() => { if (standing === 'subscriber' && !done.current) { done.current = true; close(); void openPost(accountUid, card) } }, [standing])
  async function ask(): Promise<void> { setBusy(true); await join(accountUid, card); setBusy(false) }
  return <Box width={320} words="post-card-join-words" className="post-card-join">
    <Avatar name={card.channelName} url={view?.avatar?.status === 'ready' ? view.avatar.url : null} size={72} kind="channel" />
    <h2>{card.channelName}</h2>
    <small>{card.isPublic ? tr('공개 채널') : tr('비공개 채널')}</small>
    <p id="post-card-join-words">{tr('구독하면 이 게시물을 볼 수 있어요.')}{!card.isPublic && <><br />{tr('채널 소유자가 승인하면 열려요.')}</>}</p>
    <button type="button" className="button primary" data-autofocus disabled={busy || standing === 'requested' || standing === 'unknown'} onClick={() => { void ask() }}>{busy && <Spinner size={14} />}{askLabel(card, standing)}</button>
    <button type="button" className="button flat" onClick={close}>{tr('닫기')}</button>
  </Box>
}

const LockMark = (): ReactElement => <span className="post-card-lock"><svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
  <path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /><rect x="5" y="10.5" width="14" height="10" rx="2.6" fill="currentColor" /></svg></span>

// line: the message's own time, reading mark and pin, which stand at the end of the card's last line. The card keeps its size while the post is read: the
// picture's place has the blurred one's shape, and a post of words alone is written in the very place where the lock stood.
export function PostCardBody({ accountUid, card, own, line, disabled }: { accountUid: string; card: PostCard; own: boolean; line: ReactNode; disabled: boolean }): ReactElement {
  const element = useRef<HTMLDivElement>(null), view = useCard(card), [busy, setBusy] = useState(false)
  useEffect(() => element.current ? show(element.current, accountUid, { channelId: card.channelId, postId: card.postId, photo: card.photo, own }) : undefined, [accountUid, card.channelId, card.postId, card.photo, own])
  const standing = view?.standing ?? 'unknown', gone = view?.gone === true, open = !own && standing === 'subscriber' && !gone
  const picture = open ? view?.picture ?? null : null, held = picture?.status === 'held' && !picture.video, words = open ? view?.text ?? '' : ''
  const ratio = postCardRatio(card.blur), pictured = card.kind === 'image' || card.kind === 'video', blurred = inlineJpegSrc(card.blur)
  // Until the server has said how this account stands, the blurred picture is there alone: a subscriber is not shown a lock that goes at once.
  const locked = !gone && (own || standing === 'none' || standing === 'requested')
  const under = pictured && words ? words : locked && !card.isPublic ? tr('비공개 채널의 게시물이에요.') : ''
  const press = (): void => {
    if (gone) controller.toast(tr('게시물을 찾을 수 없어요'))
    else if (standing !== 'subscriber') controller.showLayer(close => <JoinBox accountUid={accountUid} card={card} close={close} />)
    else if (held) void window.morse.fetchChannelPicture(accountUid, 'card', { channelId: card.channelId, postId: card.postId, index: 0 }).catch(() => {})
    else void openPost(accountUid, card)
  }
  // #993 ④ (the three apps): pressed on the card, the card itself opens where it stands; only the popup goes on to the whole screen.
  async function ask(): Promise<void> { setBusy(true); await join(accountUid, card, true); setBusy(false) }
  const pressed = (run: () => void) => (event: MouseEvent): void => { event.stopPropagation(); run() }
  return <div className="post-card" ref={element}>
    <div className="post-card-head"><strong className="ellipsis">{card.channelName}</strong><small className="ellipsis">{postCardText()}</small></div>
    <button type="button" className={`post-card-picture${pictured ? '' : ' plain'}`} style={{ aspectRatio: String(!pictured ? 2 : ratio ? channelFeedAspect(ratio, 1) : 4 / 3) }} disabled={disabled}
      aria-label={gone ? tr('게시물을 찾을 수 없어요') : held ? tr('사진 내려받기') : locked && standing !== 'subscriber' ? tr('구독 후 볼 수 있어요') : tr('게시물 열기')} onClick={pressed(press)}>
      {blurred && <img className="blurred" src={blurred} alt="" draggable={false} />}
      {picture?.status === 'ready' && picture.url && <img src={picture.url} alt="" draggable={false} decoding={decodingOf(picture.url)} />}
      {gone ? <span className="post-card-hint">{tr('게시물을 찾을 수 없어요')}</span>
        : locked ? <><LockMark /><span className="post-card-hint">{tr('구독 후 볼 수 있어요')}</span></>
          : !open ? null : !pictured ? <span className="post-card-text">{card.kind === 'audio' && <Music size={16} aria-hidden />}{words}</span>
            : held ? <span className="media-download"><Download size={20} /></span> : card.kind === 'video' ? <span className="media-download"><Play size={20} fill="currentColor" /></span> : null}
    </button>
    <div className={`post-card-foot${under || line ? '' : ' none'}`}>{(under || line) && <><span className={pictured && words ? 'post-card-words' : 'post-card-note'}>{under}</span>{line}</>}</div>
    {!own && locked && <button type="button" className="post-card-join-button" disabled={disabled || busy || standing === 'requested'} onClick={pressed(() => { void ask() })}>{busy && <Spinner size={14} />}{askLabel(card, standing)}</button>}
  </div>
}
