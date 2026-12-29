import { useState } from 'react'
import { Check, Lock, X } from 'lucide-react'
import type { ChatMessage, MessagePoll } from '../../../shared/model'
import { pollBars, pollMark, pollOrder, pollShares, pollShowsResults, pollTakesVote, quizAnswerWrong, wrongAnswerRoll, wrongAnswerRollMs } from '../../../shared/poll-results'
import { tr } from '../../../shared/i18n'
import { votePoll } from './message-overlay'
import { showPollResults } from './poll-results-box'
import { effectivePowerSaving } from '../app/power-saving'

// 투표 카드. 계약은 MorseIOS docs/attachment-contract-contact-poll-2026-09-24.md 다.
//
// 카드 전체를 버튼으로 감싸지 않는다. 투표 카드 안에는 선택지 버튼이 들어가고, 버튼 안의 버튼은 눌리지
// 않는다 — 채널 게시물 카드가 사진과 본문 두 개로 나뉘어 있는 것과 같은 이유다.

// #927 C22: the bubble rolls once for the wrong answer pressed here (poll-results.ts), not when animations are off (tdesktop anim::Disabled).
function rollBubble(option: HTMLElement): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || effectivePowerSaving('reduceMessageAnimations')) return
  option.closest<HTMLElement>('.bubble')?.animate(wrongAnswerRoll(), { duration: wrongAnswerRollMs, easing: 'linear' })
}

export function PollCard({ accountUid, message, poll }: { accountUid: string; message: ChatMessage; poll: MessagePoll }) {
  const showResults = pollShowsResults(poll.mine, poll.closed)
  const bars = pollBars(poll.voteCounts, poll.totalVoters), shares = pollShares(poll.voteCounts)
  const chosen = new Set(poll.mine ?? [])
  // backlog #203: a poll takes a vote while this account has none in it — once voted, it shows the results and its options are not
  // buttons (tdesktop Poll::canVote); a vote is changed by taking it back first from the menu («투표 취소»). A closed poll takes none.
  const votable = !message.alone && pollTakesVote(poll, Boolean(message.version))
  // #1192: until this account's answer is read the places to press are not drawn, as it may be one already answered.
  const unread = poll.mine === null && Boolean(message.version)
  // #1192 11, as on the iPhone (MorsePollBubble.swift showsViewVotes): who chose what, in the count's place — the button says the count itself.
  const named = showResults && !poll.anonymous && poll.totalVoters > 0
  // Telegram sends a single answer the moment it is tapped, and lets several be chosen and sent
  // together when the poll allows it (ChatMessagePollBubbleContentNode: one tap votes, «Vote» submits).
  const [picked, setPicked] = useState<number[] | null>(null)
  const [busy, setBusy] = useState(false)
  const send = (options: number[]): void => {
    if (busy) return
    setBusy(true); setPicked(null)
    void votePoll(accountUid, message, options).finally(() => setBusy(false))
  }
  const choose = (index: number): void => {
    if (!votable || busy) return
    if (!poll.multipleAnswers || poll.quiz) { send([index]); return }
    setPicked(current => { const next = new Set(current ?? []); if (next.has(index)) next.delete(index); else next.add(index); return [...next].sort((a, b) => a - b) })
  }
  const waiting = picked !== null && picked.length > 0
  return <div className="attachment-card poll-card" data-message-id={message.id}>
    <strong className="poll-card-question">{poll.question}</strong>
    <span className="poll-card-kind">
      {poll.quiz ? tr('퀴즈') : poll.anonymous ? tr('익명 투표') : tr('공개 투표')}
      {poll.multipleAnswers && !poll.quiz ? ` · ${tr('복수 선택')}` : ''}
      {poll.closed ? ` · ${tr('종료됨')}` : ''}
    </span>
    <ol className="poll-card-options">
      {pollOrder(poll.options.length, poll.shuffleOptions, accountUid, message.id, message.senderId === accountUid).map(index => {
        const option = poll.options[index]!, bar = bars[index]
        // 퀴즈의 정답은 결과를 볼 수 있을 때만 드러낸다.
        const correct = poll.quiz && showResults && poll.correctOption === index
        const mark = showResults ? pollMark(poll, index) : null
        const marked = picked !== null ? picked.includes(index) : chosen.has(index)
        const line = <>
          <span className="poll-card-option-line">
            {/* As on the phones: before an answer its place to press — round for one answer, square for several — and then its share. */}
            {!showResults && <span className={`poll-card-choice${poll.multipleAnswers && !poll.quiz ? ' several' : ''}${unread ? ' unread' : ''}`} aria-hidden="true">{marked && <Check size={12} strokeWidth={3} />}</span>}
            {showResults && <span className="poll-card-option-percent">{bar?.percent ?? 0}%</span>}
            <span className="poll-card-option-text">{option}</span>
            {showResults && (bar?.count ?? 0) > 0 && <span className="poll-card-option-votes">{bar!.count}</span>}
          </span>
          {showResults && <span className="poll-card-bar-line">{mark && <span className={`poll-card-mark ${mark}${poll.multipleAnswers && !poll.quiz ? ' several' : ''}`}>{mark === 'wrong' ? <X size={10} strokeWidth={3} /> : <Check size={10} strokeWidth={3} />}</span>}
            <span className="poll-card-bar"><span className="poll-card-bar-fill" style={{ width: `${Math.round((shares[index] ?? 0) * 1000) / 10}%` }} /></span></span>}
        </>
        return <li key={index} className={`poll-card-option${marked ? ' picked' : ''}${correct ? ' correct' : ''}${mark === 'wrong' ? ' wrong' : ''}`}>
          {votable ? <button type="button" className="poll-card-option-button" disabled={busy} aria-pressed={marked}
            onClick={event => { event.stopPropagation(); if (!busy && quizAnswerWrong(poll, index)) rollBubble(event.currentTarget); choose(index) }}>{line}</button> : line}
        </li>
      })}
    </ol>
    {(votable || (unread && !poll.closed)) && (poll.multipleAnswers && !poll.quiz) && <button type="button" className="poll-card-vote" disabled={busy || !waiting}
      onClick={event => { event.stopPropagation(); if (picked) send(picked) }}>{tr('투표하기')}</button>}
    {named && <button type="button" className="poll-card-vote" onClick={event => { event.stopPropagation(); showPollResults(accountUid, message, poll) }}>{tr('결과 보기 ({0})', [poll.totalVoters])}</button>}
    {!named && <small className="poll-card-total">
      {poll.totalVoters > 0 ? tr('{0}명 참여', [poll.totalVoters]) : poll.closed ? tr('아무도 투표하지 않았어요') : tr('첫 번째로 투표해 보세요')}
      {poll.anonymous && <> · <Lock size={11} />{tr('익명')}</>}
    </small>}
  </div>
}
