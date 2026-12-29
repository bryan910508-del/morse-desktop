import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// F-forward, the window's part: the share box decides (forwardOpensDraft), the field shows the forward under the edit and
// the reply, the send button works with no text, the text goes first and the forward after it (tdesktop
// ApiWrap::sendMessage → finishForwarding, apiwrap.cpp:3838-3856 · :3948-3951), × takes it away with no question.
const box = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8')
const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
const index = readFileSync('src/main/index.ts', 'utf8')
const preload = readFileSync('src/preload/index.ts', 'utf8')
const model = readFileSync('src/shared/model.ts', 'utf8')

test('share box: one chat sets the draft and opens that chat, sending nothing', () => {
  const submit = box.slice(box.indexOf('  async function submit(silent = false): Promise<void> {'), box.indexOf('  // The chats go through the delivery queue'))
  assert.match(submit, /if \(!silent && !words && forwardOpensDraft\(\{ chats: selected, rooms: selectedRooms\.length, savedId, sourceChatId: sourceOf\.chatId, fromInquiry: inquiry \}\)\) \{/)
  const opens = submit.slice(submit.indexOf('if (!silent && !words && forwardOpensDraft('), submit.indexOf('if (selected.length)'))
  assert.match(opens, /window\.morse\.(setForwardDraft|moveForwardDraft)\(/)
  assert.match(opens, /close\(\)/)
  assert.match(opens, /controller\.openChat\(target\)/)
  assert.doesNotMatch(opens, /forwardText|forwardMedia|forwardBatch|sendForwardDraft/, 'nothing is sent from the box')
  assert.match(submit, /tr\('저장한 메시지로 전달했습니다\.'\)/, 'Saved Messages, sent at once, says so (lng_share_message_to_saved_messages)')
})

test('share box: «받는 이 바꾸기» lists the targets of the draft and sends it from main', () => {
  assert.match(box, /window\.morse\.forwardDraftTargets\(accountUid, /)
  assert.match(box, /window\.morse\.sendForwardDraft\(accountUid, /)
  assert.match(box, /export function showForwardDraftBox\(accountUid: string, draft: ForwardDraftView\): void/)
})

test('field: the forward bar, the send with no text, text first and the forward after it', () => {
  assert.match(compose, /const bar = composeBar\(\{ editing: Boolean\(editing\), reply: Boolean\(reply\.selection\), forward: Boolean\(forward\) \}\)/)
  assert.match(compose, /bar === 'forward' && forward && <div className="compose-bar forward">/)
  assert.match(compose, /aria-label=\{tr\('전달 취소'\)\} onClick=\{\(\) => \{ void cancelForward\(\) \}\}/, '× takes it away at once')
  const send = compose.slice(compose.indexOf('  async function send(options'), compose.indexOf('  // Send menu «예약 전송»'))
  assert.match(send, /const forwarding = forwardRef\.current/)
  const text = send.indexOf('window.morse.sendText('), copies = send.indexOf('if (forwarding) void sendForward(')
  assert.ok(text > 0 && copies > text, 'the text is queued before the copies')
  assert.match(send, /if \(!raw\.trim\(\) && forwarding\) \{[\s\S]*?if \(await sendForward\(options\.silent === true\)\) onSent\(\)/, 'a forward alone is a send too')
  assert.match(compose, /async function sendForward\(silent = false\): Promise<boolean> \{[\s\S]*?window\.morse\.sendForwardDraft\(accountUid, chatId, crypto\.randomUUID\(\), undefined, silent\)/)
  assert.match(compose, /disabled=\{!loaded \|\| \(!editing && \(!outgoing\.canCompose \|\| \(!hasText && !forward && !shared\)\)\)\}/, 'the send button works with only a forward, or a note held for this room')
  assert.match(compose, /if \(forward\) \{ void cancelForward\(\); return true \}/, 'Escape: after the edit and the reply')
  // The options moved from a menu to tdesktop's box (F-forward «검토 정함 4», forward-options-window.test.ts).
  const box = readFileSync('src/renderer/src/boxes/forward-options-box.tsx', 'utf8')
  assert.match(box, /tr\('보낸 이 이름 숨기기'\)/)
  assert.match(box, /tr\('캡션 숨기기'\)/)
  assert.match(box, /tr\('받는 이 바꾸기'\)/)
})

test('main · preload · model: the draft calls and its event', () => {
  for (const name of ['set-forward-draft', 'forward-draft', 'set-forward-draft-drop', 'clear-forward-draft', 'move-forward-draft', 'forward-draft-targets', 'send-forward-draft']) {
    assert.match(index, new RegExp(`handle\\('${name}',`), name)
    assert.match(preload, new RegExp(`'morse:${name}'`), name)
  }
  assert.match(index, /forwardDraftChanged: chatId => emit\(\{ type: 'forward-draft-changed', accountUid: uid, chatId \}\)/)
  assert.match(model, /\| \{ type: 'forward-draft-changed'; accountUid: string; chatId: string \}/)
  const send = index.slice(index.indexOf("handle('send-forward-draft',"), index.indexOf("handle('send-forward-draft',") + 400)
  assert.match(send, /if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제한 뒤 전달해 주세요\.'\)\)/)
})
