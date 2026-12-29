import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { changedLine, noteLine, readNotePage, samePage, writeNotePage, type NotePage } from '../../src/shared/note-page'

// #1148 (contracts/1148-notes-like-memo.md §7-6): what the editor holds of a note. A line left alone is given back as it came; one changed is written so that
// it is read back as it looked.
let seed = 7
const random = (below: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % below }
const pick = <T>(from: readonly T[]): T => from[random(from.length)]!
const bits = ['가', '나 ', ' ', 'a', '*', '**', '***', '~~', '<u>', '</u>', '`', '```', '---', '# ', '## ', '- ', '* ', '1. ', '12. ', '  ', '- [ ] ', '- [x] ', '> ', '\n', '\n', '\r\n', '\u2028', '\t', '👍🏽', '\n```\n', '\n---\n', '　']
const made = (): string => Array.from({ length: random(24) }, () => pick(bits)).join('')
const real = (text: string): string => text.replaceAll('␍', '\r').replaceAll('␠', ' ').replaceAll('⇥', '\t')
const parts = readFileSync('test/fixtures/notes-roundtrip.txt', 'utf8').split(/^@@ (?!=>|줄 )/m).slice(1).map(part => { const at = part.indexOf('\n'); return { name: part.slice(0, at), rest: part.slice(at + 1) } })

test('a note read and written is the note, letter for letter', () => {
  for (const { name, rest } of parts) { const source = real(rest.split(/^@@ /m)[0]!.replace(/\n$/, '')); assert.equal(writeNotePage(readNotePage(source)), source, name) }
  for (let round = 0; round < 20000; round++) {
    const source = made(), page = readNotePage(source)
    assert.equal(writeNotePage(page), source, JSON.stringify(source))
    assert.equal(page.text.split('\n').length, page.lines.length, JSON.stringify(source))
  }
})

test('a note whose every line was changed is written so that it is read back the same, and once more the same', () => {
  let alike = 0; const rounds = 20000
  for (let round = 0; round < rounds; round++) {
    const page = readNotePage(made()), words = page.text.split('\n')
    const changed: NotePage = { ...page, lines: page.lines.map((line, index) => changedLine(line, words[index] !== '')) }
    const once = readNotePage(writeNotePage(changed))
    if (samePage(once, changed)) alike++
    // Words whose own letters are marks may be read as marks; what is read then stays as it is.
    const again = writeNotePage({ ...once, lines: once.lines.map((line, index) => changedLine(line, once.text.split('\n')[index] !== '')) })
    if (!samePage(readNotePage(again), once)) assert.fail(JSON.stringify([writeNotePage(changed), again]))
  }
  assert.ok(alike > rounds * .9, `${alike} of ${rounds}`)
})

test('the changes of the shared set are written as the two phones write them', () => {
  const styles = { u: 1, s: 2, b: 4, i: 8, c: 16 } as Record<string, number>
  const changes = parts.filter(part => part.name.startsWith('고침 '))
  assert.ok(changes.length >= 5)
  for (const { name, rest } of changes) {
    const [, body, nth, line, wanted] = /^([\s\S]*?)\n@@ 줄 (\d+)\n(.*)\n@@ =>\n([\s\S]*?)\n*$/.exec(rest)!
    const page = readNotePage(real(body!)), at = Number(nth) - 1, words = page.text.split('\n'), from = words.slice(0, at).join('\n').length + (at ? 1 : 0)
    let text = '', bits = 0; const pieces: NotePage['pieces'] = []
    for (const part of real(line!).split(/(\{[a-z-]+\})/)) {
      if (/^\{[a-z-]+\}$/.test(part)) { bits = part === '{-}' ? 0 : [...part.slice(1, -1)].reduce((sum, letter) => sum | styles[letter]!, 0); continue }
      if (bits && part) pieces.push({ from: from + text.length, to: from + text.length + part.length, bits })
      text += part
    }
    words[at] = text
    assert.equal(writeNotePage({ text: words.join('\n'), lines: page.lines.map((each, index) => index === at ? changedLine(each, true) : each), pieces }), real(wanted!), name)
  }
})

test('looks that cross one another, touch or end in a space are read back', () => {
  const page = (text: string, ...pieces: [number, number, number][]): NotePage => ({ text, lines: [noteLine('')], pieces: pieces.map(([from, to, bits]) => ({ from, to, bits })) })
  assert.equal(writeNotePage(page('가나다라', [0, 3, 4], [1, 4, 8])), '**가*****나다****라*')
  assert.equal(writeNotePage(page('가나다', [0, 3, 4], [1, 2, 8])), '**가*나*다**')
  assert.equal(writeNotePage(page(' 굵게 ', [0, 4, 4])), ' **굵게** ')
  assert.equal(writeNotePage(page('다', [0, 1, 15])), '<u>~~***다***~~</u>')
  assert.equal(writeNotePage(page('a`b', [0, 3, 16])), 'a`b', 'a letter that ends code is no code')
  assert.equal(writeNotePage(page('a**b', [0, 4, 4])), 'a**b', 'the words stay when the look cannot be told')
  let alike = 0
  for (let round = 0; round < 5000; round++) {
    const text = Array.from({ length: 1 + random(7) }, () => pick(['가', '나', 'a', ' ', '다'])).join('')
    const now = page(text, ...Array.from({ length: random(4) }, (): [number, number, number] => { const from = random(text.length); return [from, from + 1 + random(text.length - from), pick([1, 2, 4, 8, 16])] }))
    const written = writeNotePage(now)
    if (samePage(readNotePage(written), now)) alike++
    assert.equal(readNotePage(written).text, text, written)
  }
  console.log('looks alike', alike)
  assert.ok(alike > 4950, String(alike))
})
