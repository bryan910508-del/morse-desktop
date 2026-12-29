// #761: who was taken out of a channel's discussion room, newest first, each with «차단 해제» (the iPhone's form: nothing more is asked; the row goes when the server
// has answered). Telegram: «Removed users» of a group (tdesktop edit_participants_box.cpp, Role::Kicked), where an admin who may ban unbans.
import { useEffect, useState } from 'react'
import { tr } from '../../../shared/i18n'
import type { DiscussionBan } from '../../../shared/discussion-bans'
import { errorText } from '../app/format'
import { controller } from '../app/ui'
import { trackWrite } from '../app/drafts'
import { Spinner } from '../ui/controls'
import { Box } from '../ui/layers'
import { UserAvatar } from '../ui/user-avatar'

function DiscussionBansBox({ accountUid, channelId, close }: { accountUid: string; channelId: string; close(): void }) {
  const [people, setPeople] = useState<DiscussionBan[] | null>(null), [error, setError] = useState(''), [asked, setAsked] = useState(0), [busy, setBusy] = useState<readonly string[]>([])
  useEffect(() => {
    let alive = true
    setError('')
    void window.morse.discussionBans(accountUid, channelId).then(rows => { if (alive) setPeople(rows) }, reason => { if (alive) setError(errorText(reason, tr('목록을 불러오지 못했습니다.'))) })
    return () => { alive = false }
  }, [accountUid, channelId, asked])
  async function restore(person: DiscussionBan, name: string): Promise<void> {
    if (busy.includes(person.uid)) return
    setBusy(all => [...all, person.uid])
    try {
      await trackWrite(window.morse.restoreDiscussionMember(accountUid, { channelId, uid: person.uid }))
      setPeople(all => all?.filter(each => each.uid !== person.uid) ?? null)
      controller.toast(tr('{0}님이 토론방에 다시 참여할 수 있어요', [name]))
    } catch (reason) { controller.toast(errorText(reason, tr('바꾸지 못했어요. 연결을 확인해 주세요.')), 'error') }
    finally { setBusy(all => all.filter(uid => uid !== person.uid)) }
  }
  return <Box title={tr('차단한 사람')} width={400} onClose={close}>
    {error ? <div className="empty-state">{error}<button type="button" className="button secondary" onClick={() => setAsked(count => count + 1)}>{tr('다시 시도')}</button></div>
      : !people ? <div className="empty-state"><Spinner size={22} /></div>
      : !people.length ? <div className="empty-state">{tr('차단한 사람이 없어요')}</div>
      : <>
        <p className="box-note">{tr('차단을 해제해도 저절로 들어오지는 않아요. 본인이 토론방에 다시 참여할 수 있게 돼요.')}</p>
        <div className="peer-list tall">{people.map(person => {
          const name = person.name || tr('알 수 없는 사용자'), waiting = busy.includes(person.uid)
          return <div key={person.uid} className="peer-row">
            <UserAvatar uid={person.uid} name={name} size={42} roomOnly />
            <span className="peer-row-text"><strong className="ellipsis">{name}</strong></span>
            <button type="button" className="button flat" aria-label={`${name}, ${tr('차단 해제')}`} disabled={waiting} onClick={() => { void restore(person, name) }}>{waiting ? <Spinner size={14} /> : tr('차단 해제')}</button>
          </div>
        })}</div>
      </>}
  </Box>
}
export function showDiscussionBansBox(accountUid: string, channelId: string): void {
  controller.showLayer(close => <DiscussionBansBox accountUid={accountUid} channelId={channelId} close={close} />)
}
