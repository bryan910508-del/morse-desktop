import type { MessagePoll } from './model'
// 투표 결과의 막대 길이. 공식 Telegram 은 각 선택지의 몫을 정수 퍼센트로 적고, 모자란 만큼만 나머지가
// 큰 순서로 채운다. 똑같이 나뉜 것끼리는 함께 오르거나 그대로 있어, 합이 100 이 아닐 때도 있다 (history_view_poll.cpp CountNicePercent / AdjustPercentCount).

export interface PollBar { index: number; count: number; percent: number }

export function pollBars(counts: readonly number[], totalVoters: number): PollBar[] {
  const safe = counts.map(count => Math.max(0, Math.trunc(count) || 0))
  // 분모는 «사람 수»다. 복수 선택 투표에서 표의 합은 사람 수보다 크고, 그때 각 몫은 «이 선택지를 고른
  // 사람의 비율»이라 합이 100 을 넘는다 — 공식 Telegram 이 그렇게 그린다 (history_view_poll.cpp
  // CountNicePercent 는 total 로 나누고, 100 맞추기(AdjustPercentCount)는 `left > 0 && left <= count`
  // 일 때만 한다). 표 합계로 나누면 단일 선택에서는 같고 복수 선택에서만 세 앱의 숫자가 갈린다.
  const total = Math.max(0, Math.trunc(totalVoters) || 0)
  if (total <= 0) return safe.map((count, index) => ({ index, count, percent: 0 }))
  const percent = safe.map(count => Math.floor((count * 100) / total))
  const left = 100 - percent.reduce((sum, value) => sum + value, 0)
  // 모자란 만큼만 나눠 준다. 남는 쪽(합이 100 을 넘는 복수 선택)은 그대로 둔다.
  if (left > 0 && left <= safe.length) {
    // tdesktop AdjustPercentCount (:142-169), as on the phones: the largest remainder first, and those that stand alike go up together or not at all —
    // three answers with a vote each are 33 · 33 · 33. One that divides exactly is right already.
    let room = left
    const order = safe.map((count, index) => ({ index, percent: percent[index]!, rest: count * 100 - percent[index]! * total })).sort((a, b) => b.rest - a.rest || a.percent - b.percent || a.index - b.index)
    for (let at = 0; at < order.length && order[at]!.rest;) {
      const alike = order.filter(entry => entry.rest === order[at]!.rest && entry.percent === order[at]!.percent)
      if (alike.length <= room) { room -= alike.length; for (const entry of alike) percent[entry.index] = entry.percent + 1 }
      at += alike.length
    }
  }
  return safe.map((count, index) => ({ index, count, percent: percent[index] ?? 0 }))
}

/** How full each bar is drawn: the most voted answer to the end, the rest against it — as on the phones (PollWire.kt shares(), MorsePollBubble). The number beside it stays the share of the voters. */
export function pollShares(counts: readonly number[]): number[] {
  const safe = counts.map(count => Math.max(0, Math.trunc(count) || 0)), highest = Math.max(0, ...safe)
  return safe.map(count => highest > 0 ? count / highest : 0)
}
/** The mark beside an answer once results show: one's own choice; in a quiz the right answer, and one's own wrong one (iOS marker(for:poll:)). */
export function pollMark(poll: Pick<MessagePoll, 'quiz' | 'correctOption' | 'mine'>, index: number): 'chosen' | 'correct' | 'wrong' | null {
  const chosen = poll.mine?.includes(index) ?? false
  if (poll.quiz && poll.correctOption !== null) return index === poll.correctOption ? 'correct' : chosen ? 'wrong' : null
  return chosen ? 'chosen' : null
}

/** The order this reader sees the answers in (#1192; iOS MorsePoll.displayOrder, Android PollOptionOrder — the same order on every device): with «선택지 섞기» everyone
 * but the sender has one of their own, by the CRC-32 of the reader, the answer's stored place and the message. Votes and results keep the stored place. */
export function pollOrder(count: number, shuffle: boolean, viewerUid: string, messageId: string, own: boolean): number[] {
  const natural = Array.from({ length: count }, (_, index) => index)
  if (!shuffle || own || !viewerUid) return natural
  const keys = natural.map(index => crc32(new TextEncoder().encode(`${viewerUid}${index}${messageId}`)))
  return natural.sort((a, b) => keys[a]! - keys[b]! || a - b)
}
function crc32(bytes: Uint8Array): number {
  let crc = 0xFFFFFFFF
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xEDB88320 ^ (crc >>> 1) : crc >>> 1 }
  return (crc ^ 0xFFFFFFFF) >>> 0
}

/** 결과를 보여줄 때인가. 내가 표를 넣었거나, 닫혔거나, 퀴즈에서 답을 골랐을 때다. */
export function pollShowsResults(mine: readonly number[] | null, closed: boolean): boolean {
  return closed || (mine !== null && mine.length > 0)
}

/**
 * 표를 받을 때인가 (backlog #203). 내 표가 이미 있으면 결과만 보이고 선택지는 단추가 아니다 — tdesktop Poll::canVote
 * = !showVotes() && !_voted (history_view_poll.cpp:2329-2334). 다시 고르려면 메뉴의 «투표 취소» 로 먼저 거둔다.
 * 내 표를 아직 못 읽었으면 (`mine` null) 받지 않음 (#1192): 이미 한 투표가 «투표 전» 으로 보이고, 누르면 다시 하는 투표가 됨.
 */
export function pollTakesVote(poll: Pick<MessagePoll, 'closed' | 'mine'>, sent: boolean): boolean {
  return sent && !poll.closed && poll.mine !== null && !poll.mine.length
}

// #927 C22 (tdesktop Poll::Options::checkQuizAnswered and Poll::bubbleRoll, history_view_poll.cpp:2976-3000 · :4441-4465, :92-96 @be80088b6;
// the phones have it): a wrong answer to a quiz rolls its bubble 3° each way twice, a little smaller in the middle, in 0.4 s.
export function quizAnswerWrong(poll: Pick<MessagePoll, 'quiz' | 'correctOption'>, index: number): boolean {
  return poll.quiz && poll.correctOption !== null && poll.correctOption !== index
}
export const wrongAnswerRollMs = 400
export function wrongAnswerRoll(): { transform: string }[] {
  const turns = [0, -3, 0, 3]
  return Array.from({ length: 9 }, (_, step) => ({ transform: `rotate(${turns[step % 4]}deg) scale(${Number((1 - 0.03 * (4 - Math.abs(4 - step)) / 4).toFixed(4))})` }))
}
