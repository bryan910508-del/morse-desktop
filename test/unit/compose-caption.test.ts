import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps 11-27 #4 (review 15:1x — Telegram's form): what the field holds goes into the box a photo or a video opens, as
// its caption, and the field is emptied; a box closed without sending puts the words back. tdesktop
// HistoryWidget::confirmSendingFiles (history_widget.cpp @42f8a36d4): `_field->getTextWithTags()` :7998 → SendFilesBox
// :7999-8005, `_field->setTextWithTags({})` :8008, and setCancelledCallback :8022-8033 sets the same text again. All four
// ways in go through showSendFilesBox — the two picks, a paste and a drop. A file box has no caption here, so the words
// stay in the field; so do words longer than a caption takes (3000), and a field being edited or still loading.
// A box opened again after its send failed gives back the words that did not go.

type Field = { text(): string; clear(): void; restore(text: string): void }
type Taken = { text: string; giveBack(back?: string): void }
async function module(): Promise<{ registerComposerField(accountUid: string, chatId: string, field: Field): () => void
  takeComposerText(accountUid: string, chatId: string, kind: 'media' | 'file', saveDraft?: (accountUid: string, chatId: string, text: string) => Promise<void>): Taken | null } | null> {
  return await import('../../src/renderer/src/history/composer-text' as string).catch(() => null)
}

test('the field\'s words go into the box and the field empties; closed without sending, they come back', async () => {
  const text = await module()
  assert.ok(text?.takeComposerText, 'composer-text.ts takeComposerText')
  let held = '봐 봐', restored: string[] = []
  const unregister = text!.registerComposerField('me', 'c1', { text: () => held, clear: () => { held = '' }, restore: value => { restored.push(value); held = value } })
  const taken = text!.takeComposerText('me', 'c1', 'media')
  assert.equal(taken?.text, '봐 봐'); assert.equal(held, '', 'the field is emptied')
  taken!.giveBack()
  assert.deepEqual(restored, ['봐 봐'], 'cancelled: the same words again (setCancelledCallback)')
  held = '다시'; const again = text!.takeComposerText('me', 'c1', 'media')
  again!.giveBack('보내지 못한 설명'); assert.equal(held, '보내지 못한 설명', 'a box opened again gives back what did not go')
  again!.giveBack(''); assert.equal(held, '보내지 못한 설명', 'nothing to give back: the field as it is')
  for (const value of ['', '   ', 'x'.repeat(3001)]) { held = value; assert.equal(text!.takeComposerText('me', 'c1', 'media'), null, JSON.stringify(value.slice(0, 5))); assert.equal(held, value) }
  held = '파일 설명'; assert.equal(text!.takeComposerText('me', 'c1', 'file'), null, 'a file box has no caption'); assert.equal(held, '파일 설명')
  assert.equal(text!.takeComposerText('me', 'other', 'media'), null, 'another chat\'s field')
  unregister()
  assert.equal(text!.takeComposerText('me', 'c1', 'media'), null, 'no field')
})

test('the field gone by the time the box closes: the words go to the chat\'s draft', async () => {
  const text = await module()
  assert.ok(text?.takeComposerText)
  let held = '떠난 방'
  const saved: unknown[] = []
  const unregister = text!.registerComposerField('me', 'c2', { text: () => held, clear: () => { held = '' }, restore: value => { held = value } })
  const taken = text!.takeComposerText('me', 'c2', 'media', async (...args) => { saved.push(args) })
  unregister(); taken!.giveBack()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(saved, [['me', 'c2', '떠난 방']])
})

test('the wiring: the field registers itself; the box starts from the words and gives them back when not sent', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /useEffect\(\(\) => registerComposerField\(accountUid, chatId, \{\n\s+text: \(\) => editing \|\| sending\.current \|\| !available\.current \? '' : latest\.current,\n\s+clear: \(\) => change\(''\),/)
  const box = readFileSync('src/renderer/src/boxes/send-files-box.tsx', 'utf8')
  assert.match(box, /const \[caption, setCaption\] = useState\(retry\?\.caption \?\? sender\.caption \?\? ''\)/)
  assert.match(box, /onClose: \(\) => \{ heldWords\.delete\(leave\); if \(!delivered\) \{ sender\.discard\(\); if \(!given\) void giveBack\(\)\.catch\(\(\) => \{\}\) \} \}/)
  // P2 gaps-6 #5 (12-05): a long paste's file passes the field's words to give back (restore); every other way takes them as before.
  assert.match(box, /export function showSendFilesBox\(accountUid: string, chatId: string, draft: AttachmentDraft, reply: \(\) => ReplyBinding \| null, restore\?: TakenText \| null\): void \{\n\s+const taken = restore === undefined \? takeComposerText\(accountUid, chatId, draft\.kind\) : null/)
  assert.match(box, /\.\.\.\(taken \? \{ caption: taken\.text, giveBack: \(back\?: string\) => taken\.giveBack\(back\) \}\n/)
  assert.match(box, /\n\s+: restore \? \{ giveBack: \(\) => restore\.giveBack\(\) \}\n\s+: draft\.kind !== 'file' \? \{ giveBack: async /)
})
