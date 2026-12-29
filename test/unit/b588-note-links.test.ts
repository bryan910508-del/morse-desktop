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

test('a note is written where it is read: a link opens while it is only read, or with ⌘ held, and is words like others while it is written in', () => {
  const editor = readFileSync('src/renderer/src/notes/note-editor.tsx', 'utf8'), field = readFileSync('src/renderer/src/notes/note-field.tsx', 'utf8'), view = readFileSync('src/renderer/src/notes/note-read-view.tsx', 'utf8')
  const paper = readFileSync('src/renderer/src/notes/note-paper.tsx', 'utf8'); assert.match(editor, /: notePaper\(\{/); assert.match(paper, /<NoteField ref=\{field\} accountUid=\{accountUid\} text=\{body\}/); assert.doesNotMatch(editor, /<textarea|NoteReadView/)
  assert.ok(field.includes('event.button === 0 && (!editor.hasFocus || event.metaKey || event.ctrlKey) ? link(event.target) : null'))
  assert.ok(field.includes('void openLink(latest.current.accountUid, target, undefined, event.metaKey || event.ctrlKey)'))
  assert.match(view, /event\.preventDefault\(\); event\.stopPropagation\(\); void openLink\(accountUid, part\.link!, undefined, event\.metaKey \|\| event\.ctrlKey\)/)
})
