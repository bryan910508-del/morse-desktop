import { useEffect, useMemo, useRef, useState } from 'react'
import { Ellipsis, Search, Share } from 'lucide-react'
import { noteToSend } from '../../../shared/note-message'
import { draftTextLimit, outgoingText } from '../../../shared/validation'
import { holdNote } from '../history/held-note'
import { desktop, useDesktop } from '../app/store'
import type { NotePage } from './note-changes'
import type { ForwardTarget } from '../../../shared/forward'
import { searchFold } from '../../../shared/search'
import { composingKey } from '../../../shared/shortcuts'
import { errorText } from '../app/format'
import { SelfAvatar, SelfName, savedChatId, savedMatches, useOwnFace } from '../app/self-row'
import { controller } from '../app/ui'
import { savedChatReady } from '../boxes/share-box'
import { pickStep } from '../boxes/contacts-box'
import { peerSearchKey } from '../boxes/peer-keys'
import { Spinner } from '../ui/controls'
import { Box } from '../ui/layers'
import { PeerRowName } from '../ui/official-mark'
import { clearsSearch } from '../ui/search-keys'
import { DialogAvatar } from '../ui/user-avatar'
import { trackWrite } from '../app/drafts'
import { tr } from '../../../shared/i18n'

const latestChats = 12
// #1148 «공유»: one press on a chat opens it with the note's words in its field, after what is written there. The person reads them over and sends them.
// #1172 (contracts/1172-note-to-chat.md §1): with note_checklists on it is the small window of the user's picture — the latest chats in a row that moves sideways,
// «더 보기» at its end for the whole list, another app under them — and the note stands over the chosen chat's field as it looks. A discussion room gets its words.
function NoteShareBox({ accountUid, words, page, close }: { accountUid: string; words: string; page?: NotePage; close(): void }) {
  const [asItLooks, setAsItLooks] = useState<boolean | null>(page ? null : false), [whole, setWhole] = useState(false), mac = useDesktop(snapshot => snapshot?.platform === 'macOS')
  useEffect(() => {
    if (!page) return
    let current = true
    void window.morse.noteChecklistsOn(accountUid).then(on => { if (current) setAsItLooks(on) }, () => { if (current) setAsItLooks(false) })
    return () => { current = false }
  }, [accountUid, page])
  const savedId = savedChatId(accountUid), ownName = useOwnFace(accountUid).name
  const [targets, setTargets] = useState<ForwardTarget[] | null>(null), [query, setQuery] = useState(''), [picked, setPicked] = useState<string | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const gone = useRef(false)
  useEffect(() => { gone.current = false; return () => { gone.current = true } }, [])
  useEffect(() => {
    let current = true
    void window.morse.wordTargets(accountUid).then(list => { if (current) setTargets(list) }).catch(reason => { if (current) { setTargets([]); setError(errorText(reason, tr('대화 목록을 불러오지 못했습니다.'))) } })
    return () => { current = false }
  }, [accountUid])
  const shown = useMemo(() => (targets ?? []).map(target => target.chatId === savedId ? { ...target, title: ownName } : target)
    .filter(target => !query || (target.chatId === savedId ? savedMatches(query, ownName) : searchFold(target.title).includes(searchFold(query)))), [targets, query, savedId, ownName])
  useEffect(() => { if (picked) document.querySelector<HTMLElement>(`.share-box [data-key="${CSS.escape(picked)}"]`)?.scrollIntoView({ block: 'nearest' }) }, [picked])
  async function choose(chatId: string): Promise<void> {
    if (busy) return
    // More than one message carries (the server refuses it): said before a chat is opened with it.
    if (words.length > draftTextLimit) { setError(tr('노트가 너무 길어 보낼 수 없어요. 30,000자까지 보낼 수 있어요.')); return }
    setBusy(true); setError('')
    try {
      if (chatId === savedId) await savedChatReady(accountUid)
      if (gone.current) return
      const note = asItLooks && page && !desktop.value?.dialogs.find(dialog => dialog.id === chatId)?.discussion ? noteToSend(page.title, page.body) : null
      if (note) holdNote(accountUid, chatId, { words: outgoingText(words), note })
      else await trackWrite(window.morse.putWords(accountUid, chatId, words))
      if (gone.current) return
      close(); controller.openChat(chatId)
    } catch (reason) { if (!gone.current) setError(errorText(reason, tr('노트를 대화에 담지 못했어요.'))); setBusy(false) }
  }
  if (asItLooks === null || (asItLooks && !whole)) return <Box title={tr('공유')} width={400} className="note-share" buttons={<button className="button flat" onClick={close}>{tr('취소')}</button>}>
    <div className="note-share-chats" aria-busy={asItLooks === null || targets === null || busy} onWheel={event => { if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY }}>
      {asItLooks === null || targets === null ? <div className="empty-state"><Spinner size={22} /></div> : <>
        {shown.slice(0, latestChats).map(target => <button key={target.chatId} type="button" className="note-share-chat" disabled={busy} onClick={() => { void choose(target.chatId) }}>
          {target.chatId === savedId ? <SelfAvatar accountUid={accountUid} size={54} /> : <DialogAvatar chatId={target.chatId} name={target.title} size={54} />}
          <span className="ellipsis">{target.title}</span></button>)}
        <button type="button" className="note-share-chat" disabled={busy} onClick={() => setWhole(true)}><span className="note-share-more"><Ellipsis size={24} /></span><span className="ellipsis">{tr('더 보기', [], 'chats')}</span></button></>}
    </div>
    {mac && <button type="button" className="note-share-out" onClick={() => { close(); void window.morse.shareWords(words).catch(reason => controller.toast(errorText(reason, tr('공유 창을 열지 못했어요.')), 'error')) }}><Share size={20} />{tr('다른 앱으로 공유')}</button>}
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
  return <Box title={tr('노트 공유')} width={400} className="share-box" buttons={<button className="button flat" onClick={close}>{tr('취소')}</button>}>
    <label className="search-field"><Search size={16} /><input value={query} placeholder={tr('대화 검색')} data-autofocus onChange={event => { setQuery(event.target.value); setPicked(null) }} onKeyDown={event => {
      if (clearsSearch(event.key, query)) { event.preventDefault(); event.stopPropagation(); setQuery(''); setPicked(null); return }
      const order = shown.map(target => target.chatId), action = peerSearchKey(event.key, query, picked, order, 0, composingKey(event.nativeEvent))
      if (action) event.preventDefault()
      if (action?.kind === 'step') setPicked(pickStep(order, picked, action.step))
      else if (action?.kind === 'choose') void choose(action.key)
    }} /></label>
    <div className="peer-list" aria-busy={targets === null || busy}>
      {targets === null ? <div className="empty-state"><Spinner size={22} /></div> : !shown.length ? !error && <div className="empty-state">{query ? tr('검색 결과가 없습니다.') : tr('보낼 수 있는 대화가 없어요')}</div>
        : shown.map(target => <button key={target.chatId} type="button" className={`peer-row${picked === target.chatId ? ' selected' : ''}`} data-key={target.chatId} disabled={busy} onClick={() => { void choose(target.chatId) }}>
          {target.chatId === savedId ? <SelfAvatar accountUid={accountUid} size={42} /> : <DialogAvatar chatId={target.chatId} name={target.title} size={42} />}
          <span className="peer-row-text">{target.chatId === savedId ? <strong className="peer-row-name"><SelfName name={target.title} /></strong> : <PeerRowName name={target.title} official={target.official} />}
            <small>{target.chatId === savedId ? tr('저장한 메시지') : target.kind === 'group' ? target.memberCount ? tr('멤버 {0}명', [target.memberCount]) : tr('그룹', [], 'kind') : tr('개인 대화')}</small></span>
        </button>)}
    </div>
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

// Reached from a note's «…» and from its row (contracts/1172-note-to-chat.md §1).
export function shareNote(accountUid: string, words: string, page?: NotePage): void {
  if (!words) { controller.toast(tr('노트에 글이 없어요')); return }
  controller.showLayer(close => <NoteShareBox accountUid={accountUid} words={words} page={page} close={close} />)
}
