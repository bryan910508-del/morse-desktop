import { useMemo, useState, type ReactNode } from 'react'
import { PeerRowName } from '../ui/official-mark'
import { Search, X } from 'lucide-react'
import type { ContactSummary } from '../../../shared/contacts'
import { contactMatches } from '../../../shared/dialog-search'
import { useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { AvatarScope } from '../ui/avatar'
import { ReadFailed, RoundCheck, Spinner } from '../ui/controls'
import { ContactAvatar } from '../ui/user-avatar'
import { tr } from '../../../shared/i18n'
import { clearsSearch, pickClearsSearch } from '../ui/search-keys'
import { composingKey } from '../../../shared/shortcuts'

const noContacts: ContactSummary[] = []

export { ContactAvatar } from '../ui/user-avatar'

// #1093: a refused or unreadable list ends its listen (Contacts.refresh starts it anew); with no line, or while a contact is being saved, main
// refuses it and says why.
export const readContactsAgain = (accountUid: string): void => {
  void window.morse.refreshContacts(accountUid).catch(reason => controller.toast(errorText(reason, tr('연락처를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')), 'error'))
}
export function useContactList(): { status: 'loading' | 'ready' | 'error'; items: ContactSummary[]; message: string } {
  const status = useDesktop(state => state?.contacts?.status ?? 'loading')
  const items = useDesktop(state => state?.contacts?.items ?? noContacts)
  const message = useDesktop(state => state?.contacts?.message ?? '')
  return { status, items, message }
}

// PeerListBox content: search, selected chips and a contact list with round checks.
// P2 gaps-10 #10 (add_participants_box.cpp:874-879): `members` stay in the list, checked and not to be pressed — unlike `exclude`.
export function PeerPicker({ accountUid, selected, onToggle, exclude, members, max, disabled, chips = true, trailing }: {
  accountUid: string; selected: string[]; onToggle(uid: string): void; exclude?: ReadonlySet<string>; members?: ReadonlySet<string>; max?: number; disabled?: boolean; chips?: boolean
  trailing?(contact: ContactSummary): ReactNode
}) {
  const contacts = useContactList()
  const [query, setQuery] = useState('')
  const byId = useMemo(() => new Map(contacts.items.map(item => [item.uid, item])), [contacts.items])
  const rows = useMemo(() => contacts.items.filter(item => !exclude?.has(item.uid) && contactMatches(item, query)), [contacts.items, exclude, query])
  const full = max !== undefined && selected.length >= max
  return <div className="peer-picker">
    <label className="search-field"><Search size={16} /><input value={query} maxLength={200} placeholder={tr('이름으로 찾기')} data-autofocus onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (clearsSearch(event.key, query)) { event.preventDefault(); event.stopPropagation(); setQuery('') }
      else if (event.key === 'Enter' && rows[0] && !composingKey(event.nativeEvent)) { event.preventDefault(); const first = rows[0]
        if (!disabled && !members?.has(first.uid) && (selected.includes(first.uid) || !full)) { if (pickClearsSearch(!selected.includes(first.uid), event.shiftKey)) setQuery(''); onToggle(first.uid) } } }} /></label>
    {chips && selected.length > 0 && <div className="peer-chips">{selected.map(uid => <button key={uid} type="button" className="peer-chip" disabled={disabled} onClick={() => onToggle(uid)}>
      <span className="ellipsis">{byId.get(uid)?.displayName ?? tr('선택한 사용자')}</span><X size={12} />
    </button>)}</div>}
    <AvatarScope accountUid={accountUid} enabled surface="contacts">
      <div className="peer-list">
        {contacts.status === 'error' ? <ReadFailed text={contacts.message || tr('연락처를 불러오지 못했습니다.')} again={() => readContactsAgain(accountUid)} />
          : contacts.status !== 'ready' ? <div className="empty-state"><Spinner size={22} /></div>
          : !rows.length ? <div className="empty-state">{query ? tr('검색 결과가 없습니다.') : tr('선택할 수 있는 연락처가 없습니다.')}</div>
            : rows.map(contact => {
              const member = members?.has(contact.uid) === true, checked = member || selected.includes(contact.uid)
              return <button key={contact.uid} type="button" className="peer-row" aria-pressed={checked} disabled={disabled || member || (!checked && full)} onClick={event => { if (pickClearsSearch(!checked, event.shiftKey)) setQuery(''); onToggle(contact.uid) }}>
                <ContactAvatar contact={contact} />
                <span className="peer-row-text"><PeerRowName name={contact.displayName} official={contact.official} />{contact.originalName && contact.originalName !== contact.displayName && <small className="ellipsis">{contact.originalName}</small>}</span>
                {trailing?.(contact)}
                <RoundCheck checked={checked} />
              </button>
            })}
      </div>
    </AvatarScope>
  </div>
}
