import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Download, File as FileIcon, Link as LinkIcon, MessageSquare, Search, X } from 'lucide-react'
import { sharedMediaSearchable, type SearchSnapshot, type SharedMediaFilter } from '../../../shared/search'
import type { ChatMessage, MessagePosition } from '../../../shared/model'
import { positionMilliseconds } from '../../../shared/model'
import { useDesktopEvent } from '../app/store'
import { dialogTime, duration as formatDuration, errorText } from '../app/format'
import { openLink } from '../app/links'
import { Spinner } from '../ui/controls'
import { MediaTile, SendingRing, useFilePress, VoicePlayer } from '../history/message'
import { RoundVideo } from '../history/round-video'
import { showInFolderItem } from '../history/history-widget'
import { dialogById, useDesktop } from '../app/store'
import { popupMenu } from '../ui/popup-menu'
import { controller } from '../app/ui'
import { showMediaViewer } from '../media/media-viewer'
import { copyText } from '../app/clipboard'
import { tr } from '../../../shared/i18n'
import { MediaStripFeed } from '../../../shared/media-strip'

// #81 ⓓ: tdesktop's voice list (Type::RoundVoiceFile, info_media_buttons.cpp:114) after the links, as TA's tabs put it
// (SharedMediaLayout.java:7011-7029).
const tabs: { id: SharedMediaFilter; label: string }[] = [{ id: 'media', label: tr('미디어') }, { id: 'files', label: tr('파일') }, { id: 'links', label: tr('링크') }, { id: 'voice', label: tr('음성') }]
const empty: Record<SharedMediaFilter, string> = { media: tr('주고받은 사진이나 동영상이 없습니다.'), files: tr('주고받은 파일이 없습니다.'),
  voice: tr('주고받은 음성 메시지가 없습니다.'), links: tr('주고받은 링크가 없습니다.') }
// #77: a search that found nothing says so in its own words (tdesktop info_media_empty_widget.cpp:66-75,
// lng_media_file_empty_search · lng_media_link_empty_search); «미디어» has no search.
const emptySearch: Record<SharedMediaFilter, string> = { media: '', voice: '', files: tr('찾는 파일이 없습니다.'), links: tr('찾는 링크가 없습니다.') }
const searchLabel: Record<SharedMediaFilter, string> = { media: '', voice: '', files: tr('파일 검색'), links: tr('링크 검색') }
// The words go to the list once typing pauses for 200 ms, as tdesktop's DelayedSearchController (data_search_controller.cpp:25 · :582-598).
const sharedSearchDelay = 200

function SearchField({ value, label, onChange }: { value: string; label: string; onChange(value: string): void }) {
  return <label className="search-field shared-media-search"><Search size={16} />
    <input value={value} maxLength={200} placeholder={label} aria-label={label} onChange={event => onChange(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape' && value) { event.preventDefault(); event.stopPropagation(); onChange('') } }} />
    {value && <button type="button" className="icon-button small" aria-label={tr('지우기')} onClick={() => onChange('')}><X size={14} /></button>}
  </label>
}

// backlog #76 (tdesktop overview/overview_layout.cpp:1360-1400 · info/media/info_media_list_widget.cpp:1480-1545): a file
// row of the «파일» tab — pressed it fetches, stops or opens the file as its bubble does (useFilePress); under its name its
// size (or how far it has come), who sent it and when; its menu goes to the message and, once the file is here, shows it
// in its folder.
function SharedFileRow({ accountUid, chatId, message, part, sender, position, copyProtected, onOpen, onJump }: { accountUid: string; chatId: string; message: ChatMessage
  part: NonNullable<ChatMessage['attachments']>[number]; sender: string; position: MessagePosition; copyProtected: boolean; onOpen(message: ChatMessage, index: number): void; onJump(): void }) {
  const { file, press, status, total } = useFilePress(accountUid, chatId, message, part, onOpen, false)
  return <button type="button" className="shared-media-row" disabled={!part.available} onClick={press}
    onContextMenu={event => { event.preventDefault(); popupMenu.open({ x: event.clientX, y: event.clientY }, [
      { label: tr('메시지로 이동'), icon: <MessageSquare size={18} />, onSelect: onJump },
      copyProtected ? null : showInFolderItem(accountUid, chatId, message, part.index, file?.state === 'ready')
    ].filter(entry => entry !== null)) }}>
    <span className="shared-media-icon">{file?.state === 'loading' ? <><SendingRing value={total ? Math.min(1, file.loaded / total) : null} label={tr('내려받는 중')} /><X size={14} className="file-message-stop" /></>
      : file?.state === 'remote' ? <Download size={20} /> : <FileIcon size={20} />}</span>
    <span className="shared-media-text"><strong className="ellipsis">{part.name}</strong><small className="ellipsis">{status} · {sender} · {dialogTime(positionMilliseconds(position))}</small></span>
  </button>
}

// Telegram's Shared Media and iOS ProfileView tabs: the room's recent photos and videos, files and links, read in
// the same bounded pages as a search, opened in place.
export function SharedMedia({ accountUid, chatId, initialFilter = 'media' }: { accountUid: string; chatId: string; initialFilter?: SharedMediaFilter }) {
  const copyProtected = useDesktop(snapshot => dialogById(snapshot, chatId)?.contentProtected === true)
  const [filter, setFilter] = useState<SharedMediaFilter>(initialFilter)
  // #77: what is typed in the «파일» or «링크» search field, and the words the list was last asked with.
  const [query, setQuery] = useState(''), [applied, setApplied] = useState('')
  // #288: what is drawn belongs to one room, tab and search words; a tab opening again shows nothing of another while the
  // session answers with the rows it kept for this one (session.ts sharedMedia), instead of being emptied first.
  const place = `${chatId}\n${filter}\n${applied}`
  const [shown, setShown] = useState<{ place: string; snapshot: SearchSnapshot } | null>(null)
  const value = shown?.place === place ? shown.snapshot : null
  const [error, setError] = useState('')
  useEffect(() => {
    const words = query.trim()
    if (words === applied) return
    const timer = setTimeout(() => setApplied(words), sharedSearchDelay)
    return () => clearTimeout(timer)
  }, [query, applied])
  const active = useRef<string | null>(null), revision = useRef(-1), activePlace = useRef(place)
  const apply = (next: SearchSnapshot): void => { if (next.id === active.current && next.revision > revision.current) { revision.current = next.revision; setShown({ place: activePlace.current, snapshot: next }) } }
  useDesktopEvent(event => { if (event.type === 'search-changed' && event.accountUid === accountUid && event.chatId === chatId) apply(event.search) })
  useEffect(() => {
    const id = crypto.randomUUID()
    active.current = id; activePlace.current = `${chatId}\n${filter}\n${applied}`; revision.current = -1; setError('')
    void window.morse.sharedMedia(accountUid, chatId, id, filter, applied).then(apply).catch(reason => { if (active.current === id) setError(errorText(reason, tr('목록을 불러오지 못했습니다.'))) })
    return () => { active.current = null; void window.morse.closeSearch(accountUid, chatId, id).catch(() => {}) }
  }, [accountUid, chatId, filter, applied])
  async function more(): Promise<void> {
    const id = active.current
    if (!id || value?.status !== 'ready') return
    setShown(current => current && { ...current, snapshot: { ...current.snapshot, status: 'loading' } })
    try { apply(await window.morse.moreSearch(accountUid, chatId, id)) }
    catch (reason) { if (active.current === id) setError(errorText(reason, tr('더 불러오지 못했습니다.'))) }
  }
  // #76 «메시지로 이동» (lng_context_to_msg): the chat goes to the message, read around it when it is not on screen.
  async function jump(messageId: string): Promise<void> {
    const id = active.current
    if (!id) return
    try { await window.morse.jumpSearch(accountUid, chatId, id, messageId) }
    catch (reason) { controller.toast(errorText(reason, tr('메시지로 이동하지 못했습니다.')), 'error') }
  }
  // P2 gaps-5: a media tile and a link take tdesktop's menu too (info_media_list_widget.cpp:1407) — «Go to message» first
  // (:1484-1490), and «Copy link» on a link (:1552-1560); a file's is SharedFileRow's (#76).
  function itemMenu(event: MouseEvent, messageId: string, link?: string): void {
    event.preventDefault()
    popupMenu.open({ x: event.clientX, y: event.clientY }, [
      { label: tr('메시지로 이동'), icon: <MessageSquare size={18} />, onSelect: () => { void jump(messageId) } },
      link ? { label: tr('링크 복사'), icon: <LinkIcon size={18} />, onSelect: () => controller.toast(copyText(link) ? tr('링크를 복사했습니다.') : tr('링크를 복사하지 못했습니다.')) } : null
    ])
  }
  const hits = (value?.hits ?? []).filter(hit => hit.message)
  // #59 (가): a photo or video opened here pages through this list's (shared/media-strip.ts), as it grows with «더 보기».
  const strip = useRef(new MediaStripFeed())
  useEffect(() => { strip.current.set(filter === 'media' ? hits.map(hit => ({ message: hit.message!, sender: hit.sender })) : []) }, [value, filter])
  // #387: the viewer reads on from the oldest one listed, while there is more than the list shows.
  useEffect(() => { strip.current.ends = { older: filter === 'media' && value?.hasMore ? hits.at(-1)?.position ?? null : null, newer: null } }, [value, filter])
  const open = (hitIndex: number, index: number): void => {
    const message = hits[hitIndex]?.message
    if (message) showMediaViewer(accountUid, chatId, message, index, hits[hitIndex]!.sender, filter === 'media' ? strip.current : undefined)
  }
  return <div className="shared-media">
    <div className="shared-media-tabs" role="tablist">{tabs.map(tab => <button key={tab.id} type="button" role="tab" aria-selected={filter === tab.id}
      className={filter === tab.id ? 'active' : undefined} onClick={() => { if (tab.id !== filter) { setQuery(''); setApplied('') } setFilter(tab.id) }}>{tab.label}</button>)}</div>
    {sharedMediaSearchable(filter) && <SearchField value={query} label={searchLabel[filter]} onChange={setQuery} />}
    {error && <p className="box-error side-note" role="alert">{error}</p>}
    {filter === 'media' && <div className="shared-media-grid">{hits.flatMap((hit, hitIndex) => (hit.message!.attachments ?? []).filter(part => !part.blind).map(part =>
      <span key={`${hit.id}:${part.index}`} className="shared-media-cell" onContextMenu={event => itemMenu(event, hit.id)}>
        <MediaTile accountUid={accountUid} chatId={chatId} message={hit.message!} part={part} single={false} ratio={null} grid
          label={part.kind === 'video' && hit.message!.mediaMetadata?.videoDuration !== undefined ? formatDuration(hit.message!.mediaMetadata.videoDuration) : ''}
          onOpen={(_message, index) => open(hitIndex, index)} /></span>))}</div>}
    {filter === 'files' && <div className="shared-media-list">{hits.flatMap((hit, hitIndex) => (hit.message!.attachments ?? []).filter(part => !part.blind).map(part =>
      <SharedFileRow key={`${hit.id}:${part.index}`} accountUid={accountUid} chatId={chatId} message={hit.message!} part={part} sender={hit.sender} position={hit.position} copyProtected={copyProtected}
        onOpen={(_message, index) => open(hitIndex, index)} onJump={() => { void jump(hit.id) }} />))}</div>}
    {/* Each voice or round video message plays in place, as from its bubble, with who sent it and when. */}
    {filter === 'voice' && <div className="shared-media-list">{hits.map(hit => <div key={hit.id} className="shared-media-voice">
      <small className="ellipsis">{hit.sender} · {dialogTime(positionMilliseconds(hit.position))}</small>
      {hit.message!.kind === 'voice' ? <VoicePlayer accountUid={accountUid} chatId={chatId} message={hit.message!} own={false} />
        : <RoundVideo accountUid={accountUid} chatId={chatId} message={hit.message!} still />}
    </div>)}</div>}
    {filter === 'links' && <div className="shared-media-list">{hits.map(hit => {
      let host = hit.snippet
      try { host = new URL(hit.snippet).host } catch { /* shown as written */ }
      const text = hit.message!.kind === 'text' ? hit.message!.text : hit.message!.caption ?? ''
      return <button key={hit.id} type="button" className="shared-media-row" onClick={() => { void openLink(accountUid, hit.snippet) }}
        onContextMenu={event => itemMenu(event, hit.id, hit.snippet)}>
        <span className="shared-media-icon link"><LinkIcon size={20} /></span>
        <span className="shared-media-text"><strong className="ellipsis">{host}</strong><small className="ellipsis">{text.replace(/\s+/g, ' ')}</small><small className="ellipsis link">{hit.snippet}</small></span>
      </button>
    })}</div>}
    {value?.status === 'error' && !error && <p className="side-note" role="alert">{value.message}</p>}
    {value?.status === 'loading' && <div className="side-note"><Spinner size={18} /></div>}
    {value?.status === 'ready' && !hits.length && !value.hasMore && <p className="side-note">{applied ? emptySearch[filter] : empty[filter]}</p>}
    {value?.status === 'ready' && value.hasMore && !value.limited && <button type="button" className="button flat block" onClick={() => { void more() }}>{tr('더 오래된 항목 보기')}</button>}
    {value?.limited && <p className="side-note">{tr('최근 항목까지만 보여 줍니다.')}</p>}
  </div>
}

