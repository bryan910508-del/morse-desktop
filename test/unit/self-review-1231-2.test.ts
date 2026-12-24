import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { forwardDraftView } from '../../src/shared/forward-draft'
import { inquiryReadAgain } from '../../src/main/accounts/entry-wait'

// Review 21:1x 덧 1 · 덧 2 (reports/desktop/2026-11-19-self-review-1231.md «덧»).
const session = readFileSync('src/main/accounts/session.ts', 'utf8')
const index = readFileSync('src/main/index.ts', 'utf8')
const share = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8')
const box = readFileSync('src/renderer/src/boxes/forward-options-box.tsx', 'utf8')

// 덧 1: tdesktop ForwardPanel::updateTexts — `!keepNames || HasOnlyDroppedForwardedInfo(items)` → «Sender names removed»
// (history_view_forward_panel.cpp:164 · :461-): a bar whose messages all lose their header (one's own notes out of Saved
// Messages, history_item.cpp:4022-4027) says the names are gone though they are not hidden.
test('덧 1: the bar of only notes out of my Saved Messages says the names are removed; mixed, it names them', () => {
  const note = { sender: '나', kind: 'text' as const, text: '메모', caption: '', dropped: true as const }
  const peer = { sender: '김민수', kind: 'text' as const, text: '안녕', caption: '' }
  assert.equal(forwardDraftView('c', 'memo_me', 1, [note, { ...note, text: '둘' }], null).from, '보낸 이 이름 숨김')
  assert.equal(forwardDraftView('c', 'memo_me', 1, [note, peer], null).from, '나, 김민수')
  assert.equal(forwardDraftView('c', 'src', 1, [peer], null).from, '김민수')
  const item = session.slice(session.indexOf('  private forwardDraftItem('), session.indexOf('  // The draft sent (tdesktop ApiWrap::sendMessage'))
  assert.match(item, /message\.chatId === `memo_\$\{own\}` && !message\.forward \? \{ dropped: true as const \} : \{\}/)
})

// F4: a box left over the lock screen (layers stay above it, main-window.tsx:56) changed or emptied the draft with the
// screen locked. Those two calls now wait for the unlock, as set · move · send do.
test('F4: no option and no clearing while the screen is locked', () => {
  for (const name of ['set-forward-draft-drop', 'clear-forward-draft']) {
    const handler = index.slice(index.indexOf(`handle('${name}',`), index.indexOf(`handle('${name}',`) + 300)
    assert.match(handler, /if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제한 뒤 전달해 주세요\.'\)\)/, name)
  }
})

// F5: the share box wrote the carried option before it marked itself busy, so a second press meanwhile went through.
test('F5: the share box is busy before it writes the carried option', () => {
  const submit = share.slice(share.indexOf('  async function submit(silent = false): Promise<void> {'), share.indexOf('    if (!silent && forwardOpensDraft('))
  assert.match(submit, /setBusy\(true\); setError\(''\)\s+try \{ if \(draft\) await window\.morse\.setForwardDraftDrop/)
  assert.match(submit, /catch \(reason\) \{ setError\(errorText\(reason, tr\('메시지를 전달하지 못했습니다\.'\)\)\); setBusy\(false\); return \}/)
})

// F6: every original deleted or gone since — the preview said nothing. It says so, as the send would.
test('F6: an empty preview says the originals are gone', () => {
  assert.match(box, /shown && shown\.length === 0 \? <p className="box-note">\{tr\('원본이 변경되었거나 만료되었습니다\. 최신 메시지를 다시 선택해 주세요\.'\)\}<\/p>/)
})

// F7: the inquiry room read's 35 s running out between its steps throws the signal's own TimeoutError (firestore-rpc.ts
// readOnce :305 · :307), not a ReadFailure — it is the same «time ran out» and opens again on R10's clock.
test('F7: a read whose time ran out between its steps opens again', () => {
  assert.equal(inquiryReadAgain(new DOMException('signal timed out', 'TimeoutError')), true)
  assert.equal(inquiryReadAgain(new DOMException('aborted', 'AbortError')), false, 'an abort is not a timeout')
})
