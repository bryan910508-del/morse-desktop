import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fieldHeight } from '../history/field-height'
import { CornerLeftUp, Copy, Flag, Reply, Send, Smile, Trash2, X } from 'lucide-react'
import { showReportBox } from '../boxes/report-box'
import type { ChannelCommentItem } from '../../../shared/channel-comments'
import type { CommentDraftRecord, CommentReplyTarget } from '../../../shared/channel-comment-drafts'
import { composingKey } from '../../../shared/shortcuts'
import { useDesktop } from '../app/store'
import { useShortcut } from '../app/shortcuts'
import { typesIntoComposer } from '../../../shared/compose-reach'
import { channelContentProtected } from '../../../shared/copy-protection'
import { useShownConnection } from '../app/connection'
import { controller } from '../app/ui'
import { errorText, messageTime, positionTime, serviceDate } from '../app/format'
import { copyText } from '../app/clipboard'
import { draftFlushers } from '../app/drafts'
import { DraftWriter } from '../app/channel-drafts'
import { publishComment, queuedCommentText } from '../app/channel-publish'
import { Spinner } from '../ui/controls'
import { confirmBox } from '../ui/layers'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { arrangeComments } from './channel-comment-display'
import { onMessageText } from '../history/text-point'
import type { ChannelSurface } from './channel-media-viewer'
import { UserAvatar } from '../ui/user-avatar'
import { EmojiPanel } from '../history/entity-panel'
import { insertAtCaret } from '../../../shared/insert-text'
import { AvatarScope, PeerAvatar } from '../ui/avatar'
import { locale, tr } from '../../../shared/i18n'
import { commentCountFor, enqueueChannelOperation, nudgeComments, removedComments, useChannelOperations, useCommentNudges } from './channel-operations'
import { LinkedText } from '../history/linked-text'
import { SwipeBack, useSwipeBack } from '../history/use-swipe'

interface ReplySelection extends CommentReplyTarget { author: string }
// The field's limit, which the server holds a comment to.
const maxCommentText = 1000
interface ThreadPost { id: string; revision: string; commentCount: number | null }

function CommentComposer({ accountUid, channelId, postId, count, surface, reply, authorOf, onReply }: {
  // B373 S2: the post's count as the server has it, which this send moves by one until the server counts it.
  count: number | null
  accountUid: string; channelId: string; postId: string; surface: ChannelSurface; reply: ReplySelection | null; authorOf(id: string): string; onReply(value: ReplySelection | null): void
}) {
  const enterToSend = useDesktop(snapshot => snapshot?.preferences.enterToSend ?? true)
  const [text, setText] = useState(''), [loaded, setLoaded] = useState(false), [sending, setSending] = useState(false), [emojis, setEmojis] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const latest = useRef(''), dirty = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const stored = useRef<CommentReplyTarget | null>(null)
  const preview = surface === 'public-preview' ? { surface: 'public-preview' as const } : {}
  const writer = useMemo(() => new DraftWriter<CommentDraftRecord>(() => window.morse.readCommentDraft(accountUid, { channelId, postId }),
    (expected, revision) => window.morse.saveCommentDraft(accountUid, { channelId, postId, text: latest.current, expected, revision })), [accountUid, channelId, postId])
  const flush = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current)
    if (!dirty.current) return
    dirty.current = false
    try { await writer.save() } catch (error) { dirty.current = true; throw error }
  }, [writer])
  useEffect(() => {
    let alive = true
    void writer.load().then(record => {
      if (!alive) return
      stored.current = record.parent
      if (!dirty.current) { latest.current = record.text; setText(record.text) }
      if (record.parent) onReply({ ...record.parent, author: authorOf(record.parent.id) })
    }).catch(() => {}).finally(() => { if (alive) setLoaded(true) })
    draftFlushers.add(flush)
    return () => { alive = false; draftFlushers.delete(flush); void flush().catch(() => {}) }
  }, [writer, flush])
  // The reply target is part of the stored draft (selectCommentDraftParent).
  useEffect(() => {
    if (!loaded) return
    const next = reply ? { id: reply.id, revision: reply.revision } : null
    if (stored.current?.id === next?.id && stored.current?.revision === next?.revision) return
    stored.current = next
    void flush().catch(() => {})
    void writer.change((expected, revision) => window.morse.selectCommentDraftParent(accountUid, { ...preview, channelId, postId, expected, revision, parent: next }))
      .catch(reason => controller.toast(errorText(reason, tr('답글 대상을 저장하지 못했습니다.')), 'error'))
    field.current?.focus({ preventScroll: true })
  }, [loaded, reply?.id, reply?.revision])
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    // B286: measured on a copy, so the field never collapses to one line on the way (field-height.ts).
    const height = `${fieldHeight(element, 160)}px`
    if (element.style.height !== height) element.style.height = height
  }, [text])
  function change(next: string): void {
    latest.current = next; dirty.current = true; setText(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { void flush().catch(() => {}) }, 300)
  }
  // #81 ⓔ: an emoji from the panel at the caret, into the same stored draft as typing.
  function insertEmoji(emoji: string): void {
    const element = field.current
    const placed = insertAtCaret(latest.current, element?.selectionStart ?? latest.current.length, element?.selectionEnd ?? latest.current.length, emoji, maxCommentText)
    if (!placed) return
    change(placed.text)
    requestAnimationFrame(() => { const target = field.current; if (target) { target.focus(); target.setSelectionRange(placed.caret, placed.caret) } })
  }
  async function send(): Promise<void> {
    const content = latest.current
    if (sending || !loaded || !content.trim()) return
    setSending(true)
    clearTimeout(timer.current); dirty.current = false
    try {
      const saved = await writer.save()
      if (!saved.revision) throw new Error(tr('초안을 저장하지 못했습니다.'))
      latest.current = ''; setText('')
      const result = await publishComment(accountUid, { ...preview, channelId, postId, text: saved.text, draftRevision: saved.revision, parent: saved.parent })
      nudgeComments(accountUid, channelId, postId, count, 1)
      if (result === 'queued') controller.toast(queuedCommentText)
      const record = await writer.load()
      if (result === 'done' && record.parent) onReply(null)
    } catch (reason) {
      if (!latest.current) { latest.current = content; setText(content) }
      controller.toast(errorText(reason, tr('댓글을 등록하지 못했습니다.')), 'error')
      await writer.load().catch(() => {})
    } finally { setSending(false); field.current?.focus({ preventScroll: true }) }
  }
  // P2 gaps-9 ★3 (history_view_chat_section.cpp:4702-4731 handleCancelRequest): Esc cancels the chosen reply before the panel goes —
  // at 92, above the comments pane's «back» (channel-section.tsx, 90) and below the emoji panel's (95).
  useShortcut(92, command => {
    if (command !== 'back' || !reply) return false
    onReply(null); return true
  })
  return <div className="compose comment-compose">
    {reply && <div className="compose-bar"><Reply size={20} className="compose-bar-icon" /><div className="compose-bar-text"><strong>{tr('{0}에게 답글', [reply.author])}</strong></div>
      <button className="icon-button small" aria-label={tr('답글 취소')} disabled={sending} onClick={() => onReply(null)}><X size={18} /></button></div>}
    <div className="compose-row">
      <textarea ref={field} className="compose-field" rows={1} value={text} maxLength={maxCommentText} disabled={!loaded || sending} placeholder={tr('댓글 남기기')} aria-label={tr('댓글 작성')}
        onChange={event => change(event.target.value)} onBlur={() => { void flush().catch(() => {}) }}
        onKeyDown={event => {
          if (event.key !== 'Enter' || composingKey(event.nativeEvent)) return
          const modifier = event.metaKey || event.ctrlKey
          if (enterToSend ? !event.shiftKey && !modifier && !event.altKey : modifier) { event.preventDefault(); void send() }
        }} />
      <button type="button" className={`icon-button compose-entities${emojis ? ' active' : ''}`} data-entity-toggle aria-label={tr('이모지')} aria-expanded={emojis}
        disabled={!loaded || sending} onClick={() => setEmojis(value => !value)}><Smile size={22} /></button>
      {emojis && <EmojiPanel onEmoji={insertEmoji} onClose={() => setEmojis(false)} focusField={() => field.current?.focus()} />}
      <button className="compose-send" aria-label={tr('댓글 등록')} disabled={!loaded || sending || !text.trim()} onClick={() => { void send() }}>{sending ? <Spinner size={18} /> : <Send size={20} />}</button>
    </div>
  </div>
}

// Replies of one post with the reply composer; used by the channel column and the public preview.
// `copyProtected`: the comments of a channel that is not public are not copied (backlog #80, shared/copy-protection.ts).
export function CommentsThread({ accountUid, channelId, requestId, post, surface, copyProtected, onChannel }: { accountUid: string; channelId: string; requestId: string; post: ThreadPost; surface: ChannelSurface; copyProtected: boolean; onChannel?(): void }) {
  const [selectionId, setSelectionId] = useState<string | null>(null)
  const [reply, setReply] = useState<ReplySelection | null>(null)
  const postId = post.id, revision = post.revision
  useEffect(() => {
    const id = crypto.randomUUID()
    setSelectionId(id)
    const request = { selectionId: id, requestId, channelId, postId, revision }
    void (surface === 'public-preview' ? window.morse.openPublicPreviewComments(accountUid, request) : window.morse.openChannelComments(accountUid, request))
      .catch(reason => controller.toast(errorText(reason, tr('댓글을 불러오지 못했습니다.')), 'error'))
    return () => { void (surface === 'public-preview' ? window.morse.closePublicPreviewComments(accountUid, id) : window.morse.closeChannelComments(accountUid, id)).catch(() => {}) }
  }, [accountUid, channelId, postId, requestId, revision, surface])
  const snapshot = useDesktop(state => { const value = surface === 'public-preview' ? state?.channelPublicPreview?.comments : state?.channels?.posts?.comments; return value && value.selectionId === selectionId ? value : null })
  const last = useRef<ChannelCommentItem[] | null>(null)
  if (snapshot?.status === 'ready') last.current = snapshot.items
  // A pane with nothing to show yet says why when the connection is what it waits for (the chat list's «연결 대기 중»),
  // instead of a bare spinner; comments received earlier are shown meanwhile, with the same words above them.
  const connection = useShownConnection()
  const operations = useChannelOperations(accountUid, channelId)
  // A1 §3-5: the channel's owner or a canDeleteMessages admin deletes anyone's comment (the channel's own screen knows
  // this account's role); everyone their own.
  const moderates = useDesktop(state => surface !== 'public-preview' && state?.channels?.posts?.channelId === channelId && state.channels.posts.authoring?.moderates === true)
  const gone = useMemo(() => removedComments(operations, postId), [operations, postId])
  const shownItems = snapshot?.status === 'ready' ? snapshot.items : last.current
  const items = useMemo(() => shownItems && gone.size ? shownItems.filter(item => !gone.has(item.id)) : shownItems, [shownItems, gone])
  const rows = useMemo(() => arrangeComments(items ?? [], 'threads').rows, [items])
  const authorOf = (id: string): string => items?.find(item => item.id === id)?.authorName ?? tr('원댓글')

  // B266: a comment's author opens as a person, as a discussion member does in tdesktop (fromLink). #447: the channel's
  // owner is the channel here, and opens it — its information, as the room's header does; a preview goes back to its channel.
  const openAuthor = (item: ChannelCommentItem): void => {
    if (!item.channel) controller.openPersonInfo(item.authorId, item.authorName)
    else if (surface === 'public-preview') onChannel?.()
    else controller.openChannelInfo(channelId)
  }
  function replyTo(item: ChannelCommentItem): void {
    if (item.parent !== 'none' && item.parent !== 'present') return
    const root = item.parent === 'none' ? item : items?.find(candidate => candidate.id === item.parentId && candidate.parent === 'none')
    if (!root) { controller.toast(tr('원댓글을 찾을 수 없습니다.')); return }
    setReply({ id: root.id, revision: root.revision, author: item.authorName })
  }
  // Telegram takes a deleted comment off at once; the device queue deletes it on the server (channel-operations.ts).
  async function remove(item: ChannelCommentItem): Promise<void> {
    if (!await confirmBox({ title: tr('댓글 삭제'), text: tr('이 댓글을 삭제할까요?'), confirm: tr('삭제'), danger: true })) return
    nudgeComments(accountUid, channelId, postId, post.commentCount, -1)
    void enqueueChannelOperation(accountUid, { kind: 'comment-delete', id: crypto.randomUUID(), channelId, postId, commentId: item.id })
  }
  const openMenu = (item: ChannelCommentItem, point: { x: number; y: number }): void => {
    const removable = item.own || moderates
    popupMenu.open(point, [
      item.parent === 'none' || item.parent === 'present' ? { label: tr('답글'), icon: <Reply size={18} />, onSelect: () => replyTo(item) } : null,
      !copyProtected && item.text ? { label: tr('텍스트 복사'), icon: <Copy size={18} />, onSelect: () => { const copied = copyText(item.text); controller.toast(copied ? tr('텍스트를 복사했습니다.') : tr('텍스트를 복사하지 못했습니다.'), copied ? 'default' : 'error') } } : null,
      // A10 §3-1: a comment is reported as itself (type comment, its channel and post).
      !item.own ? { label: tr('신고'), icon: <Flag size={18} />, danger: true, onSelect: () => showReportBox(accountUid, { type: 'comment', targetId: item.id, channelId, postId }, tr('댓글 신고')) } : null,
      removable ? 'separator' : null,
      removable ? { label: tr('삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void remove(item) } } : null
    ])
  }

  const waiting = snapshot?.waiting === true || (!items && (!snapshot || snapshot.status === 'loading') && connection !== 'ready')
  return <>
    <div className="channel-comments-list" data-copy-protected={copyProtected || undefined} tabIndex={-1}
      onKeyDown={event => { if (typesIntoComposer(event.nativeEvent, event.target as Element)) event.currentTarget.parentElement?.querySelector<HTMLTextAreaElement>('.comment-compose textarea')?.focus() }}>
      {items && waiting && <p className="channel-comments-waiting" role="status">{tr('연결 대기 중')}</p>}
      {!items ? <div className="empty-state">{snapshot && snapshot.status !== 'loading' ? snapshot.message || tr('댓글을 불러오지 못했습니다.')
        : waiting ? <><Spinner size={22} /><strong>{tr('연결 대기 중')}</strong><span>{tr('연결되면 댓글을 불러옵니다.')}</span></> : <Spinner size={22} />}</div>
        : !rows.length ? <div className="empty-state">{tr('아직 댓글이 없습니다. 첫 댓글을 남겨 보세요.')}</div>
          : rows.map(({ item, depth }) => {
            const time = positionTime(item.position), size = depth ? 28 : 34
            const photo = item.channel ? <PeerAvatar id={channelId} name={item.authorName} image={item.photo} size={size} kind="channel" surface="channels" />
              : <UserAvatar uid={item.authorId} name={item.authorName} size={size} image={item.photo} />
            return <div key={item.id} className={`channel-comment${depth ? ' reply' : ''}`} onContextMenu={event => { event.preventDefault(); openMenu(item, pointFor(event, event.currentTarget)) }}
              onDoubleClick={event => { if (!onMessageText(event.target, event.clientX, event.clientY)) { window.getSelection()?.removeAllRanges(); replyTo(item) } }}>
              {/* B266: a comment's author opens as a person, as a discussion member does in tdesktop (fromLink). */}
              {item.own ? photo
                : <button type="button" className="channel-comment-author-photo" aria-label={item.authorName} onClick={() => openAuthor(item)}>{photo}</button>}
              <div className="channel-comment-body">
                <div className="channel-comment-head">{item.own ? <strong className="ellipsis">{item.authorName}</strong>
                  : <button type="button" className="channel-comment-author ellipsis" onClick={() => openAuthor(item)}>{item.authorName}</button>}{item.own && <span className="channel-comment-own">{tr('나')}</span>}
                  {time !== null && <time dateTime={new Date(time).toISOString()} title={serviceDate(time)}>{messageTime(time)}</time>}</div>
                {depth === 0 && item.parent !== 'none' && item.parentAuthorName && <span className="channel-comment-parent">{tr('{0}에게 답글', [item.parentAuthorName])}</span>}
                <p className="channel-comment-text selectable"><LinkedText accountUid={accountUid} text={item.text} /></p>
                {(item.parent === 'none' || item.parent === 'present') && <button type="button" className="channel-comment-reply" onClick={() => replyTo(item)}>{tr('답글')}</button>}
              </div>
            </div>
          })}
    </div>
    <CommentComposer accountUid={accountUid} channelId={channelId} postId={postId} count={post.commentCount} surface={surface} reply={reply} authorOf={authorOf} onReply={setReply} />
  </>
}

// Replies section for one channel post, shown in the third column.
// P2 gaps-19 ★13 (history_view_message.cpp:2485 · :5937-5945 «View original»): the post's row in the channel's feed, when that feed is beside
// the panel — the channel screen is opened from three places and is not always there.
const postRow = (channelId: string, postId: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`.channel-cards .channel-post-row[data-channel-id="${CSS.escape(channelId)}"][data-post-id="${CSS.escape(postId)}"]`)
export function ChannelCommentsPanel({ accountUid, channelId, postId }: { accountUid: string; channelId: string; postId: string }) {
  const posts = useDesktop(state => { const value = state?.channels?.posts; return value?.channelId === channelId && value.status === 'ready' ? value : null })
  // The channel's posts are being read again (the channel list came back): the post is not «not found» meanwhile.
  const reading = useDesktop(state => { const value = state?.channels?.posts; return value?.channelId === channelId && value.status === 'loading' })
  const post = posts?.posts.find(item => item.id === postId) ?? null
  const copyProtected = useDesktop(state => channelContentProtected(state?.channels?.items.find(item => item.id === channelId)?.type))
  useCommentNudges()
  const total = commentCountFor(accountUid, channelId, postId, post?.commentCount ?? null) ?? 0
  const [inFeed, setInFeed] = useState(false)
  useEffect(() => { setInFeed(Boolean(post && postRow(channelId, postId))) }, [channelId, postId, post, posts])
  const panel = useRef<HTMLElement>(null), swipe = useSwipeBack(panel, () => controller.setRight(null))
  return <section ref={panel} className="side-panel channel-comments-panel" aria-label={tr('댓글')} data-copy-protected={copyProtected || undefined}>
    <SwipeBack frames={swipe} />
    <header className="top-bar">
      <strong className="side-title">{tr('댓글{0}', [total ? ` ${total.toLocaleString(locale())}` : ''])}</strong>
      {inFeed && <button className="icon-button" aria-label={tr('게시물로 이동')} title={tr('게시물로 이동')}
        onClick={() => postRow(channelId, postId)?.scrollIntoView({ block: 'center', behavior: 'smooth' })}><CornerLeftUp size={20} /></button>}
      <button className="icon-button" aria-label={tr('댓글 닫기')} onClick={() => controller.setRight(null)}><X size={20} /></button>
    </header>
    {!post || !posts ? <div className="empty-state">{reading ? <Spinner size={22} /> : tr('게시물을 찾을 수 없습니다.')}</div> : <>
      {post.text && <p className="channel-comments-post"><LinkedText accountUid={accountUid} text={post.text} /></p>}
      <AvatarScope accountUid={accountUid} enabled surface="channels"><CommentsThread accountUid={accountUid} channelId={channelId} requestId={posts.requestId} post={post} surface="channel" copyProtected={copyProtected} /></AvatarScope>
    </>}
  </section>
}
