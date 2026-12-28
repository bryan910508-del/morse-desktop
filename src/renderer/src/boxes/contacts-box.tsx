import { useEffect, useMemo, useRef, useState } from 'react'
import { Archive, ArchiveRestore, CircleUser, Heart, Link2, MessageCircle, Search, Star, Trash2, UserPlus } from 'lucide-react'
import { ArrowDownAZ, Clock3 } from 'lucide-react'
import { contactsByPresence } from '../../../shared/presence'
import { showInviteBox } from './invite-box'
import { publicMorseId } from '../../../shared/contacts'
import { contactMatches } from '../../../shared/dialog-search'
import { desktop, useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { deleteContactByUid, openContactChat, waitFor } from '../app/contacts'
import { AvatarScope } from '../ui/avatar'
import { ReadFailed, Spinner, TextField } from '../ui/controls'
import { Box, confirmBox } from '../ui/layers'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { SelfAvatar, SelfName, openSavedChat, savedMatches, useOwnFace } from '../app/self-row'
import { showSettingsBox } from '../settings/settings-box'
import { ContactAvatar, readContactsAgain, useContactList } from './peer-picker'
import { usePresence } from '../app/presence'
import { useLineBack } from '../app/line-back'
import { tr } from '../../../shared/i18n'
import { OfficialMark, PeerRowName } from '../ui/official-mark'
import { useOfficialMarks } from '../app/official-marks'
import { clearsSearch } from '../ui/search-keys'
import { composingKey } from '../../../shared/shortcuts'

// ContactListView: a contact's last seen under the name, else the name it was saved from.
function ContactStatus({ uid, original }: { uid: string; original: string | null }) {
  const presence = usePresence(uid)
  if (presence) return <small className={`ellipsis${presence.online ? ' online' : ''}`}>{presence.text}</small>
  return original ? <small className="ellipsis">{original}</small> : null
}

function AddContactBox({ accountUid, initial, close }: { accountUid: string; initial: string; close(): void }) {
  const [value, setValue] = useState(initial)
  const [requestId, setRequestId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const snapshot = useDesktop(state => state?.contactSearch ?? null)
  const search = requestId && snapshot?.requestId === requestId ? snapshot : null
  const marks = useOfficialMarks(accountUid, 'lookup', search?.status === 'ready' && search.result ? [search.result.uid] : [])
  useEffect(() => () => { if (requestId) void window.morse.closeContactSearch(accountUid, requestId).catch(() => {}) }, [accountUid, requestId])
  async function find(): Promise<void> {
    let id: string
    try { id = publicMorseId(value) } catch (reason) { setError(errorText(reason, tr('Morse ID를 확인해 주세요.'))); return }
    setError('')
    const next = crypto.randomUUID()
    setRequestId(next)
    try { await window.morse.searchContact(accountUid, next, id) } catch (reason) { setError(errorText(reason, tr('사용자를 찾지 못했습니다.'))) }
  }
  // P2 gaps-10 ★3 (AddContactBox, add_contact_box.cpp:482-490): once added, its chat opens; «메시지 보내기» stays for a try that failed.
  async function add(): Promise<void> {
    if (!requestId) return
    const uid = search?.result?.uid
    try { await trackWrite(window.morse.addContact(accountUid, requestId)) } catch (reason) { setError(errorText(reason, tr('연락처에 추가하지 못했습니다.'))); return }
    if (uid) await message(uid)
  }
  async function message(uid: string): Promise<void> {
    try {
      await waitFor(() => desktop.value?.contacts?.items.some(item => item.uid === uid) ? true : null, 10000, tr('연락처 목록에 반영되지 않았습니다. 잠시 후 다시 시도해 주세요.'))
      close(); await openContactChat(accountUid, uid)
    } catch (reason) { setError(errorText(reason, tr('대화를 열지 못했습니다.'))) }
  }
  const added = search?.outcome === 'added' || search?.outcome === 'exists'
  return <Box title={tr('연락처 추가')} width={380} buttons={<>
    <button className="button flat" onClick={close}>{tr('닫기')}</button>
    {search?.status === 'ready' && search.result && !added
      ? <button className="button flat" disabled={search.adding} onClick={() => { void add() }}>{search.adding && <Spinner size={14} />}{tr('추가')}</button>
      : added && search?.result ? <button className="button flat" onClick={() => { void message(search.result!.uid) }}>{tr('메시지 보내기')}</button>
        : <button className="button flat" disabled={search?.status === 'loading' || !value.trim()} onClick={() => { void find() }}>{tr('찾기')}</button>}
  </>}>
    <p className="box-note">{tr('상대의 8자리 Morse ID로 찾습니다.')}</p>
    <TextField label="Morse ID" value={value} onChange={next => { setValue(next); setRequestId(null); setError('') }} maxLength={9} placeholder="@abcd2345" autoFocus onSubmit={() => { void find() }} />
    {search?.status === 'loading' && <div className="empty-state"><Spinner size={20} /></div>}
    {search?.status === 'ready' && search.result && <div className="contact-found">
      <strong>{search.result.displayName}{marks[search.result.uid] && <OfficialMark kind={marks[search.result.uid]!} />}</strong>
      <span>{search.outcome === 'added' ? tr('연락처에 추가했습니다.') : search.outcome === 'exists' ? tr('이미 연락처에 있습니다.') : search.outcome === 'none' ? tr('연락처에 추가할 수 있습니다.') : search.message}</span>
    </div>}
    {(search?.status === 'empty' || search?.status === 'error') && <p className="box-note">{search.message}</p>}
    {/* P2 gaps-44 C3 (add_contact_box.cpp:355-370; review 04:0x): an id nobody has — the way to invite them. */}
    {search?.status === 'empty' && search.missing && <button type="button" className="button secondary" onClick={() => { close(); showInviteBox(accountUid) }}><Link2 size={16} />{tr('친구 초대')}</button>}
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

export function showAddContactBox(accountUid: string, initial = ''): void {
  controller.showLayer(close => <AddContactBox accountUid={accountUid} initial={initial} close={close} />)
}

// iOS ContactListView.triggerExternalSearch: what is typed here is looked up as a Morse ID as well, half a
// second after the typing stops, so somebody who is not a contact yet is found by their exact ID — through the
// server's lookupUserByTalkyId (contact-lookup.ts), which hands out only public fields and hides private accounts
// (Telegram contacts.resolveUsername). Nothing here reads anyone's account document.
function ExternalContact({ accountUid, query, close }: { accountUid: string; query: string; close(): void }) {
  const [requestId, setRequestId] = useState<string | null>(null), [again, setAgain] = useState(0)
  const snapshot = useDesktop(state => state?.contactSearch ?? null)
  const search = requestId && snapshot?.requestId === requestId ? snapshot : null
  const marks = useOfficialMarks(accountUid, 'lookup', search?.status === 'ready' && search.result ? [search.result.uid] : [])
  const known = useDesktop(state => state?.contacts?.items ?? null)
  const self = useDesktop(state => state?.activeAccountUid ?? null)
  let id = ''
  try { id = publicMorseId(query) } catch { id = '' }
  // What the dropped line left unanswered is asked again once it is back.
  useLineBack(search?.status === 'error', () => setAgain(value => value + 1))
  useEffect(() => {
    if (!id) { setRequestId(null); return }
    const next = crypto.randomUUID()
    const timer = setTimeout(() => { setRequestId(next); void window.morse.searchContact(accountUid, next, id).catch(() => {}) }, 500)
    return () => { clearTimeout(timer); void window.morse.closeContactSearch(accountUid, next).catch(() => {}) }
  }, [accountUid, id, again])
  if (!id) return null
  const found = search?.status === 'ready' ? search.result : null
  // Somebody already listed is in the list above; the row here only offers the way into a conversation.
  const already = Boolean(found && known?.some(item => item.uid === found.uid))
  const added = already || search?.outcome === 'added' || search?.outcome === 'exists'
  async function add(): Promise<void> {
    if (!requestId) return
    try { await trackWrite(window.morse.addContact(accountUid, requestId)) }
    catch (reason) { controller.toast(errorText(reason, tr('연락처에 추가하지 못했습니다.')), 'error') }
  }
  async function message(uid: string): Promise<void> {
    try {
      await waitFor(() => desktop.value?.contacts?.items.some(item => item.uid === uid) ? true : null, 10000, tr('연락처 목록에 반영되지 않았습니다. 잠시 후 다시 시도해 주세요.'))
      close(); await openContactChat(accountUid, uid)
    } catch (reason) { controller.toast(errorText(reason, tr('대화를 열지 못했습니다.')), 'error') }
  }
  return <>
    <div className="section-label">{tr('Morse ID 검색')}</div>
    {!search || search.status === 'loading' ? <div className="empty-state"><Spinner size={20} /></div>
      : !found ? <p className="box-note">{search.message || tr('일치하는 사용자가 없습니다.')}</p>
        : found.uid === self ? <p className="box-note">{tr('내 Morse ID입니다.')}</p>
          : <div className="peer-row external-contact">
            <ContactAvatar contact={found} />
            <span className="peer-row-text"><PeerRowName name={found.displayName} official={marks[found.uid]} /><small className="ellipsis">@{id}</small></span>
            {added ? <button type="button" className="button flat" onClick={() => { void message(found.uid) }}>{tr('메시지 보내기')}</button>
              : <button type="button" className="button flat" disabled={search.adding} onClick={() => { void add() }}>{search.adding && <Spinner size={14} />}{tr('추가')}</button>}
          </div>}
  </>
}

// P2 gaps-65 = gaps-57: one step through the drawn order; up from the first goes back to the field (none chosen).
export function pickStep(order: readonly string[], current: string | null, step: 1 | -1): string | null {
  if (!order.length) return null
  const at = current === null ? -1 : order.indexOf(current)
  if (at < 0) return step > 0 ? order[0]! : null
  const next = at + step
  return next < 0 ? null : order[Math.min(next, order.length - 1)]!
}
function ContactsBox({ accountUid, close }: { accountUid: string; close(): void }) {
  const contacts = useContactList()
  const [query, setQuery] = useState(''), [showArchived, setShowArchived] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  // gaps-4 #10: tdesktop's contacts box opens by last seen and its top button turns it to names and back
  // (peer_list_controllers.cpp:115-130); the order moves at most every 3 s as statuses change (kSortByOnlineThrottle :62).
  const [byPresence, setByPresence] = useState(true)
  useEffect(() => {
    void window.morse.setContactsPresenceOrder(accountUid, byPresence).catch(() => {})
    return () => { if (byPresence) void window.morse.setContactsPresenceOrder(accountUid, false).catch(() => {}) }
  }, [accountUid, byPresence])
  const presence = useDesktop(state => state?.presence)
  const [sortPresence, setSortPresence] = useState(presence), sortedAt = useRef(0)
  useEffect(() => {
    if (!byPresence) return
    const timer = setTimeout(() => { sortedAt.current = Date.now(); setSortPresence(presence) }, Math.max(0, sortedAt.current + 3000 - Date.now()))
    return () => clearTimeout(timer)
  }, [presence, byPresence])
  // iOS ContactListView: favourites first, then every contact; archived ones sit in their own folder.
  const matched = useMemo(() => contacts.items.filter(item => contactMatches(item, query)), [contacts.items, query])
  // A whole Morse ID is answered by the lookup below, which says itself whether anybody has it.
  let searchedId = false
  try { publicMorseId(query); searchedId = true } catch { searchedId = false }
  const archivedCount = contacts.items.filter(item => item.archived).length
  const listed = matched.filter(item => showArchived ? item.archived : !item.archived)
  const rows = byPresence ? contactsByPresence(listed, sortPresence, Math.floor(Date.now() / 1000)) : listed
  const favorites = showArchived || query ? [] : rows.filter(item => item.favorite)
  const others = showArchived || query ? rows : rows.filter(item => !item.favorite)
  // P2 gaps-65 = gaps-57 (peer_list_box.cpp:230-238 · :2540-2554): ↑↓ from the search choose in the drawn order; Enter opens it.
  // #1151 (contracts/1150 §2): this account stands first, under a title of its own; pressed, it opens the room of one's own as another's opens theirs.
  const own = useOwnFace(accountUid), selfShown = !showArchived && (!query || savedMatches(query, own.name))
  const ordered = [...(selfShown ? [accountUid] : []), ...[...favorites, ...others].map(item => item.uid)]
  const openRow = (uid: string): void => { close(); if (uid === accountUid) void openSavedChat(accountUid).catch(reason => controller.toast(errorText(reason, tr('저장한 메시지를 열지 못했습니다.')), 'error')); else void openContactChat(accountUid, uid) }
  const openSelfMenu = (point: { x: number; y: number }): void => popupMenu.open(point, [
    { label: tr('메시지 보내기'), icon: <MessageCircle size={18} />, onSelect: () => openRow(accountUid) },
    { label: tr('프로필 편집'), icon: <CircleUser size={18} />, onSelect: () => { close(); showSettingsBox(accountUid, 'profile') } }
  ])
  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => { setPicked(null) }, [query, showArchived, byPresence])
  useEffect(() => { if (picked) listRef.current?.querySelector<HTMLElement>(`[data-uid="${CSS.escape(picked)}"]`)?.scrollIntoView({ block: 'nearest' }) }, [picked])
  const flag = (uid: string, patch: { favorite?: boolean; archived?: boolean }): void => {
    void window.morse.setContactFlags(accountUid, uid, patch).catch(reason => controller.toast(errorText(reason, tr('변경하지 못했습니다.')), 'error'))
  }
  const openMenu = (uid: string, name: string, point: { x: number; y: number }): void => { const current = contacts.items.find(item => item.uid === uid); popupMenu.open(point, [
    { label: tr('메시지 보내기'), icon: <MessageCircle size={18} />, onSelect: () => { close(); void openContactChat(accountUid, uid) } },
    { label: current?.favorite ? tr('즐겨찾기 해제') : tr('즐겨찾기'), icon: <Heart size={18} />, onSelect: () => flag(uid, { favorite: !current?.favorite }) },
    { label: current?.archived ? tr('복원') : tr('보관'), icon: current?.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />, onSelect: () => flag(uid, { archived: !current?.archived }) },
    'separator',
    { label: tr('연락처 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => {
      void confirmBox({ title: tr('연락처 삭제'), text: tr('{0}님을 연락처에서 삭제할까요? 대화 기록은 유지됩니다.', [name]), confirm: tr('삭제'), danger: true }).then(ok => { if (ok) void deleteContactByUid(accountUid, uid, name) })
    } }
  ]) }
  const row = (contact: typeof rows[number]) => <button key={contact.uid} type="button" className={`peer-row${contact.uid === picked ? ' selected' : ''}`} data-uid={contact.uid} onClick={() => { close(); void openContactChat(accountUid, contact.uid) }}
    onContextMenu={event => { event.preventDefault(); openMenu(contact.uid, contact.displayName, pointFor(event, event.currentTarget)) }}>
    <ContactAvatar contact={contact} />
    <span className="peer-row-text"><strong className="peer-row-name"><span className="ellipsis">{contact.displayName}</span>{contact.official && <OfficialMark kind={contact.official} />}</strong><ContactStatus uid={contact.uid} original={contact.originalName && contact.originalName !== contact.displayName ? contact.originalName : null} /></span>
    {contact.favorite && <Heart size={15} className="peer-row-star" aria-label={tr('즐겨찾기')} />}
  </button>
  return <Box title={showArchived ? tr('보관된 연락처') : tr('연락처')} width={400} className="contacts-box" onClose={close} buttons={<>
    {showArchived ? <button className="button flat" onClick={() => setShowArchived(false)}>{tr('모든 연락처')}</button>
      : <>
        <button className="button flat" onClick={() => showInviteBox(accountUid)}><Link2 size={18} />{tr('친구 초대')}</button>
        <button className="button flat" onClick={() => showAddContactBox(accountUid)}><UserPlus size={18} />{tr('연락처 추가')}</button>
      </>}
    <button className="button flat" onClick={close}>{tr('닫기')}</button>
  </>}>
    <div className="contacts-search-row">
      <label className="search-field"><Search size={16} /><input value={query} maxLength={200} placeholder={tr('연락처 검색')} data-autofocus onChange={event => { setQuery(event.target.value); listRef.current?.scrollTo({ top: 0 }) }} onKeyDown={event => {
        // While letters are being put together the keys are the input method's (its list of choices moves with ↑↓).
        if (composingKey(event.nativeEvent)) return
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setPicked(pickStep(ordered, picked, event.key === 'ArrowDown' ? 1 : -1)); return }
        if (event.key === 'Enter') { const uid = picked ?? (query ? ordered[0] : undefined); if (uid) { event.preventDefault(); openRow(uid) } return }
        if (clearsSearch(event.key, query)) { event.preventDefault(); event.stopPropagation(); setQuery('') } }} /></label>
      <button type="button" className="icon-button" aria-label={byPresence ? tr('이름 순으로 보기') : tr('마지막 접속 순으로 보기')} title={byPresence ? tr('이름 순으로 보기') : tr('마지막 접속 순으로 보기')}
        onClick={() => setByPresence(value => !value)}>{byPresence ? <ArrowDownAZ size={18} /> : <Clock3 size={18} />}</button>
    </div>
    {/* P2 gaps-57 1-1 (peer_list_box.cpp:246-249): a search moves the list to its top. */}
    <AvatarScope accountUid={accountUid} enabled surface="contacts">
      <div ref={listRef} className="peer-list tall">
        {selfShown && <><div className="section-label">{tr('내 프로필')}</div>
          <button type="button" className={`peer-row${picked === accountUid ? ' selected' : ''}`} data-uid={accountUid} onClick={() => openRow(accountUid)}
            onContextMenu={event => { event.preventDefault(); openSelfMenu(pointFor(event, event.currentTarget)) }}>
            <SelfAvatar accountUid={accountUid} size={42} />
            <span className="peer-row-text"><strong className="peer-row-name"><SelfName name={own.name} /></strong>{own.bio && <small className="ellipsis">{own.bio}</small>}</span>
          </button></>}
        {contacts.status === 'error' ? <ReadFailed text={contacts.message || tr('연락처를 불러오지 못했습니다.')} again={() => readContactsAgain(accountUid)} />
          : contacts.status !== 'ready' ? <div className="empty-state"><Spinner size={22} /></div>
          : !rows.length && !(query && selfShown) && !(searchedId && !showArchived) ? <div className="empty-state">{query ? tr('검색 결과가 없습니다.') : showArchived ? tr('보관된 연락처가 없어요') : tr('아직 연락처가 없습니다. Morse ID로 친구를 추가해 보세요.')}</div>
            : <>
              {favorites.length > 0 && <><div className="section-label">{tr('즐겨찾기')}</div>{favorites.map(row)}<div className="section-label">{tr('모든 연락처')}</div></>}
              {selfShown && !favorites.length && others.length > 0 && <div className="section-label">{tr('모든 연락처')}</div>}
              {/* #1015 (the user, 12-26): by name with no letters between; they were P2 gaps-10 #6. */}
              {others.map(row)}
            </>}
        {!showArchived && <ExternalContact accountUid={accountUid} query={query} close={close} />}
        {!showArchived && !query && archivedCount > 0 && <button type="button" className="peer-row archive-row" onClick={() => setShowArchived(true)}>
          <span className="avatar avatar-archive" style={{ width: 40, height: 40 }}><Archive size={20} /></span>
          <span className="peer-row-text"><strong>{tr('보관된 연락처')}</strong><small>{tr('{0}명', [archivedCount])}</small></span>
        </button>}
      </div>
    </AvatarScope>
  </Box>
}

export function showContactsBox(accountUid: string): void {
  controller.showLayer(close => <ContactsBox accountUid={accountUid} close={close} />)
}
