import { useEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronUp, List, Search, X } from 'lucide-react'
import type { SearchSnapshot } from '../../../shared/search'
import { positionMilliseconds } from '../../../shared/model'
import { searchQuery } from '../../../shared/search'
import { controller } from '../app/ui'
import { dialogById, useDesktop, useDesktopEvent } from '../app/store'
import { UserAvatar } from '../ui/user-avatar'
import { dialogTime, errorText } from '../app/format'
import { Spinner } from '../ui/controls'
import { tr } from '../../../shared/i18n'
import { messageKindLabel } from '../../../shared/message-kinds'
import { autoSearchDelay, searchCounter, searchStep, searchStepKey } from './search-steps'
import { showDateJumpBox } from './date-jump-box'
import { highlightParts } from '../../../shared/search-highlight'
import { topDate } from './top-date'
import { inquiryQueueChatId } from '../../../shared/channel-inquiries'
import { showFound } from './found-words'

// Where a room's search goes: a chat's, or an open inquiry room's (review 14:4x — the same panel and the same search,
// over that room's messages). `pushed` is the search's latest snapshot as main sends it.
interface SearchSource {
  search(id: string, text: string): Promise<SearchSnapshot>
  more(id: string): Promise<SearchSnapshot>
  jump(id: string, messageId: string): Promise<unknown>
  close(id: string): Promise<void>
}

// Search in chat: results listed beside the history; selecting jumps there.
export function ChatSearchPanel({ accountUid, chatId }: { accountUid: string; chatId: string }) {
  const [pushed, setPushed] = useState<SearchSnapshot | null>(null)
  // P2 gaps-11 #13: the results' pictures follow the history's rule — a discussion room shows only what the room carries.
  const roomOnly = useDesktop(state => Boolean(dialogById(state, chatId)?.discussion))
  useDesktopEvent(event => { if (event.type === 'search-changed' && event.accountUid === accountUid && event.chatId === chatId) setPushed(event.search) })
  const source: SearchSource = {
    search: (id, text) => window.morse.searchMessages(accountUid, chatId, id, text), more: id => window.morse.moreSearch(accountUid, chatId, id),
    jump: (id, messageId) => window.morse.jumpSearch(accountUid, chatId, id, messageId), close: id => window.morse.closeSearch(accountUid, chatId, id) }
  return <SearchPanel accountUid={accountUid} roomId={chatId} room={`${accountUid}:${chatId}`} source={source} pushed={pushed} faces={{ roomOnly }} dateJump={() => showDateJumpBox(accountUid, chatId, topDate(accountUid, chatId) ?? Date.now())} />
}

// Review 14:4x (the user's decision: results, not a filtered list; a result opens its message): the open inquiry room's
// search, beside the room as a chat's is — tdesktop gives a channel's direct-message sublist the chat's own search
// (history_view_chat_section.cpp:6174-6206). A result opens the room at that message, read around it when the room's
// window does not hold it.
export function InquirySearchPanel({ accountUid, inquiryId }: { accountUid: string; inquiryId: string }) {
  const thread = useDesktop(state => { const value = state?.channelInquiries?.thread; return value?.inquiryId === inquiryId ? value : null })
  const requestId = thread?.requestId ?? null, pushed = thread?.search ?? null
  const request = (): { requestId: string; inquiryId: string } => {
    if (!requestId) throw new Error(tr('문의를 다시 열어 주세요.'))
    return { requestId, inquiryId }
  }
  const source: SearchSource = {
    search: async (id, text) => window.morse.searchInquiry(accountUid, request(), id, text), more: async id => window.morse.moreInquirySearch(accountUid, request(), id),
    jump: async (id, messageId) => window.morse.jumpInquirySearch(accountUid, request(), id, messageId),
    close: async id => { if (requestId) await window.morse.closeInquirySearch(accountUid, { requestId, inquiryId }, id) } }
  return <SearchPanel accountUid={accountUid} roomId={inquiryQueueChatId(inquiryId)} room={`${accountUid}:${inquiryId}:${requestId ?? ''}`} source={source} pushed={pushed} />
}

// dateJump: the chat's calendar (P2 gaps-11 #12); an inquiry room has none.
// faces: each result shows its sender's picture (P2 gaps-11 #13, a chat's search); an inquiry's search has none.
// accountUid, roomId: where the results' bubbles stand (found-words.ts).
function SearchPanel({ accountUid, roomId, room, source, pushed, dateJump, faces }: { accountUid: string; roomId: string; room: string; source: SearchSource; pushed: SearchSnapshot | null; dateJump?(): void; faces?: { roomOnly: boolean } }) {
  const [query, setQuery] = useState('')
  const [value, setValue] = useState<SearchSnapshot | null>(null)
  const [error, setError] = useState('')
  const [jumping, setJumping] = useState<string | null>(null)
  // ⑤ (tdesktop BottomBar _current): the result now shown, 1-based; 0 before one is gone to.
  const [current, setCurrent] = useState(0)
  // Without a column of its own the panel lies over the room (main-window.tsx third-layer): gone to a result, a step or a date, the list is put away and
  // only the field, its buttons and the count stay, so the message can be seen (hideList, history_view_compose_search.cpp:1041 · :1065 · :1156). The
  // count or the field brings the list back (showListRequests :1086-1093). In a column nothing is folded: info.css looks at the layer alone.
  const section = useRef<HTMLElement>(null), [folded, setFolded] = useState(false)
  const fold = (): void => { if (section.current?.closest('.third-layer')) { setFolded(true); input.current?.focus() } }
  const platform = useDesktop(snapshot => snapshot?.platform ?? 'unsupported')
  const active = useRef<string | null>(null), revision = useRef(-1), input = useRef<HTMLInputElement>(null)
  // The words last searched (typing them again does not search again), whether the field was typed in, and a step
  // waiting for the search to find further back.
  const searched = useRef(''), typed = useRef(false), waiting = useRef(0)
  const sourceNow = useRef(source); sourceNow.current = source
  const apply = (next: SearchSnapshot): void => { if (next.id === active.current && next.revision > revision.current) { revision.current = next.revision; setValue(next) } }
  useEffect(() => { if (pushed) apply(pushed) }, [pushed])
  const cancel = (): void => {
    const id = active.current; active.current = null; revision.current = -1
    if (id) void sourceNow.current.close(id).catch(() => {})
  }
  useEffect(() => { input.current?.focus(); return cancel }, [room])
  async function start(): Promise<void> {
    let text: string
    try { text = searchQuery(query) } catch { return }
    cancel(); setError(''); setCurrent(0); setFolded(false); waiting.current = 0; searched.current = text
    const id = crypto.randomUUID(); active.current = id
    setValue({ id, query: text, revision: -1, status: 'loading', hits: [], scanned: 0, hasMore: true, limited: false, message: '' })
    try { apply(await source.search(id, text)) }
    catch (reason) { if (active.current === id) { setValue(null); setError(errorText(reason, tr('검색하지 못했습니다.'))) } }
  }
  async function more(): Promise<void> {
    const id = active.current
    if (!id || value?.status !== 'ready') return
    setValue(current => current && { ...current, status: 'loading' })
    try { apply(await source.more(id)) }
    catch (reason) { if (active.current === id) setError(errorText(reason, tr('검색을 이어가지 못했습니다.'))) }
  }
  async function jump(messageId: string): Promise<void> {
    const id = active.current
    if (!id || jumping) return
    setJumping(messageId)
    try { await source.jump(id, messageId) }
    catch (reason) { controller.toast(errorText(reason, tr('메시지로 이동하지 못했습니다.')), 'error') }
    finally { setJumping(null) }
  }
  // #342: the bubbles found mark what was searched, until the search changes or closes.
  const found = value?.hits.map(hit => hit.id).join('\n') ?? '', words = value?.query ?? ''
  useEffect(() => found ? showFound(accountUid, roomId, words, found.split('\n')) : undefined, [accountUid, roomId, words, found])
  // ⑤ requestSearchDelayed (history_view_compose_search.cpp:596-608): the words typed are searched once typing pauses.
  useEffect(() => {
    if (!typed.current) return
    let text: string
    try { text = searchQuery(query) } catch { return }
    if (text === searched.current && active.current) return
    const timer = setTimeout(() => { void start() }, autoSearchDelay)
    return () => clearTimeout(timer)
  }, [query])
  // setTotal → setCurrent(1) (:810-812, :997): what was found is gone to, the newest first.
  useEffect(() => {
    if (value && value.id === active.current && value.hits.length && current === 0) { setCurrent(1); void jump(value.hits[0]!.id) }
  }, [value, current])
  // A step past the last found so far waits for the search to find further back (:1020-1026).
  useEffect(() => {
    const wanted = waiting.current
    if (!wanted || !value || value.status === 'loading') return
    waiting.current = 0
    if (value.hits.length >= wanted) { setCurrent(wanted); void jump(value.hits[wanted - 1]!.id) }
  }, [value])
  function step(way: 1 | -1): void {
    if (!value || jumping || waiting.current) return
    const next = searchStep(current, way, value.hits.length, value.status === 'ready' && value.hasMore && !value.limited)
    if (next.kind !== 'none') fold()
    if (next.kind === 'go') { setCurrent(next.index); void jump(value.hits[next.index - 1]!.id) }
    else if (next.kind === 'more') { waiting.current = current + 1; void more() }
  }
  const counter = value ? searchCounter(current, value.hits.length, value.hasMore && !value.limited) : ''
  return <section ref={section} className="side-panel" data-folded={folded || undefined} aria-label={tr('대화 안 검색')} onKeyDown={event => {
    // BottomBar::handleKeyPress (:782-800): F3 / Shift+F3, and ⌘G / ⇧⌘G on macOS.
    const way = searchStepKey(event, platform)
    if (!way) return
    event.preventDefault(); event.stopPropagation(); step(way)
  }}>
    <header className="top-bar">
      <form className="search-field side-search" onClick={() => setFolded(false)} onSubmit={event => { event.preventDefault(); void start() }}>
        <Search size={16} />
        <input ref={input} value={query} maxLength={200} placeholder={tr('대화에서 검색')} data-region-focus onChange={event => { typed.current = true; setFolded(false); setQuery(event.target.value); if (!event.target.value) { cancel(); setValue(null); setCurrent(0); searched.current = '' } }} />
      </form>
      {/* BottomBar _previous / _next (:776-779): a newer and an older result. */}
      <button className="icon-button small" aria-label={tr('이전 결과')} title={tr('이전 결과')} disabled={!value || current <= 1 || jumping !== null} onClick={() => step(-1)}><ChevronDown size={18} /></button>
      <button className="icon-button small" aria-label={tr('다음 결과')} title={tr('다음 결과')} disabled={!value || searchStep(current, 1, value.hits.length, value.status === 'ready' && value.hasMore && !value.limited).kind === 'none' || jumping !== null} onClick={() => step(1)}><ChevronUp size={18} /></button>
      {/* P2 gaps-11 #12 (history_view_compose_search.cpp:701 · :1054-1061): the calendar — jump to a date. */}
      {dateJump && <button className="icon-button small" aria-label={tr('날짜로 이동')} title={tr('날짜로 이동')} onClick={() => { fold(); dateJump() }}><CalendarDays size={18} /></button>}
      <button className="icon-button" aria-label={tr('검색 닫기')} onClick={() => { controller.setRight(null); controller.focusComposer() }}><X size={20} /></button>
    </header>
    <div className="side-panel-body">
      {error && <p className="box-error side-note" role="alert">{error}</p>}
      {!value ? <div className="empty-state">{tr('검색어를 입력하세요.')}</div> : <>
        {folded && <button type="button" className="side-note search-list-back" aria-expanded={false} onClick={() => setFolded(false)}>{counter || tr('결과 {0}개', [value.hits.length])}<List size={16} aria-hidden /></button>}
        <p className="side-note" role="status">{counter ? `${counter}${value.status === 'loading' ? ` · ${tr('검색 중…')}` : ''}` : value.status === 'loading' ? tr('검색 중…') : tr('결과 {0}개', [value.hits.length])}{value.limited ? tr(' · 표시 한도에 도달했습니다') : ''}</p>
        {/* A result picked here becomes the current one (:1037-1044). */}
        {value.hits.map((hit, index) => <button key={hit.id} type="button" className={`search-hit${faces ? ' with-face' : ''}${index + 1 === current ? ' current' : ''}`} aria-current={index + 1 === current ? 'true' : undefined} disabled={jumping !== null} onClick={() => { setCurrent(index + 1); fold(); void jump(hit.id) }}>
          {faces && <UserAvatar uid={hit.senderId} name={hit.sender} size={36} roomOnly={faces.roomOnly} />}
          <span className="search-hit-body">
            <span className="search-hit-line"><strong className="ellipsis">{hit.sender}</strong><time>{dialogTime(positionMilliseconds(hit.position))}</time></span>
            <span className="search-hit-text ellipsis">{messageKindLabel(hit.kind) ? `${messageKindLabel(hit.kind)} · ` : ''}{highlightParts(hit.snippet, value.query).map((part, at) => part.match ? <mark key={at}>{part.text}</mark> : part.text)}</span>
          </span>
        </button>)}
        {value.status === 'loading' && <div className="empty-state"><Spinner size={20} /></div>}
        {value.status === 'ready' && value.hasMore && !value.limited && <button className="button flat block" onClick={() => { void more() }}>{tr('이전 기록 더 검색')}</button>}
        {value.status === 'ready' && !value.hits.length && !value.hasMore && <div className="empty-state">{tr('결과가 없습니다.')}</div>}
      </>}
    </div>
  </section>
}
