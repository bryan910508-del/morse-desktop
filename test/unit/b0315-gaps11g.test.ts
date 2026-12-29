import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as results from '../../src/shared/poll-results'

// backlog #203 Desktop part (review 12-05 21:5x ②, «tdesktop 꼴 정함 · 서버 0») @42f8a36d4: once this account has voted, the poll
// shows its results and its options are no longer buttons — tdesktop Poll::canVote = !showVotes() && !_voted
// (history_view_poll.cpp:2329-2334). To vote again one takes the vote back first («투표 취소», -49, history_view_context_menu.cpp:
// 2397-2403 sendVotes(itemId, {})), which the server already takes as an empty choice (iOS firebase/functions
// morse-release-authority.js:758-809: previous && !selection.length → the vote goes).
const poll = (over: Record<string, unknown> = {}) => ({ question: 'q', options: ['a', 'b', 'c'], anonymous: true, multipleAnswers: false, quiz: false,
  correctOption: null, canRevote: true, shuffleOptions: false, voteCounts: [0, 0, 0], totalVoters: 0, closed: false, mine: null, ...over })

test('G11G-1 a poll takes a vote only while this account has none in it, it is open, and the message is sent', () => {
  const takesVote = (results as unknown as Record<string, unknown>).pollTakesVote as ((poll: unknown, sent: boolean) => boolean) | undefined
  assert.equal(typeof takesVote, 'function', 'poll-results.ts pollTakesVote')
  assert.equal(takesVote!(poll({ mine: null }), true), false, '#1192: not before this account\'s own answer is read')
  assert.equal(takesVote!(poll({ mine: [] }), true), true, 'a vote taken back: it takes one again')
  assert.equal(takesVote!(poll({ mine: [1] }), true), false, 'voted: results only, even where changing is allowed')
  assert.equal(takesVote!(poll({ mine: [0, 2], multipleAnswers: true }), true), false, 'several chosen: the same')
  assert.equal(takesVote!(poll({ mine: [], closed: true }), true), false, 'closed')
  assert.equal(takesVote!(poll({ mine: [] }), false), false, 'not sent yet')
})

test('G11G-2 the poll card asks pollTakesVote, so a tap on another option no longer changes a vote', () => {
  const card = readFileSync('src/renderer/src/history/attachment-cards.tsx', 'utf8')
  assert.match(card, /const votable = !message\.alone && pollTakesVote\(poll, Boolean\(message\.version\)\)/)
  assert.doesNotMatch(card, /poll\.canRevote \|\| !\(poll\.mine \?\? \[\]\)\.length/)
  assert.doesNotMatch(card, /new Set\(current \?\? poll\.mine \?\? \[\]\)/, 'a choice starts from nothing: there is no vote to start from')
})
