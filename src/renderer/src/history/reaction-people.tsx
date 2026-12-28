import { controller } from '../app/ui'
import { desktop, dialogById } from '../app/store'
import type { DialogSummary } from '../../../shared/model'
import { Box } from '../ui/layers'
import { UserAvatar } from '../ui/user-avatar'
import { Avatar } from '../ui/avatar'
import type { ReactionPerson } from '../../../shared/message-actions'
import { tr } from '../../../shared/i18n'

// Who reacted, as the room shows them: a channel's own picture for one who speaks there as it (#444), else the person's.
export function ReactorAvatar({ user, size, roomOnly }: { user: ReactionPerson; size: number; roomOnly?: boolean }) {
  return user.channel ? <Avatar name={user.name} url={user.channel.photo} size={size} kind="channel" /> : <UserAvatar uid={user.uid} name={user.name} size={size} roomOnly={roomOnly} />
}

// Decide-86 R3 (iOS MorseReactionParticipants.swift:224): the room's withdrawn accounts — a group's withdrawnUids, a 1:1's
// deleted peer — are rows only.
export function withdrawnIn(dialog: Pick<DialogSummary, 'kind' | 'participantUids' | 'peerDeleted' | 'withdrawnUids'> | null, self: string): Set<string> {
  if (!dialog) return new Set()
  const peers = dialog.kind === 'direct' && dialog.peerDeleted ? dialog.participantUids.filter(uid => uid !== self) : []
  return new Set([...(dialog.withdrawnUids ?? []), ...peers])
}
const withdrawnOf = (chatId: string | undefined, self: string): Set<string> => withdrawnIn(chatId ? dialogById(desktop.value, chatId) : null, self)

// iOS MorseReactionParticipantsView ("❤️ · N"): who chose this reaction, opened from its chip's menu. B266: each one
// opens as a person (tdesktop's reactions list → showPeerInfo) — not this account, and not in a channel's discussion room
// (`people: false`), whose people are the room's own copies only — their pictures too (#445b). One who is a channel here
// opens the channel, as the room's header does (#444, Decide-86 R6).
export function showReactionPeople(emoji: string, count: number, users: ReactionPerson[], self: string, people = true, chatId?: string): void {
  const gone = withdrawnOf(chatId, self)
  controller.showLayer(close => <Box title={`${emoji} · ${count}`} width={340} onClose={close} buttons={<button className="button flat" onClick={close}>{tr('닫기')}</button>}>
    <div className="reaction-people">
      {users.map(user => {
        const row = <><ReactorAvatar user={user} size={36} roomOnly={!people} /><span className="ellipsis">{user.name}</span><span className="reaction-people-emoji">{emoji}</span></>
        return people && user.uid !== self && !gone.has(user.uid) ? <button key={user.uid} type="button" className="reaction-people-row" onClick={() => { close(); if (user.channel) controller.openChannelInfo(user.channel.id); else controller.openPersonInfo(user.uid, user.name) }}>{row}</button>
          : <div key={user.uid} className="reaction-people-row">{row}</div>
      })}
      {count > users.length && <p className="box-note">{tr('외 {0}명', [count - users.length])}</p>}
    </div>
  </Box>)
}

// P2 gaps-19 ★2 (history_view_context_menu.cpp:1940-1942 · :2508 AddWhoReactedAction → showAllChosen): the message menu's «N명 반응» —
// everyone who reacted, one row per person and reaction, each with its emoji; the count is the reactions' total (a person the server did
// not name is counted, not shown — «외 N명»).
// Whom each row shows, and what it opens, are showReactionPeople's (#444, #445b).
type Reacted = { emoji: string; count: number; users?: ReactionPerson[] }
export function reactedCount(reactions: readonly Reacted[]): number { return reactions.reduce((sum, reaction) => sum + reaction.count, 0) }
export function showAllReactionPeople(reactions: readonly Reacted[], self: string, people = true, chatId?: string): void {
  const gone = withdrawnOf(chatId, self)
  const rows = reactions.flatMap(reaction => (reaction.users ?? []).map(user => ({ ...user, emoji: reaction.emoji })))
  const count = reactedCount(reactions)
  controller.showLayer(close => <Box title={tr('{0}명 반응', [count])} width={340} onClose={close} buttons={<button className="button flat" onClick={close}>{tr('닫기')}</button>}>
    <div className="reaction-people">
      {rows.map(user => {
        const row = <><ReactorAvatar user={user} size={36} roomOnly={!people} /><span className="ellipsis">{user.name}</span><span className="reaction-people-emoji">{user.emoji}</span></>
        return people && user.uid !== self && !gone.has(user.uid) ? <button key={`${user.uid}:${user.emoji}`} type="button" className="reaction-people-row" onClick={() => { close(); if (user.channel) controller.openChannelInfo(user.channel.id); else controller.openPersonInfo(user.uid, user.name) }}>{row}</button>
          : <div key={`${user.uid}:${user.emoji}`} className="reaction-people-row">{row}</div>
      })}
      {count > rows.length && <p className="box-note">{tr('외 {0}명', [count - rows.length])}</p>}
    </div>
  </Box>)
}
