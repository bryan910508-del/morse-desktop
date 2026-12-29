import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState, type TransactionSpec } from '@codemirror/state'
import { deleteCharBackward, redo, undo } from '@codemirror/commands'
import { readNotePage, samePage } from '../../src/shared/note-page'
import { copied, deeper, divider, fromTitle, inserted, intoTitle, lookNow, newLine, noteBody, noteBodyMax, notePage, noteText, openNoteText, reshape, settled, tick, titleStep, toggleLook, unmark, type NoteShape } from '../../src/renderer/src/notes/note-text'

// #1148 (contracts/1148-notes-like-memo.md §2): writing in a note — what each key does to what is stored, over the state the editor holds (no window here).
class Page {
  state: EditorState; titles: string[] = []
  constructor(body: string, caret?: number) { this.state = openNoteText(body, noteText(), caret ?? 1e9) }
  readonly run = (spec: TransactionSpec | null, rest = true): this => {
    assert.ok(spec); const transaction = this.state.update(spec); this.state = transaction.state
    for (const effect of transaction.effects) if (effect.is(titleStep)) this.titles.push(effect.value.to)
    if (rest) this.settle()
    return this
  }
  settle(): void { const next = settled(this.state); if (next && next !== 'later') this.state = this.state.update(next).state }
  type(text: string): this {
    for (const letter of text) {
      if (letter === '\n') this.run(newLine(this.state))
      else this.run({ ...this.state.replaceSelection(letter), userEvent: 'input.type' })
    }
    return this
  }
  at(anchor: number, head = anchor): this { return this.run({ selection: { anchor, head } }) }
  back(): this { const mark = unmark(this.state); if (mark) return this.run(mark); deleteCharBackward({ state: this.state, dispatch: (each: { state: EditorState }) => { this.state = each.state } } as never); this.settle(); return this }
  undo(): this { undo({ state: this.state, dispatch: each => { this.state = each.state; for (const effect of each.effects) if (effect.is(titleStep)) this.titles.push(effect.value.to) } }); return this }
  redo(): this { redo({ state: this.state, dispatch: each => { this.state = each.state } }); return this }
  get body(): string { return noteBody(this.state) }
  get text(): string { return this.state.doc.toString() }
}

test('a mark typed at a line’s start makes the line what it says; return goes on with it and ends it on an empty one', () => {
  const page = new Page('').type('- 우유\n달걀\n\n끝')
  assert.equal(page.text, '우유\n달걀\n끝'); assert.equal(page.body, '- 우유\n- 달걀\n끝')
  assert.equal(new Page('').type('1. 하나\n둘\n셋').body, '1. 하나\n2. 둘\n3. 셋')
  assert.equal(new Page('').type('9. 가\n나').body, '9. 가\n10. 나')
  assert.equal(new Page('').type('- [ ] 가\n나').body, '- [ ] 가\n- [ ] 나')
  assert.equal(new Page('- [x] 가').type('\n나').body, '- [x] 가\n- [ ] 나', 'the next box is not ticked')
  assert.equal(new Page('').type('## 제목\n글').body, '## 제목\n글')
  assert.equal(new Page('').type('> 인용\n둘\n\n글').body, '> 인용\n> 둘\n글')
  assert.equal(new Page('').type('---\n글').body, '---\n글'); assert.equal(new Page('').type('---\n글').text, '\n글')
  assert.equal(new Page('').type('```\nlet a\n# b\n\n글').body, '```\nlet a\n# b\n```\n글')
  assert.equal(new Page('- [x] 가', 0).type('\n').body, '- [ ] \n- [x] 가', 'a line opened above a ticked one')
  assert.equal(new Page('## 가나', 1).type('\n').body, '## 가\n나'); assert.equal(new Page('## 가나', 0).type('\n').body, '\n## 가나')
})

test('looks: typed marks become them, a chosen one is the next letters’, and one goes on over a space', () => {
  const page = new Page('').type('a **b** c')
  assert.equal(page.text, 'a b c'); assert.equal(page.body, 'a **b** c')
  const bold = new Page(''); bold.run(toggleLook(bold.state, 'bold')).type('굵게 또'); assert.equal(bold.body, '**굵게 또**')
  bold.run(toggleLook(bold.state, 'bold')).type(' 보통'); assert.equal(bold.body, '**굵게 또** 보통')
  assert.equal(new Page('**가**').type('나').body, '**가나**', 'one goes on writing in the look before the caret')
  const next = new Page('').type('**가**').type('나'); assert.equal(next.body, '**가**나', 'but after its closing mark, without it')
  const over = new Page('가 나 다'); over.at(0, 5); over.run(toggleLook(over.state, 'bold')); assert.equal(over.body, '**가 나 다**')
  over.at(2, 3); over.run(toggleLook(over.state, 'italic')); assert.equal(over.body, '**가 *나* 다**')
  over.at(0, 5); assert.equal(lookNow(over.state), 4); over.run(toggleLook(over.state, 'bold')); assert.equal(over.body, '가 *나* 다')
  const lines = new Page('가\n- 나'); lines.at(0, 3); lines.run(toggleLook(lines.state, 'underline')); assert.equal(lines.body, '<u>가</u>\n- <u>나</u>')
  assert.equal(new Page('2').type(' * 3 * 4').body, '2 * 3 * 4')
  assert.equal(new Page('**가').type('\n나').body, '**가\n나')
  const down = new Page('**가**').type('\n나'); assert.equal(down.body, '**가**\n**나**', 'the look goes on in the next line')
  // A word put together of several (한글): each state of it takes the place of the one before.
  const hangul = new Page(''); hangul.run(toggleLook(hangul.state, 'bold'))
  hangul.run({ changes: { from: 0, insert: 'ㄱ' }, selection: { anchor: 1 }, userEvent: 'input.type.compose' }, false)
  for (const each of ['가', '각']) hangul.run({ changes: { from: 0, to: 1, insert: each }, selection: { anchor: 1 }, userEvent: 'input.type.compose' }, false)
  hangul.settle(); assert.equal(hangul.body, '**각**')
})

test('backspace takes a line’s mark, then joins; a line left alone keeps its own letters', () => {
  assert.equal(new Page('- 가\n  - 나', 2).back().body, '- 가\n- 나'); assert.equal(new Page('- 가\n- 나', 2).back().body, '- 가\n나')
  assert.equal(new Page('- 가\n나', 2).back().body, '- 가나'); assert.equal(new Page('가\n---\n나', 3).back().body, '가\n나', 'a divider goes, the line after it stays')
  assert.equal(new Page('- \n## 나', 1).back().body, '- \n나'); assert.equal(new Page('\n   - 나', 1).at(0, 1).run({ changes: { from: 0, to: 1 }, userEvent: 'delete' }).body, '   - 나')
  const odd = '   -  가\r\n#### 나\r\n- [X] 다\u2028라'; assert.equal(new Page(odd).type('!').body, `${odd}!`)
  const middle = new Page('- [X] 다\r\n라\r\n마', 1); assert.equal(middle.type('!').body, '- [X] 다!\r\n라\r\n마')
})

test('lines are given a shape and lose it; Tab goes in and out; a box turns its one letter', () => {
  const shape = (body: string, to: NoteShape, from = 0, head = 1e9): string => { const page = new Page(body); page.at(from, Math.min(head, page.text.length)); return page.run(reshape(page.state, to)).body }
  assert.equal(shape('가\n나', 'check'), '- [ ] 가\n- [ ] 나'); assert.equal(shape('- [x] 가\n- [ ] 나', 'check'), '가\n나'); assert.equal(shape('가\n나\n다', 'number'), '1. 가\n2. 나\n3. 다')
  assert.equal(shape('## 가', 'title'), '# 가'); assert.equal(shape('# 가', 'body'), '가'); assert.equal(shape('  - 가', 'number'), '  1. 가'); assert.equal(shape('**가**\n나', 'mono'), '```\n가\n나\n```')
  assert.equal(shape('```\n가\n나\n```', 'body'), '가\n나'); assert.equal(shape('```\n가\n나\n```', 'mono', 0, 0), '가\n```\n나\n```')
  const deep = new Page('1. 가\n2. 나'); deep.run(deeper(deep.state, 1)); assert.equal(deep.body, '1. 가\n  1. 나'); deep.run(deeper(deep.state, -1)); assert.equal(deep.body, '1. 가\n2. 나'); assert.equal(deeper(new Page('글').state, 1), null)
  const box = new Page('   - [X]  가  나\n- [ ] 다'); box.run(tick(box.state, 1)); assert.equal(box.body, '   - [ ]  가  나\n- [ ] 다'); box.run(tick(box.state, 2)); assert.equal(box.body, '   - [ ]  가  나\n- [x] 다'); assert.equal(tick(new Page('가').state, 1), null)
})

test('§7-14: a list that counted counts on; one written otherwise stays as it was written', () => {
  assert.equal(new Page('1. 가\n2. 나\n3. 다', 1).type('\n새').body, '1. 가\n2. 새\n3. 나\n4. 다'); assert.equal(new Page('1. 가\n1. 나\n1. 다', 1).type('\n새').body, '1. 가\n2. 새\n1. 나\n1. 다')
  const cut = (body: string, from: number, to: number): string => { const page = new Page(body); return page.run({ changes: { from, to }, userEvent: 'delete' }).body }
  assert.equal(cut('1. 가\n2. 나\n3. 다', 1, 3), '1. 가\n2. 다'); assert.equal(cut('1. 가\n2. 나\n3. 다', 0, 2), '1. 나\n2. 다'); assert.equal(cut('3. 가\n7. 나\n8. 다', 1, 3), '3. 가\n8. 다')
  const out = new Page('1. 가\n2. 나\n3. 다\n4. 라', 2); assert.equal(out.back().body, '1. 가\n나\n1. 다\n2. 라'); assert.equal(out.undo().body, '1. 가\n2. 나\n3. 다\n4. 라')
  const nested = new Page('1. 가\n2. 나\n  1. 안\n  2. 쪽\n3. 다', 1); assert.equal(nested.type('\n새').body, '1. 가\n2. 새\n3. 나\n  1. 안\n  2. 쪽\n4. 다')
  const inner = new Page('1. 가\n  1. 안\n  2. 쪽\n2. 다', 3); assert.equal(inner.type('\n새').body, '1. 가\n  1. 안\n  2. 새\n  3. 쪽\n2. 다')
  assert.equal(new Page('1. 가\n2. 나', 1).type('!').body, '1. 가!\n2. 나'); const line = new Page('가\n나', 1); line.run(divider(line.state)); assert.equal(line.body, '가\n---\n\n나')
})

test('copying and putting in: the marks come along, a divider and code keep lines of their own, and other systems’ breaks are lines', () => {
  const from = new Page('# 제목\n- [ ] **우유** 둘\n끝'); from.at(0, from.text.length)
  assert.deepEqual(copied(from.state), { text: '제목\n☐ 우유 둘\n끝', note: '# 제목\n- [ ] **우유** 둘\n끝' })
  const every = '## 살 것\n- [x] 우유\n  - [ ] 큰 것\n- 봉투\n* 끈\n    3. 셋째\n> 늦지 않기\n---\n```\n시장길 12\n```\n`값` ~~지움~~', all = new Page(every); all.at(0, all.text.length)
  assert.deepEqual(copied(all.state), { text: '살 것\n☑ 우유\n  ☐ 큰 것\n• 봉투\n– 끈\n    3. 셋째\n> 늦지 않기\n———\n시장길 12\n값 지움', note: every })
  from.at(3, 5); assert.deepEqual(copied(from.state), { text: '우유', note: '**우유**' }); from.at(4, 7); assert.deepEqual(copied(from.state), { text: '유 둘', note: '**유** 둘' })
  const put = (body: string, source: string, at?: number, head = at): string => { const page = new Page(body); if (at !== undefined) page.at(at, head); return page.run(inserted(page.state, source)).body }
  assert.equal(put('', '- 가\r\n- **나**'), '- 가\n- **나**'); assert.equal(put('앞뒤', '---', 1), '앞\n---\n뒤'); assert.equal(put('앞뒤', '```\nx\n```', 1), '앞\n```\nx\n```\n뒤')
  assert.equal(put('- 앞', '글\n- 둘'), '- 앞글\n- 둘'); assert.equal(put('- [ ] ', '글'), '- [ ] 글'); assert.equal(put('```\na\n```', '# b\n- c'), '```\na# b\n- c\n```'); assert.equal(put('가나다', '**라**', 1, 2), '가**라**다')
  assert.equal(put('**가나**', '다', 1), '**가다나**', 'plain words take the look they are put in')
})

test('the title and the first line: a line goes up only while it fits, a part comes down, and both are taken back', () => {
  const page = new Page('둘\n셋', 0); page.run(intoTitle(page.state, '하나 ', 200)); assert.equal(page.body, '셋'); assert.deepEqual(page.titles, ['하나 둘'])
  page.undo(); assert.equal(page.body, '둘\n셋'); assert.deepEqual(page.titles, ['하나 둘', '하나 '])
  assert.equal(intoTitle(page.state, '가'.repeat(200), 200), null); assert.equal(intoTitle(new Page('').state, '가', 200), null)
  const down = new Page('- 셋'); down.run(fromTitle(down.state, '하나 둘', 3)); assert.equal(down.body, '둘\n- 셋'); assert.deepEqual(down.titles, ['하나 ']); assert.equal(down.state.selection.main.head, 0)
})

test('a note holds no more than its most letters: a change past it is not made, one that makes it shorter is', () => {
  const page = new Page('가'.repeat(noteBodyMax - 1)); page.type('나'); assert.equal(page.body.length, noteBodyMax); page.type('다'); assert.equal(page.body.length, noteBodyMax)
  page.run(reshape(page.state, 'check')); assert.equal(page.body.length, noteBodyMax); page.back(); assert.equal(page.body.length, noteBodyMax - 1)
})

test('whatever is done, what is shown is what is stored, and all of it taken back gives the note as it came', () => {
  let seed = 11; const random = (below: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % below }
  const pick = <T>(from: readonly T[]): T => from[random(from.length)]!
  const bits = ['가', '나 ', ' ', '*', '**', '~~', '<u>', '</u>', '`', '```', '---', '# ', '- ', '1. ', '  ', '- [ ] ', '> ', '\n', '\n', '\n', '\r\n', '\n```\n', '\n---\n']
  const some = (most: number): string => Array.from({ length: random(most) }, () => pick(bits)).join('')
  for (let round = 0; round < 1500; round++) {
    const source = some(14), page = new Page(source), did: string[] = [JSON.stringify(source)]
    assert.equal(page.body, source)
    const states: string[] = []
    for (let step = 0; step < 14; step++) {
      const end = page.text.length + 1, kind = random(9)
      did.push(`${kind} ${JSON.stringify(page.body)}`)
      try {
        if (kind === 0) page.at(random(end)); else if (kind === 1) page.at(random(end), random(end)); else if (kind === 2) page.type(pick(['가', '나', '*', '**', ' ', '- ', '`', '# ', '---', '```']))
        else if (kind === 3) page.type('\n'); else if (kind === 4) page.back(); else if (kind === 5) page.run(reshape(page.state, pick(['title', 'body', 'mono', 'bullet', 'number', 'check', 'quote'])))
        else if (kind === 6) page.run(toggleLook(page.state, pick(['bold', 'italic', 'underline', 'strike']))); else if (kind === 7) page.run(inserted(page.state, some(6)))
        else { const spec = deeper(page.state, pick([1, -1])); if (spec) page.run(spec) }
        const held = notePage(page.state)
        assert.equal(held.lines.length, page.state.doc.lines)
        assert.ok(held.pieces.every((piece, index) => piece.from < piece.to && piece.to <= page.text.length && (!index || held.pieces[index - 1]!.to <= piece.from)), 'pieces in order')
        assert.ok(settled(page.state) === 'later' || samePage(held, readNotePage(page.body)), 'shown is stored')
        states.push(page.body)
      } catch (error) { assert.fail(`${did.join('\n')}\n→ ${JSON.stringify(page.body)}\n${(error as Error).stack}`) }
    }
    const last = page.body
    for (let step = 0; step < 60; step++) page.undo()
    assert.equal(page.body, source, did.join('\n'))
    for (let step = 0; step < 60; step++) page.redo()
    assert.equal(page.body, last, did.join('\n'))
  }
})
