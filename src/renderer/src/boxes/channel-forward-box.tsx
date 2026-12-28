import { useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { maxChannelForwardTargets, type ChannelShareRequest } from '../../../shared/channel-share'
import type { ForwardTarget } from '../../../shared/forward'
import { blockedChoice } from '../../../shared/forward-sheet'
import { searchFold } from '../../../shared/search'
import { contactMatches } from '../../../shared/dialog-search'
import { tr } from '../../../shared/i18n'
import { controller } from '../app/ui'
import { desktop, useDesktop } from '../app/store'
import { waitFor } from '../app/contacts'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { blockedUidsNow } from '../app/blocked-users'
import { Box } from '../ui/layers'
import { RoundCheck, Spinner } from '../ui/controls'
import { SelfAvatar, SelfName, savedChatId, savedMatches, useOwnFace } from '../app/self-row'
import { ContactAvatar, DialogAvatar } from '../ui/user-avatar'
import { PeerRowName } from '../ui/official-mark'
import { clearsSearch, pickClearsSearch } from '../ui/search-keys'
import { composingKey } from '../../../shared/shortcuts'
import { trimChatInput } from '../../../shared/validation'
import { peerSearchKey } from './peer-keys'
import { pickStep } from './contacts-box'
import { ShareComment } from './share-comment'

// Review 11-24 19:2x (B585 (다), step 1): a channel post's «전달» — up to maxChannelForwardTargets chats (a hundred), each sent the post's share card as its own
// text, as iOS ChannelChatForwardView (ChannelShareSheet.swift:532-544 @8dffa83c) and Android forwardShare
// (ChannelsTabScreen.kt:972-976 @52a09b15) send it. The chats are those a message forward goes to (the share box's list);
// below them the contacts with no 1:1 among them (iOS selectedContactIds, B32), whose 1:1 main finds or makes. Ten in all.
type Share = ChannelShareRequest & { post: { id: string; revision: string } }
function ChannelForwardBox({ accountUid, share, written, close }: { accountUid: string; share: Share; written: { current: boolean }; close(): void }) {
  const savedId = savedChatId(accountUid), ownName = useOwnFace(accountUid).name
  const [targets, setTargets] = useState<ForwardTarget[] | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [selectedContacts, setSelectedContacts] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  // #355 (share-comment.tsx): the words go to each chat before the post; the ones it could not go to get them with it when tried again.
  const [comment, setComment] = useState(''), words = trimChatInput(comment)
  written.current = Boolean(words)
  const [error, setError] = useState('')
  // One operation for the box: pressed again after a failure, the same cards (main keeps them once). Another once some of them went.
  const [operationId, setOperationId] = useState(() => crypto.randomUUID())
  // Review 11-24 20:2x 2: the box gone while it sends (its «취소», Escape, another account) cancels what is not queued yet —
  // main waits up to 130 s for the server's copies first (session.ts cancelChannelForward). Once queued it goes on.
  const sending = useRef(false)
  useEffect(() => () => { if (sending.current) void window.morse.cancelChannelForward(accountUid, operationId).catch(() => {}) }, [accountUid, operationId])
  useEffect(() => {
    let current = true
    void window.morse.channelForwardTargets(accountUid, share).then(list => { if (current) setTargets(list) })
      .catch(reason => { if (current) { setTargets([]); setError(errorText(reason, tr('전달할 대화를 불러오지 못했습니다.'))) } })
    return () => { current = false }
  }, [accountUid, share.channelId, share.post.id, share.post.revision])
  const shown = useMemo(() => (targets ?? []).map(target => target.chatId === savedId ? { ...target, title: ownName } : target)
    .filter(target => !query || (target.chatId === savedId ? savedMatches(query, ownName) : searchFold(target.title).includes(searchFold(query)))), [targets, query, savedId, ownName])
  const saved = useMemo(() => shown.find(target => target.chatId === savedId) ?? null, [shown, savedId])
  const others = useMemo(() => shown.filter(target => target !== saved), [shown, saved])
  const dialogs = useDesktop(snapshot => snapshot?.dialogs ?? null)
  const contactItems = useDesktop(snapshot => snapshot?.contacts?.items ?? null), blockedUids = useDesktop(snapshot => snapshot?.contacts?.blocked ?? null)
  // A contact whose 1:1 is a row above is reached there; a person this account blocked is not offered.
  const listedPeers = useMemo(() => new Set((targets ?? []).flatMap(target => target.kind !== 'direct' ? [] :
    dialogs?.find(dialog => dialog.id === target.chatId)?.participantUids.filter(uid => uid !== accountUid) ?? [])), [targets, dialogs, accountUid])
  const contacts = useMemo(() => (contactItems ?? []).filter(contact => contact.uid !== accountUid && !listedPeers.has(contact.uid) && !blockedUids?.includes(contact.uid) &&
    contactMatches(contact, query)), [contactItems, blockedUids, listedPeers, accountUid, query])
  const chosen = selected.length + selectedContacts.length
  // P2 gaps-67 F3 (peer_list_box.cpp:230-238 · :2540-2554): ↑↓ choose a row, Enter takes it or the first found, as the message
  // forward box. The chosen as chips above the field (:363-377) would change how this box looks: not here.
  const [picked, setPicked] = useState<string | null>(null)
  const order = [...(saved ? [saved.chatId] : []), ...others.map(target => target.chatId), ...contacts.map(contact => `contact:${contact.uid}`)]
  const toggle = (chatId: string, keep = false): void => { if (pickClearsSearch(!selected.includes(chatId), keep)) setQuery(''); setSelected(current => current.includes(chatId) ? current.filter(id => id !== chatId)
    : chosen < maxChannelForwardTargets ? [...current, chatId] : current) }
  const toggleContact = (uid: string, keep = false): void => { if (pickClearsSearch(!selectedContacts.includes(uid), keep)) setQuery(''); setSelectedContacts(current => current.includes(uid) ? current.filter(id => id !== uid)
    : chosen < maxChannelForwardTargets ? [...current, uid] : current) }
  const pickKey = (key: string, keep: boolean): void => { if (key.startsWith('contact:')) toggleContact(key.slice(8), keep); else toggle(key, keep) }
  useEffect(() => { if (picked) document.querySelector<HTMLElement>(`.share-box [data-key="${CSS.escape(picked)}"]`)?.scrollIntoView({ block: 'nearest' }) }, [picked])
  // As the share box (contract Y1): a 1:1 with a person this account blocked is refused before anything is written.
  const refuseBlocked = async (): Promise<boolean> => {
    const kindOf = (chatId: string) => targets?.find(target => target.chatId === chatId)?.kind ?? 'group'
    const chats = selected.map(chatId => ({ chatId, kind: kindOf(chatId), peerUid: dialogs?.find(dialog => dialog.id === chatId)?.participantUids.find(uid => uid !== accountUid) ?? null }))
    if (selectedContacts.length || chats.some(chat => chat.kind === 'direct' && chat.chatId !== savedId)) {
      try { await waitFor(() => blockedUidsNow(accountUid) ? true : null, 10000, tr('차단 목록을 불러오지 못했습니다.')) }
      catch (reason) { setError(errorText(reason, tr('차단 목록을 불러오지 못했습니다.'))); return true }
    }
    const blocked = blockedChoice(chats, savedId, blockedUidsNow(accountUid)) || selectedContacts.some(uid => blockedUidsNow(accountUid)?.includes(uid))
    if (blocked) setError(tr('차단한 사용자입니다. 차단을 해제한 뒤 메시지를 보낼 수 있어요.'))
    return blocked
  }
  // Saved Messages is offered before its room exists; the room the server makes on first use is made here (as the share box).
  async function savedReady(): Promise<void> {
    if (selected.includes(savedId) && !desktop.value?.dialogs.some(dialog => dialog.id === savedId)) {
      await window.morse.prepareMemoChat(accountUid)
      await waitFor(() => desktop.value?.dialogs.some(dialog => dialog.id === savedId) ? true : null, 15000,
        tr('저장한 메시지를 준비하는 데 시간이 걸리고 있습니다. 잠시 후 다시 시도해 주세요.'))
    }
  }
  async function submit(): Promise<void> {
    if (busy || !chosen) return
    setBusy(true); setError(''); sending.current = true
    try {
      if (await refuseBlocked()) return
      await savedReady()
      const result = await trackWrite(window.morse.forwardChannelPostLink(accountUid, { id: operationId, share, targets: selected.map(chatId => ({ chatId, messageId: crypto.randomUUID() })),
        contacts: selectedContacts.map(uid => ({ uid, messageId: crypto.randomUUID() })), ...(words ? { comment: words } : {}) }))
      const toSaved = chosen === 1 && selected[0] === savedId
      // Backlog #37 ①-가: a subscribers-only post goes only where it could go as copies. #993 ⑦ (the three apps): where it could not go, the box
      // stays with those alone still chosen and says how many — pressed again, it tries just them.
      const left = result.unsent.chats.length + result.unsent.contacts.length
      if (left) {
        sending.current = false; setOperationId(crypto.randomUUID()); setQuery(''); setPicked(null); setSelected(result.unsent.chats); setSelectedContacts(result.unsent.contacts)
        setError(tr('전달했습니다. {0}개 대화에는 지금 전달할 수 없어요.', [left])); return
      }
      controller.toast(toSaved ? tr('저장한 메시지로 전달했습니다.') : chosen === 1 ? tr('메시지를 전달했습니다.') : tr('{0}개 대화에 전달했습니다.', [chosen]))
      close()
    } catch (reason) { setError(errorText(reason, tr('메시지를 전달하지 못했습니다.'))) }
    finally { sending.current = false; setBusy(false) }
  }
  return <Box title={tr('전달')} width={400} className="share-box" buttons={<>
    <button className="button flat" onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={busy || !chosen} onClick={() => { void submit() }}>{busy && <Spinner size={14} />}{chosen ? tr('전달 ({0})', [chosen]) : tr('전달')}</button>
  </>}>
    <label className="search-field"><Search size={16} /><input value={query} placeholder={tr('대화 검색')} data-autofocus onChange={event => { setQuery(event.target.value); setPicked(null) }} onKeyDown={event => {
      if (clearsSearch(event.key, query)) { event.preventDefault(); event.stopPropagation(); setQuery(''); setPicked(null); return }
      const action = peerSearchKey(event.key, query, picked, order, 0, composingKey(event.nativeEvent))
      if (action?.kind === 'step') { event.preventDefault(); setPicked(pickStep(order, picked, action.step)) }
      else if (action?.kind === 'choose') { event.preventDefault(); if (!busy) pickKey(action.key, event.shiftKey) } }} /></label>
    <div className="peer-list" aria-busy={targets === null}>
      {targets === null ? <div className="empty-state"><Spinner size={22} /></div> : !shown.length && !contacts.length ? <div className="empty-state">{query ? tr('검색 결과가 없습니다.') : tr('전달할 수 있는 대화가 없습니다.')}</div>
        : <>{saved && <button type="button" className={`peer-row${picked === saved.chatId ? ' selected' : ''}`} data-key={saved.chatId} aria-pressed={selected.includes(saved.chatId)} disabled={busy || (!selected.includes(saved.chatId) && chosen >= maxChannelForwardTargets)} onClick={event => toggle(saved.chatId, event.shiftKey)}>
          <SelfAvatar accountUid={accountUid} size={42} />
          <span className="peer-row-text"><strong className="peer-row-name"><SelfName name={saved.title} /></strong><small>{tr('저장한 메시지')}</small></span>
          <RoundCheck checked={selected.includes(saved.chatId)} />
        </button>}
        {others.map(target => {
          const checked = selected.includes(target.chatId)
          return <button key={target.chatId} type="button" className={`peer-row${picked === target.chatId ? ' selected' : ''}`} data-key={target.chatId} aria-pressed={checked} disabled={busy || (!checked && chosen >= maxChannelForwardTargets)} onClick={event => toggle(target.chatId, event.shiftKey)}>
            <DialogAvatar chatId={target.chatId} name={target.title} size={42} />
            <span className="peer-row-text"><PeerRowName name={target.title} official={target.official} /><small>{target.kind === 'group' ? tr('그룹', [], 'kind') : tr('개인 대화')}</small></span>
            <RoundCheck checked={checked} />
          </button>
        })}
        {contacts.length > 0 && <div className="section-label">{tr('연락처')}</div>}
        {contacts.map(contact => {
          const checked = selectedContacts.includes(contact.uid)
          return <button key={`contact:${contact.uid}`} type="button" className={`peer-row${picked === `contact:${contact.uid}` ? ' selected' : ''}`} data-key={`contact:${contact.uid}`} aria-pressed={checked} disabled={busy || (!checked && chosen >= maxChannelForwardTargets)} onClick={event => toggleContact(contact.uid, event.shiftKey)}>
            <ContactAvatar contact={contact} size={42} />
            <span className="peer-row-text"><PeerRowName name={contact.displayName} official={contact.official} /><small>{tr('연락처')}</small></span>
            <RoundCheck checked={checked} />
          </button>
        })}</>}
    </div>
    {chosen > 0 && <ShareComment value={comment} disabled={busy} change={setComment} send={() => { void submit() }} />}
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

export function showChannelPostForwardBox(accountUid: string, share: Share): void {
  const written = { current: false }
  controller.showLayer(close => <ChannelForwardBox accountUid={accountUid} share={share} written={written} close={close} />, { keepOnOutsideClick: () => written.current })
}
