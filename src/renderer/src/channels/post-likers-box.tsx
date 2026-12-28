import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { contactMatches } from '../../../shared/dialog-search'
import type { ContactSummary } from '../../../shared/contacts'
import { useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { Avatar, AvatarScope, PeerAvatar } from '../ui/avatar'
import { ReadFailed, Spinner } from '../ui/controls'
import { Box } from '../ui/layers'
import { tr } from '../../../shared/i18n'

// iOS PostLikersView: «좋아요 N», searchable by name or by the @id a row shows (#595: a contact's masked one by the whole of it).
const noContacts: ContactSummary[] = []
function PostLikersBox({ accountUid, channelId, postId, close }: { accountUid: string; channelId: string; postId: string; close(): void }) {
  const [requestId] = useState(() => crypto.randomUUID()), [query, setQuery] = useState(''), [error, setError] = useState(''), [asked, setAsked] = useState(0)
  const value = useDesktop(snapshot => snapshot?.postLikers?.requestId === requestId ? snapshot.postLikers : null)
  useEffect(() => {
    setError('')
    void window.morse.openPostLikers(accountUid, { requestId, channelId, postId }).catch(reason => setError(errorText(reason, tr('목록을 불러오지 못했어요.'))))
    return () => { void window.morse.closePostLikers(accountUid, requestId).catch(() => {}) }
  }, [accountUid, requestId, channelId, postId, asked])
  const contacts = useDesktop(snapshot => snapshot?.contacts?.items ?? noContacts)
  const items = (value?.items ?? []).filter(item => contactMatches(item.uid === accountUid ? { displayName: item.name, userId: item.handle, idShown: true }
    : { ...contacts.find(contact => contact.uid === item.uid), displayName: item.name }, query))
  return <Box title={tr('좋아요 {0}', [value?.items.length ?? '']).trim()} width={380} onClose={close} buttons={<button className="button flat" onClick={close}>{tr('닫기')}</button>}>
    <label className="search-field"><Search size={16} /><input value={query} maxLength={100} placeholder={tr('검색')} onChange={event => setQuery(event.target.value)} /></label>
    {error || (value?.status === 'ready' && value.partial && !value.items.length) ? <ReadFailed text={error || tr('목록을 불러오지 못했어요.')} again={() => setAsked(count => count + 1)} /> : !value || value.status === 'loading' ? <div className="empty-state"><Spinner size={20} /></div>
      // iOS PostLikersView: nobody yet, or nobody by that name (#1093: the box stayed blank).
      : !items.length ? <div className="empty-state">{value.items.length ? tr('검색 결과가 없어요') : tr('아직 좋아요가 없어요')}</div>
      : <AvatarScope accountUid={accountUid} enabled surface="channels"><div className="peer-list">{items.map(item => {
        const row = <>{item.channel ? <PeerAvatar id={channelId} name={item.name} image={item.photo} size={40} kind="channel" surface="channels" />
          : <Avatar name={item.name} url={item.photo?.status === 'ready' ? item.photo.url : null} size={40} />}
          <span className="peer-row-text"><strong className="ellipsis">{item.name}</strong>{item.handle && <small>@{item.handle}</small>}</span></>
        // B266: each one who liked the post opens as a person, over the channel — not this account, and not a person in
        // private mode, whom this list shows as «비공개 사용자» (session postLikers: isPrivate, not a contact).
        // #447: the channel's owner is the channel, and opens it.
        if (item.channel) return <button key={item.uid} type="button" className="peer-row" onClick={() => { close(); controller.openChannelInfo(channelId) }}>{row}</button>
        return item.uid !== accountUid && !item.private ? <button key={item.uid} type="button" className="peer-row" onClick={() => { close(); controller.openPersonInfo(item.uid, item.name) }}>{row}</button>
          : <div key={item.uid} className="peer-row static">{row}</div>
      })}</div></AvatarScope>}
    {value?.partial && value.items.length > 0 && <p className="box-note">{tr('일부 사용자 정보를 불러오지 못했어요.')}</p>}
  </Box>
}

export function showPostLikers(accountUid: string, channelId: string, postId: string): void {
  controller.showLayer(close => <PostLikersBox accountUid={accountUid} channelId={channelId} postId={postId} close={close} />)
}
