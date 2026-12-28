import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AttachmentStaging } from '../../src/main/media/attachment-staging'
import { largePasteText } from '../../src/shared/compose-reach'

// P2 gaps-6 #11 · #5 (review 12-05 10:05). #11: the viewers' caption has its links pressable, as tdesktop's refreshCaption
// gives the caption the chat's click handlers (media_view_overlay_widget.cpp:4252-4275 @42f8a36d4). #5: a paste that makes
// the field's text longer than one message carries is offered as a «message.txt» file through the files box, never cut —
// tdesktop CheckLargeTextPaste (ui/controls/compose_ai_button_factory.cpp:100-134: the resulting text, field and paste,
// past 8 messages' length) → sendTextAsFile (history_widget.cpp:1611-1627, PrepareTextAsFile «message.txt», text/plain).
// Morse sends one message of up to 30,000 (validation.ts draftText) and the field holds no more, so past that is the bound.

test('CP-1 both viewers draw the caption with its links', () => {
  assert.match(readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8'), /<p className="media-viewer-caption selectable"><LinkedText accountUid=\{accountUid\} text=\{(?:message\.)?caption\} \/><\/p>/)
  assert.match(readFileSync('src/renderer/src/channels/post-words.tsx', 'utf8'), /<p ref=\{words\} className="media-viewer-post-text selectable"><LinkedText accountUid=\{accountUid\} text=\{text\} \/><\/p>/)
})

test('CP-2 the text the paste would make, when it is past one message; none below', () => {
  assert.equal(largePasteText('abc', 3, 3, 'x'.repeat(29_997), 30_000), null)
  assert.equal(largePasteText('abc', 3, 3, 'x'.repeat(29_998), 30_000), 'abc' + 'x'.repeat(29_998))
  // The selection is replaced, as the paste would replace it.
  assert.equal(largePasteText('ab12cd', 2, 4, 'y'.repeat(30_000), 30_000), 'ab' + 'y'.repeat(30_000) + 'cd')
  assert.equal(largePasteText('', 0, 0, '', 30_000), null)
})

test('CP-3 the text becomes one «message.txt» file selection; an empty one or a busy selection is refused', () => {
  const staging = new AttachmentStaging() as AttachmentStaging & { receiveText(chatId: string, text: string, allowed: () => boolean): { kind: string; name: string; size: number; items: unknown[] } }
  try {
    const draft = staging.receiveText('chat1', '한글 text\n', () => true)
    assert.deepEqual([draft.kind, draft.name, draft.size, draft.items.length], ['file', 'message.txt', Buffer.byteLength('한글 text\n'), 1])
    assert.throws(() => staging.receiveText('chat1', 'again', () => true))
  } finally { staging.discard(undefined, true) }
  const other = new AttachmentStaging() as typeof AttachmentStaging.prototype & { receiveText(chatId: string, text: string, allowed: () => boolean): unknown }
  assert.throws(() => other.receiveText('chat1', '', () => true))
  assert.throws(() => other.receiveText('chat1', 'words', () => false))
})

test('CP-4 wired: the field offers the file instead of cutting; main takes the text only as a file', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /const large = !files\.length && canAttachFiles && !editing \? largePasteText\(event\.currentTarget\.value, event\.currentTarget\.selectionStart, event\.currentTarget\.selectionEnd, event\.clipboardData\?\.getData\('text\/plain'\) \?\? '', draftTextLimit\) : null/)
  assert.match(compose, /if \(large !== null\) \{ event\.preventDefault\(\); void pasteTextFile\(accountUid, chatId, large, \(\) => replyRef\.current\.selection\)/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('paste-text-file', \(uid, chatId, text\) => \{/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /pasteTextFile: \(uid, chatId, text\) => ipcRenderer\.invoke\('morse:paste-text-file', uid, chatId, text\)/)
})
