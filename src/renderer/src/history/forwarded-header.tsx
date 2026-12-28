import type { ForwardInfo } from '../../../shared/model'
import { forwardHeaderOf, type ForwardAction } from '../../../shared/forward'
import { tr } from '../../../shared/i18n'
import { fullTime } from '../app/format'
import { useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { UserAvatar } from '../ui/user-avatar'

// B263: «Forwarded from {name}» at the top of a bubble, as tdesktop's paintForwardedInfo draws it after the sender's name
// and before the reply (history_view_message.cpp:2073-2078), with the original's date on hover (lng_forwarded_date).
// A sticker carries it too (media_unwrapped.cpp:180-181 drawSurrounding).
export function ForwardedHeader({ accountUid, forward, disabled, roomOnly }: { accountUid: string; forward: ForwardInfo; disabled?: boolean; roomOnly?: boolean }) {
  const uid = forward.fromUid ?? ''
  const self = useDesktop(snapshot => snapshot?.activeAccountUid ?? '')
  const contactName = useDesktop(snapshot => uid ? snapshot?.contacts?.items.find(contact => contact.uid === uid)?.displayName ?? '' : '')
  const { name, action } = forwardHeaderOf(forward, { self, contactName })
  const title = forward.date ? tr('원본: {0}', [fullTime(forward.date)]) : undefined
  // Two lines as on the phones: that it is a forward, then whose — with a small face where there is a person or a channel (an account that is gone has none).
  const face = forward.fromChannelId ? <UserAvatar uid={null} name={name} size={16} kind="channel" /> : uid || action?.kind === 'hidden' ? <UserAvatar uid={forward.hidden ? null : uid} name={name || '?'} size={16} roomOnly={roomOnly} /> : null
  const words = <><ForwardedKind /><span className="bubble-forward-from">{face}<span className="ellipsis">{name}</span></span></>
  if (!action || disabled) return <div className="bubble-forward from" title={title}>{words}</div>
  return <button type="button" className="bubble-forward from" title={title}
    onClick={event => { event.stopPropagation(); open(action, name) }}>{words}</button>
}

function ForwardedKind() { return <span className="bubble-forward-kind">{tr('전달됨')}</span> }
// One on its way does not know the name the server will give it (their privacy decides): the same two lines, the second empty, so nothing moves when it comes.
export function ForwardedOnItsWay() { return <div className="bubble-forward from"><ForwardedKind /><span className="bubble-forward-from" /></div> }

// The person's panel (B266), the channel's post, or the notice that the account was hidden.
function open(action: ForwardAction, name: string): void {
  if (action.kind === 'channel') controller.openChannel(action.channelId, action.postId)
  else if (action.kind === 'hidden') controller.toast(tr('이 계정은 사용자가 숨겼어요.'))
  else controller.openPersonInfo(action.uid, name)
}
