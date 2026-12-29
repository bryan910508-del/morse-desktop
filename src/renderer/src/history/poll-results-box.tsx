import { useEffect, useState } from 'react'
import { pollBars, pollOrder } from '../../../shared/poll-results'
import type { ChatMessage, MessagePoll, PollVoters } from '../../../shared/model'
import { controller } from '../app/ui'
import { desktop, dialogById } from '../app/store'
import { errorText, savedFromTime } from '../app/format'
import { Box } from '../ui/layers'
import { Spinner } from '../ui/controls'
import { UserAvatar } from '../ui/user-avatar'
import { withdrawnIn } from './reaction-people'
import { tr } from '../../../shared/i18n'

// #1192 11 (contracts/1191-polls-on.md; the phones' MorsePollResultsView.swift): who chose what in a poll that shows it — one part for each answer with votes,
// in the card's order, the newest vote first, ten names and the rest behind «더 보기». A person opens as in the list of who read a message.
const firstShown = 10
function PollResultsBox({ accountUid, message, poll, people, close }: { accountUid: string; message: ChatMessage; poll: MessagePoll; people: boolean; close(): void }) {
  const [read, setRead] = useState<PollVoters | null>(null), [open, setOpen] = useState<ReadonlySet<number>>(new Set())
  const gone = withdrawnIn(dialogById(desktop.value, message.chatId), accountUid)
  useEffect(() => {
    let alive = true
    void window.morse.pollVoters(accountUid, message.chatId, message.id).then(value => { if (alive) setRead(value) }, reason => { if (alive) { controller.toast(errorText(reason, tr('목록을 불러오지 못했습니다.')), 'error'); close() } })
    return () => { alive = false }
  }, [accountUid, message.chatId, message.id])
  // The numbers the list was read with, so the names and the shares say the same.
  const bars = pollBars(read?.voteCounts ?? poll.voteCounts, read?.totalVoters ?? poll.totalVoters)
  return <Box title={tr('투표 결과')} width={380} className="poll-results-box" onClose={close} buttons={<button className="button flat" onClick={close}>{tr('닫기')}</button>}>
    <strong className="poll-results-question">{poll.question}</strong>
    <div className="peer-list">{read === null ? <div className="empty-state"><Spinner size={22} /></div>
      : !read.voters.length ? <div className="empty-state">{tr('아직 투표한 사람이 없어요')}</div>
      : pollOrder(poll.options.length, poll.shuffleOptions, accountUid, message.id, message.senderId === accountUid).map(option => {
        const voters = read.voters.filter(voter => voter.options.includes(option)), shown = open.has(option) ? voters : voters.slice(0, firstShown)
        return voters.length > 0 && <section key={option} aria-label={poll.options[option]}>
          <h3 className="poll-results-option"><span className="ellipsis">{poll.options[option]}</span><span>{bars[option]?.percent ?? 0}%</span><small>{tr('{0}명 투표', [voters.length])}</small></h3>
          {shown.map(voter => {
            const row = <><UserAvatar uid={voter.uid} name={voter.name} size={36} roomOnly={!people} /><span className="peer-row-text"><strong className="ellipsis">{voter.name}</strong></span>
              {voter.at !== null && <small className="poll-results-time">{savedFromTime(voter.at)}</small>}</>
            return people && voter.uid !== accountUid && !gone.has(voter.uid) ? <button key={voter.uid} type="button" className="peer-row" onClick={() => { close(); controller.openPersonInfo(voter.uid, voter.name) }}>{row}</button>
              : <div key={voter.uid} className="peer-row">{row}</div>
          })}
          {voters.length > shown.length && <button type="button" className="button flat poll-results-more" onClick={() => setOpen(current => new Set([...current, option]))}>{tr('더 보기 ({0})', [voters.length - shown.length])}</button>}
        </section>
      })}</div>
  </Box>
}
export function showPollResults(accountUid: string, message: ChatMessage, poll: MessagePoll): void {
  const discussion = Boolean(dialogById(desktop.value, message.chatId)?.channelId)
  controller.showLayer(close => <PollResultsBox accountUid={accountUid} message={message} poll={poll} people={!discussion} close={close} />)
}
