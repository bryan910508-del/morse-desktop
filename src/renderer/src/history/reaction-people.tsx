import { controller } from '../app/ui'
import { Box } from '../ui/layers'
import { UserAvatar } from '../ui/user-avatar'
import { Avatar } from '../ui/avatar'
import type { ReactionPerson } from '../../../shared/message-actions'
import { tr } from '../../../shared/i18n'

// Who reacted, as the room shows them: a channel's own picture for one who speaks there as it (#444), else the person's.
export function ReactorAvatar({ user, size, roomOnly }: { user: ReactionPerson; size: number; roomOnly?: boolean }) {
  return user.channel ? <Avatar name={user.name} url={user.channel.photo} size={size} kind="channel" /> : <UserAvatar uid={user.uid} name={user.name} size={size} roomOnly={roomOnly} />
}

// iOS MorseReactionParticipantsView ("❤️ · N"): who chose this reaction, opened from its chip's menu. B266: each one
// opens as a person (tdesktop's reactions list → showPeerInfo) — not this account, and not in a channel's discussion room
// (`people: false`), whose people are the room's own copies only — their pictures too (#445b). One who is a channel here
// opens the channel, as the room's header does (#444, Decide-86 R6).
export function showReactionPeople(emoji: string, count: number, users: ReactionPerson[], self: string, people = true): void {
  controller.showLayer(close => <Box title={`${emoji} · ${count}`} width={340} onClose={close} buttons={<button className="button flat" onClick={close}>{tr('닫기')}</button>}>
    <div className="reaction-people">
      {users.map(user => {
        const row = <><ReactorAvatar user={user} size={36} roomOnly={!people} /><span className="ellipsis">{user.name}</span><span className="reaction-people-emoji">{emoji}</span></>
        return people && user.uid !== self ? <button key={user.uid} type="button" className="reaction-people-row" onClick={() => { close(); if (user.channel) controller.openChannelInfo(user.channel.id); else controller.openPersonInfo(user.uid, user.name) }}>{row}</button>
          : <div key={user.uid} className="reaction-people-row">{row}</div>
      })}
      {count > users.length && <p className="box-note">{tr('외 {0}명', [count - users.length])}</p>}
    </div>
  </Box>)
}
