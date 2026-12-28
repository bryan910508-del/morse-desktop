// Carried from the line after March (gaps-41 V1, gaps-62 1-1): a recording locked or listened to is asked about before another room, section, note or
// account takes its place (tdesktop preventsClose, history_widget.cpp:7348-7353; preventOrInvoke, main_domain.cpp:557-565). It was thrown away unasked.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { controller, guardLeaving, preventOrInvoke, ui } from '../../src/renderer/src/app/ui'

const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
function asked() {
  const answers: ((yes: boolean) => void)[] = []
  const off = guardLeaving(() => new Promise<boolean>(resolve => { answers.push(resolve) }))
  return { answers, off }
}

test('another chat waits for the answer: no keeps the room, yes goes there, and one question is asked at a time', async () => {
  controller.openChat('a'); const { answers, off } = asked()
  controller.openChat('b'); controller.openChat('c'); await turn()
  assert.deepEqual([ui().chatId, answers.length], ['a', 1])
  answers[0]!(false); await turn(); assert.equal(ui().chatId, 'a')
  controller.openChat('b'); await turn(); answers[1]!(true); await turn(); assert.equal(ui().chatId, 'b'); off()
})
test('what goes with the move waits with it; what stays in the room does not ask', async () => {
  controller.openChat('a'); const { answers, off } = asked()
  controller.setQuery('말'); assert.deepEqual([ui().dialogsQuery, answers.length], ['말', 0])
  controller.openChatSearch('b'); await turn()
  assert.deepEqual([ui().chatId, ui().right === 'search'], ['a', false], 'the search does not open over the room that stayed')
  answers[0]!(true); await turn(); assert.deepEqual([ui().chatId, ui().right], ['b', 'search']); off(); controller.setQuery('')
})
test('a room that is gone, and an account that is closed, take the recording with them unasked', async () => {
  controller.openChat('a'); const { answers, off } = asked()
  controller.closeChat(true); assert.deepEqual([ui().chatId, answers.length], [null, 0]); off()
  controller.openChat('a'); const next = asked()
  controller.resetAccount(); await turn(); assert.deepEqual([ui().chatId, next.answers.length], [null, 0]); next.off()
})
test('with nothing recorded a move is at once, and an account change goes through the same question', async () => {
  controller.openChat('d'); assert.equal(ui().chatId, 'd')
  let went = 0; const { answers, off } = asked()
  void preventOrInvoke(() => { went++ }); await turn(); answers[0]!(false); await turn(); assert.equal(went, 0)
  void preventOrInvoke(() => { went++ }); await turn(); answers[1]!(true); await turn(); assert.equal(went, 1); off()
  void preventOrInvoke(() => { went++ }); assert.equal(went, 2)
})
test('the three recording bars hold the move while locked or listened to; the app\'s lock keeps them as before and asks nothing', () => {
  const read = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')
  assert.match(read('history/voice-record.tsx'), /useLeaveQuestion\(\(locked && phase === 'recording'\) \|\| \(phase === 'preview' && !busy\), tr\('녹음한 음성 메시지를 버릴까요\?'\)\)/)
  assert.match(read('channels/inquiry-voice.tsx'), /useLeaveQuestion\(\(locked && phase === 'recording'\) \|\| \(phase === 'preview' && !busy\), tr\('녹음한 음성 메시지를 버릴까요\?'\)\)/)
  assert.match(read('history/round-video-record.tsx'), /useLeaveQuestion\(\(locked && phase === 'recording'\) \|\| phase === 'kept', tr\('찍은 영상 메시지를 버릴까요\?'\)\)/)
  assert.match(read('history/record-button.tsx'), /return guardLeaving\(\(\) => confirmBox\(\{ text: question, confirm: tr\('버리기'\), danger: true \}\)\)/)
  assert.match(read('window/main-window.tsx'), /case 'lock-app': if \(!lockEnabled\) return false; void window\.morse\.appLock\.lock\(\)/)
})
