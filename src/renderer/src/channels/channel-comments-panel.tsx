import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fieldHeight } from '../history/field-height'
import { CircleAlert, CornerLeftUp, Copy, Flag, Reply, RotateCcw, Send, Smile, Trash2, X } from 'lucide-react'
import { showReportBox } from '../boxes/report-box'
import type { ChannelCommentItem } from '../../../shared/channel-comments'
import type { CommentDraftRecord, CommentReplyTarget } from '../../../shared/channel-comment-drafts'
import { composingKey } from '../../../shared/shortcuts'
import { desktop, useDesktop } from '../app/store'
import { useShortcut } from '../app/shortcuts'
import { typesIntoComposer } from '../../../shared/compose-reach'
import { channelContentProtected } from '../../../shared/copy-protection'
import { useShownConnection } from '../app/connection'
import { controller } from '../app/ui'
import { errorText, messageTime, positionTime, serviceDate } from '../app/format'
import { copyText } from '../app/clipboard'
import { clearedFields, draftFlushers } from '../app/drafts'
import { DraftWriter } from '../app/channel-drafts'
import { sendComment } from '../app/channel-publish'
import { ReadFailed, Spinner } from '../ui/controls'
import { SendingClock } from '../ui/sending-clock'
import { confirmBox } from '../ui/layers'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { arrangeComments } from './channel-comment-display'
import { MoreButton, onCommentBlank } from './post-press'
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

function CommentComposer({ accountUid, channelId, postId, count, surface, reply, authorOf, onReply, onSent }: {
  // B373 S2: the post's count as the server has it, which this send moves by one until the server counts it.
  count: number | null
  accountUid: string; channelId: string; postId: string; surface: ChannelSurface; reply: ReplySelection | null; authorOf(id: string): string; onReply(value: ReplySelection | null): void
  // P2 gaps-74 C4: a comment went (or was queued) — the list goes to its end (finishSending → showAtEnd).
  onSent(): void
}) {
  const enterToSend = useDesktop(snapshot => snapshot?.preferences.enterToSend ?? true)
  const [text, setText] = useState(''), [loaded, setLoaded] = useState(false), [emojis, setEmojis] = useState(false)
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
    const empty = (): void => { clearTimeout(timer.current); dirty.current = false; latest.current = ''; stored.current = null; setText(''); onReply(null) }
    draftFlushers.add(flush); clearedFields.add(empty)
    return () => { alive = false; draftFlushers.delete(flush); clearedFields.delete(empty); void flush().catch(() => {}) }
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
  // #363: the comment goes to the device's queue and the field is free at once, as in a chat: the next words are typed, and sent, while it is on its way.
  function send(): void {
    const content = latest.current, target = reply
    if (!loaded || !content.trim()) return
    clearTimeout(timer.current); dirty.current = false
    latest.current = ''; setText(''); stored.current = null; onReply(null)
    void writer.hand((expected, revision) => window.morse.saveCommentDraft(accountUid, { channelId, postId, text: content, expected, revision }), async saved => {
      if (!saved.revision) throw new Error(tr('초안을 저장하지 못했습니다.'))
      await sendComment(accountUid, { ...preview, channelId, postId, text: saved.text, draftRevision: saved.revision, parent: saved.parent })
    }).catch(reason => {
      // The device did not take it: its words are in the field again, before any typed since — also when the two are too long for one comment;
      // the person cuts them, and is told when they are sent as they are.
      change(latest.current ? `${content}\n${latest.current}` : content)
      if (target && !stored.current) onReply(target)
      nudgeComments(accountUid, channelId, postId, count, -1)
      controller.toast(errorText(reason, tr('댓글을 등록하지 못했습니다.')), 'error')
    })
    nudgeComments(accountUid, channelId, postId, count, 1)
    onSent()
    field.current?.focus({ preventScroll: true })
  }
  // One the server refused gives its words back to an empty field, with the comment it answered (iOS ChannelCommentsView.swift:345-351). With
  // other words there already, it stays in the list as not sent.
  const refused = useDesktop(state => state?.commentCreation?.items.find(item => item.state === 'rejected' && item.channelId === channelId && item.postId === postId)?.id ?? null)
  const offered = useRef(new Set<string>())
  useEffect(() => {
    const item = refused && loaded && !offered.current.has(refused) ? desktop.value?.commentCreation?.items.find(value => value.id === refused) : null
    if (!item) return
    offered.current.add(item.id)
    if (latest.current || stored.current) return
    change(item.text)
    if (item.parent) onReply({ ...item.parent, author: authorOf(item.parent.id) })
    void flush().then(() => window.morse.commentCreationAction(accountUid, { id: item.id, action: 'dismiss' })).catch(() => {})
  }, [loaded, refused])
  // P2 gaps-9 ★3 (history_view_chat_section.cpp:4702-4731 handleCancelRequest): Esc cancels the chosen reply before the panel goes —
  // at 92, above the comments pane's «back» (channel-section.tsx, 90) and below the emoji panel's (95).
  useShortcut(92, command => {
    if (command !== 'back' || !reply) return false
    onReply(null); return true
  })
  return <div className="compose comment-compose">
    {reply && <div className="compose-bar"><Reply size={20} className="compose-bar-icon" /><div className="compose-bar-text"><strong>{tr('{0}에게 답글', [reply.author])}</strong></div>
      <button className="icon-button small" aria-label={tr('답글 취소')} onClick={() => onReply(null)}><X size={18} /></button></div>}
    <div className="compose-row">
      <textarea ref={field} className="compose-field" rows={1} value={text} maxLength={maxCommentText} disabled={!loaded} placeholder={tr('댓글 남기기')} aria-label={tr('댓글 작성')}
        onChange={event => change(event.target.value)} onBlur={() => { void flush().catch(() => {}) }}
        onKeyDown={event => {
          if (event.key !== 'Enter' || composingKey(event.nativeEvent)) return
          const modifier = event.metaKey || event.ctrlKey
          if (enterToSend ? !event.shiftKey && !modifier && !event.altKey : modifier) { event.preventDefault(); send() }
        }} />
      <button type="button" className={`icon-button compose-entities${emojis ? ' active' : ''}`} data-entity-toggle aria-label={tr('이모지')} aria-expanded={emojis}
        disabled={!loaded} onClick={() => setEmojis(value => !value)}><Smile size={22} /></button>
      {emojis && <EmojiPanel onEmoji={insertEmoji} onClose={() => setEmojis(false)} focusField={() => field.current?.focus()} />}
      <button className="compose-send" aria-label={tr('댓글 등록')} disabled={!loaded || !text.trim()} onClick={send}><Send size={20} /></button>
    </div>
  </div>
}

// Replies of one post with the reply composer; used by the channel column and the public preview.
// `copyProtected`: the comments of a channel that is not public are not copied (backlog #80, shared/copy-protection.ts).
export function CommentsThread({ accountUid, channelId, requestId, post, surface, copyProtected, onChannel }: { accountUid: string; channelId: string; requestId: string; post: ThreadPost; surface: ChannelSurface; copyProtected: boolean; onChannel?(): void }) {
  const [selectionId, setSelectionId] = useState<string | null>(null)
  const [reply, setReply] = useState<ReplySelection | null>(null)
  const [paging, setPaging] = useState(false), [asked, setAsked] = useState(0)
  const postId = post.id, revision = post.revision
  useEffect(() => {
    const id = crypto.randomUUID()
    setSelectionId(id)
    const request = { selectionId: id, requestId, channelId, postId, revision }
    void (surface === 'public-preview' ? window.morse.openPublicPreviewComments(accountUid, request) : window.morse.openChannelComments(accountUid, request))
      .catch(reason => controller.toast(errorText(reason, tr('댓글을 불러오지 못했습니다.')), 'error'))
    return () => { void (surface === 'public-preview' ? window.morse.closePublicPreviewComments(accountUid, id) : window.morse.closeChannelComments(accountUid, id)).catch(() => {}) }
  }, [accountUid, channelId, postId, requestId, revision, surface, asked])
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
  // #363: none received yet — this account's own, written meanwhile, are there already.
  const early = snapshot?.status === 'loading' && !last.current ? snapshot.items : null
  const shownItems = snapshot?.status === 'ready' ? snapshot.items : last.current ?? early
  const items = useMemo(() => { const left = shownItems && gone.size ? shownItems.filter(item => !gone.has(item.id)) : shownItems; return early && !left?.length ? null : left }, [shownItems, gone, early])
  const rows = useMemo(() => arrangeComments(items ?? [], 'threads').rows, [items])
  // P2 gaps-74 C4 (history_view_chat_section.cpp:3770-3775 showAtEnd; iOS ChannelCommentsView.swift:270-273): after a send the
  // list goes to its end, and the comment arriving there is followed; a list read at its end follows new comments too. The
  // place it opens at is kept. Gone up to read, there is nothing left to follow; and a page «더 보기» brings goes under what is read.
  const list = useRef<HTMLDivElement>(null)
  const follow = useRef(false), atEnd = useRef(false), shown = useRef<number | null>(null)
  useLayoutEffect(() => {
    const element = list.current, before = shown.current
    shown.current = rows.length
    if (!element || before === null || rows.length <= before || !(follow.current || atEnd.current)) return
    follow.current = false
    element.scrollTop = element.scrollHeight
  }, [rows.length])
  const authorOf = (id: string): string => items?.find(item => item.id === id)?.authorName ?? tr('원댓글')

  // B266: a comment's author opens as a person, as a discussion member does in tdesktop (fromLink). #447: the channel's
  // owner is the channel here, and opens it — its information, as the room's header does; a preview goes back to its channel.
  const openAuthor = (item: ChannelCommentItem): void => {
    if (!item.channel) controller.openPersonInfo(item.authorId, item.authorName)
    else if (surface === 'public-preview') onChannel?.()
    else controller.openChannelInfo(channelId)
  }
  // Decide-76 C5 (data_replies_list.cpp:584-601): the comments after the first 100, a page at a time.
  async function more(): Promise<void> {
    if (paging || !selectionId) return
    setPaging(true); atEnd.current = false; follow.current = false
    try { await (surface === 'public-preview' ? window.morse.morePublicPreviewComments(accountUid, selectionId) : window.morse.moreChannelComments(accountUid, selectionId)) }
    catch (reason) { controller.toast(errorText(reason, tr('댓글을 불러오지 못했습니다.')), 'error') }
    finally { setPaging(false) }
  }
  function replyTo(item: ChannelCommentItem): void {
    if (item.waiting || (item.parent !== 'none' && item.parent !== 'present')) return
    const root = item.parent === 'none' ? item : items?.find(candidate => candidate.id === item.parentId && candidate.parent === 'none')
    if (!root) { controller.toast(tr('원댓글을 찾을 수 없습니다.')); return }
    setReply({ id: root.id, revision: root.revision, author: item.authorName })
  }
  // Telegram takes a deleted comment off at once; the device queue deletes it on the server (channel-operations.ts).
  async function remove(item: ChannelCommentItem): Promise<void> {
    if (!await confirmBox({ title: tr('댓글 삭제'), text: tr('이 댓글을 삭제할까요?'), confirm: tr('삭제'), danger: true })) return
    // #363: one still on its way, or refused, is let go here; the device sees to it that it is not on the server either. It is in the number only
    // while its own +1 is.
    const waits = desktop.value?.commentCreation?.items.some(waiting => waiting.id === item.id) === true
    if (!waits || commentCountFor(accountUid, channelId, postId, post.commentCount) !== post.commentCount) nudgeComments(accountUid, channelId, postId, post.commentCount, -1)
    if (waits) { void window.morse.commentCreationAction(accountUid, { id: item.id, action: 'dismiss' }).catch(failed); return }
    void enqueueChannelOperation(accountUid, { kind: 'comment-delete', id: crypto.randomUUID(), channelId, postId, commentId: item.id })
  }
  const failed = (reason: unknown): void => controller.toast(errorText(reason, tr('변경을 시작하지 못했습니다.')), 'error')
  const openMenu = (item: ChannelCommentItem, point: { x: number; y: number }): void => {
    const removable = item.own || moderates, answers = !item.waiting && (item.parent === 'none' || item.parent === 'present'), refused = item.waiting === 'rejected'
    popupMenu.open(point, [
      // #927: the phones' order — copy, reply, delete, report.
      !copyProtected && item.text ? { label: tr('텍스트 복사'), icon: <Copy size={18} />, onSelect: () => { const copied = copyText(item.text); controller.toast(copied ? tr('텍스트를 복사했습니다.') : tr('텍스트를 복사하지 못했습니다.'), copied ? 'default' : 'error') } } : null,
      answers ? { label: tr('답글'), icon: <Reply size={18} />, onSelect: () => replyTo(item) } : null,
      refused ? { label: tr('다시 보내기'), icon: <RotateCcw size={18} />, onSelect: () => { void window.morse.commentCreationAction(accountUid, { id: item.id, action: 'retry' }).catch(failed) } } : null,
      (!copyProtected && item.text) || answers || refused ? 'separator' : null,
      removable ? { label: tr('삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void remove(item) } } : null,
      // A10 §3-1: a comment is reported as itself (type comment, its channel and post).
      !item.own ? { label: tr('신고'), icon: <Flag size={18} />, danger: true, onSelect: () => showReportBox(accountUid, { type: 'comment', targetId: item.id, channelId, postId }, tr('댓글 신고')) } : null
    ])
  }

  const waiting = snapshot?.waiting === true || ((!items || early !== null) && (!snapshot || snapshot.status === 'loading') && connection !== 'ready')
  return <>
    <div className="channel-comments-list" data-copy-protected={copyProtected || undefined} tabIndex={-1} ref={list}
      onScroll={event => { const element = event.currentTarget; atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < 8; if (!atEnd.current) follow.current = false }}
      onKeyDown={event => { if (typesIntoComposer(event.nativeEvent, event.target as Element)) event.currentTarget.parentElement?.querySelector<HTMLTextAreaElement>('.comment-compose textarea')?.focus() }}>
      {items && waiting && <p className="channel-comments-waiting" role="status">{tr('연결 대기 중')}</p>}
      {items && early && !waiting && <p className="channel-comments-waiting" role="status"><Spinner size={16} /></p>}
      {!items && snapshot?.status === 'error' ? <ReadFailed text={snapshot.message || tr('댓글을 불러오지 못했습니다.')} again={() => setAsked(count => count + 1)} />
        : !items ? <div className="empty-state">{snapshot && snapshot.status !== 'loading' ? snapshot.message || tr('댓글을 불러오지 못했습니다.')
        : waiting ? <><Spinner size={22} /><strong>{tr('연결 대기 중')}</strong><span>{tr('연결되면 댓글을 불러옵니다.')}</span></> : <Spinner size={22} />}</div>
        : !rows.length ? <div className="empty-state">{tr('아직 댓글이 없습니다. 첫 댓글을 남겨 보세요.')}</div>
          : rows.map(({ item, depth }) => {
            const time = positionTime(item.position), size = depth ? 28 : 34
            const photo = item.channel ? <PeerAvatar id={channelId} name={item.authorName} image={item.photo} size={size} kind="channel" surface="channels" />
              : <UserAvatar uid={item.authorId} name={item.authorName} size={size} image={item.photo} />
            return <div key={item.id} className={`channel-comment${depth ? ' reply' : ''}`} onContextMenu={event => { event.preventDefault(); openMenu(item, pointFor(event, event.currentTarget)) }}
              onDoubleClick={event => { if (onCommentBlank(event.target, event.clientX, event.clientY)) { window.getSelection()?.removeAllRanges(); replyTo(item) } }}>
              {/* B266: a comment's author opens as a person, as a discussion member does in tdesktop (fromLink). */}
              {item.own ? photo
                : <button type="button" className="channel-comment-author-photo" aria-label={item.authorName} onClick={() => openAuthor(item)}>{photo}</button>}
              <div className="channel-comment-body">
                <div className="channel-comment-head">{item.own ? <strong className="ellipsis">{item.authorName}</strong>
                  : <button type="button" className="channel-comment-author ellipsis" onClick={() => openAuthor(item)}>{item.authorName}</button>}{item.own && <span className="channel-comment-own">{tr('나')}</span>}
                  {item.waiting === 'rejected' ? <CircleAlert size={14} className="channel-comment-failed" aria-label={tr('전송 실패')} />
                    : item.waiting ? <SendingClock size={13} label={tr('보내는 중')} className="channel-comment-clock" />
                      : time !== null && <time dateTime={new Date(time).toISOString()} title={serviceDate(time)}>{messageTime(time)}</time>}</div>
                {depth === 0 && item.parent !== 'none' && item.parentAuthorName && <span className="channel-comment-parent">{tr('{0}에게 답글', [item.parentAuthorName])}</span>}
                <p className="channel-comment-text selectable"><LinkedText accountUid={accountUid} text={item.text} /></p>
                {!item.waiting && (item.parent === 'none' || item.parent === 'present') && <button type="button" className="channel-comment-reply" onClick={() => replyTo(item)}>{tr('답글')}</button>}
              </div>
              <MoreButton onMenu={point => openMenu(item, point)} />
            </div>
          })}
      {snapshot?.status === 'ready' && snapshot.more && <div className="notes-more"><button className="button flat" disabled={paging} onClick={() => { void more() }}>{paging && <Spinner size={14} />}{tr('더 보기')}</button></div>}
    </div>
    <CommentComposer accountUid={accountUid} channelId={channelId} postId={postId} count={post.commentCount} surface={surface} reply={reply} authorOf={authorOf} onReply={setReply}
      onSent={() => { follow.current = true; const element = list.current; if (element) element.scrollTop = element.scrollHeight }} />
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
        onClick={() => { postRow(channelId, postId)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); controller.uncover() }}><CornerLeftUp size={20} /></button>}
      <button className="icon-button" aria-label={tr('댓글 닫기')} onClick={() => controller.setRight(null)}><X size={20} /></button>
    </header>
    {!post || !posts ? <div className="empty-state">{reading ? <Spinner size={22} /> : tr('게시물을 찾을 수 없습니다.')}</div> : <>
      {post.text && <p className="channel-comments-post"><LinkedText accountUid={accountUid} text={post.text} /></p>}
      <AvatarScope accountUid={accountUid} enabled surface="channels"><CommentsThread accountUid={accountUid} channelId={channelId} requestId={posts.requestId} post={post} surface="channel" copyProtected={copyProtected} /></AvatarScope>
    </>}
  </section>
}
