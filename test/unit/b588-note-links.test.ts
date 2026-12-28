import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { noteCodeRanges, noteParts } from '../../src/renderer/src/notes/note-links'

// B588 (contracts/B588-note-links.md, review 17:3x): links in a note — every web address, no mail or phone, none in code,
// drawn only (the text is the same character for character); Desktop shows them in a read view (D2).
const joined = (text: string): string => noteParts(text).map(part => part.text).join('')
const links = (text: string): Array<[string, string]> => noteParts(text).filter(part => part.link).map(part => [part.text, part.link!])

test('every web address in a note is a link, opened as the message bubble opens it', () => {
  const text = '장보기\nhttps://example.com/a?b=1 그리고 www.example.org\n프로필 https://talky-a38c3.web.app/u/abcdefgh 끝'
  assert.deepEqual(links(text), [
    ['https://example.com/a?b=1', 'https://example.com/a?b=1'],
    ['www.example.org', 'https://www.example.org'],
    ['https://talky-a38c3.web.app/u/abcdefgh', 'https://talky-a38c3.web.app/u/abcdefgh']
  ])
})

test('a morse:// link in a note is a link that opens as its web address (B588 §8)', () => {
  assert.deepEqual(links('morse://channel/ch1'), [['morse://channel/ch1', 'https://morsemessenger.web.app/channel/ch1']])
})

test('mail addresses and phone numbers stay text', () => {
  assert.deepEqual(links('메일 someone@example.com 전화 010-1234-5678 +82 10 1234 5678'), [])
})

test('nothing inside a code block or inline code is a link; the code ranges end at the closing fence or the text', () => {
  const text = 'a https://one.com\n```\nhttps://two.com\n```\n`https://three.com` b https://four.com\n```\nhttps://five.com'
  assert.deepEqual(links(text).map(([shown]) => shown), ['https://one.com', 'https://four.com'])
  const ranges = noteCodeRanges(text)
  assert.equal(ranges.length, 3)
  assert.equal(Math.max(...ranges.map(([, end]) => end)), text.length, 'an unclosed fence runs to the end')
})

test('drawing a note keeps its text character for character', () => {
  for (const text of ['', '링크 없음', 'https://a.com', '  https://a.com/x)  \n- [ ] www.b.org 할 일\n**굵게 https://c.net**', '```\nx\n```']) {
    assert.equal(joined(text), text)
  }
})

test('the note editor reads until clicked, then edits with the caret where the click fell; the textarea value is the note', () => {
  const editor = readFileSync('src/renderer/src/notes/note-editor.tsx', 'utf8')
  const view = readFileSync('src/renderer/src/notes/note-read-view.tsx', 'utf8')
  assert.match(editor, /\{editing \|\| !body\n\s+\? <textarea ref=\{field\} className="note-editor-text" value=\{body\}/)
  assert.match(editor, /onFocus=\{\(\) => \{ setEditing\(true\); begin\(\) \}\} onBlur=\{\(\) => \{ if \(document\.hasFocus\(\)\) setEditing\(false\) \}\}/)
  // Notes format (review 12-03 15:3x): the read view's boxes too.
  assert.match(editor, /<NoteReadView ref=\{reading\} accountUid=\{accountUid\} text=\{body\} onEdit=\{startEditing\} onToggle=\{toggleCheck\} \/>/)
  assert.match(editor, /textarea\.setSelectionRange\(start\.offset, start\.offset\)/)
  assert.match(view, /if \(\(event\.target as Element\)\.closest\?\.\('a\.note-link'\)\) return/)
  assert.match(view, /event\.preventDefault\(\); event\.stopPropagation\(\); void openLink\(accountUid, part\.link!(?:, undefined, event\.metaKey \|\| event\.ctrlKey)?\)/)
  assert.match(view, /if \(window\.getSelection\(\)\?\.isCollapsed === false\) return/)
})
