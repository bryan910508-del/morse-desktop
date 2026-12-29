import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { EditorState, type TransactionSpec } from '@codemirror/state'
import { historyField, undo } from '@codemirror/commands'
import { newLine, noteBody, noteBodyMax, noteText, openNoteText, reshape, settled, titleAfter, toggleLook, inserted, fromTitle, intoTitle, titleStep, type TitleStep } from '../../src/renderer/src/notes/note-text'

// #1148, the review of 2026-12-28 (reports/review/2026-12-28-desktop-notes-editor-50a5bb4e6.md): words no key may take away.
const open = (body: string, from = 0, to = from, full?: () => void): EditorState => openNoteText(body, noteText(full), 0).update({ selection: { anchor: from, head: to } }).state
const run = (state: EditorState, spec: TransactionSpec): EditorState => { const next = state.update(spec).state, more = settled(next); return more && more !== 'later' ? next.update(more).state : next }

test('Return over a selection takes the selected words alone, whatever the lines are', () => {
  for (const mark of ['', '- ', '* ', '3. ', '- [ ] ', '- [x] ', '> ', '## ']) for (const [from, to] of [[0, 1], [0, 2], [1, 2], [0, 5], [0, 7], [2, 6], [0, 8]] as const) {
    const state = open(`${mark}가나다라\n${mark}마바사\n끝줄`, from, to), text = state.doc.toString(), next = run(state, newLine(state)), body = noteBody(next), at = `${mark}${from}-${to}`
    assert.equal(next.doc.toString(), `${text.slice(0, from)}\n${text.slice(to)}`, at)
    // What is stored is what is seen.
    assert.equal(openNoteText(body, []).doc.toString(), next.doc.toString(), at); assert.ok(body.endsWith('끝줄'), at)
  }
})

test('a look, a shape or words put in that would make the note too long to be stored are not made, and that is said', () => {
  const lines = Array.from({ length: 29_000 }, () => '가나').join('\n'); assert.ok(lines.length < noteBodyMax && lines.length > 80_000)
  for (const make of [(state: EditorState) => reshape(state, 'check'), (state: EditorState) => reshape(state, 'bullet'), (state: EditorState) => toggleLook(state, 'bold'), (state: EditorState) => inserted(state, `${'나'.repeat(40_000)}`, { from: 0, to: 0 })]) {
    let told = 0; const state = open(lines, 0, lines.length, () => { told++ }), next = state.update(make(state)).state
    assert.ok(noteBody(next).length <= noteBodyMax); assert.equal(noteBody(next), lines); assert.equal(told, 1)
  }
  const small = open('가나\n다라', 0, 5); assert.equal(noteBody(small.update(reshape(small, 'check')).state), '- [ ] 가나\n- [ ] 다라')
})

test('a title cut in two and written in since: taking it back loses no word', () => {
  const steps = (before: EditorState, act: () => EditorState): TitleStep[] => { void before; const out: TitleStep[] = []; undoing = out; act(); return out }
  let undoing: TitleStep[] = []
  const back = (state: EditorState): EditorState => { let next = state; undo({ state, dispatch: each => { next = each.state; for (const effect of each.effects) if (effect.is(titleStep)) undoing.push(effect.value) } }); return next }
  const down = open('본문').update(fromTitle(open('본문'), '장보기 목록', 3)).state; let after = down
  const [step] = steps(down, () => after = back(down)); assert.equal(after.doc.toString(), '본문')
  assert.deepEqual(titleAfter('장보기', step!, 200), { title: '장보기 목록', left: '' })
  assert.deepEqual(titleAfter('장보기 고침', step!, 200), { title: '장보기 고침 목록', left: '' })
  assert.deepEqual(titleAfter('장'.repeat(199), step!, 200), { title: '장'.repeat(199), left: ' 목록' }, 'no room: it stays in the text')
  // The first line went up, the title was written in, and it is taken back: the words are in the text again, and go from the title where they still end it.
  const first = open('첫 줄\n둘째'), up = first.update(intoTitle(first, '제목', 200)!).state, [again] = steps(up, () => back(up))
  assert.deepEqual(titleAfter('새 제목첫 줄', again!, 200), { title: '새 제목', left: '' }); assert.deepEqual(titleAfter('다른 것', again!, 200), { title: '다른 것', left: '' })
})

test('typing keeps one note for a step back, not one for every letter', () => {
  let state = open('- 하나\n- 둘\n\n**굵은** 글', 0)
  const time = Date.now(), letters = 400
  for (let at = 0; at < letters; at++) state = state.update({ changes: { from: at, insert: '가' }, selection: { anchor: at + 1 }, userEvent: 'input.type' }).state
  assert.ok(Date.now() - time < 60_000)
  const kept = (state.field(historyField) as { done: { effects: unknown[] }[] }).done, effects = kept.reduce((sum, each) => sum + each.effects.length, 0)
  assert.ok(effects <= kept.length, `${effects} for ${kept.length} steps`)
  while (undo({ state, dispatch: each => { state = each.state } })); assert.equal(noteBody(state), '- 하나\n- 둘\n\n**굵은** 글')
})

test('reading only the lines typed in finds what reading the whole note finds', () => {
  let seed = 7; const any = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
  const bits = ['가', ' ', '*', '**', '~~', '- ', '1. ', '[ ] ', '- [x] ', '#', '# ', '> ', '`', '```', '---', '<u>', '</u>', '\n', '나다'], starts = ['', '- 가\n- 나\n**굵은** 글\n---\n끝', '1. 하나\n2. 둘\n\n> 인용 *기운*\n`값`', '앞\n```\n코드\n```\n뒤']
  let found = 0
  for (let round = 0; round < 400; round++) {
    let state = open(starts[any(starts.length)]!)
    for (let step = 0; step < 14; step++) {
      const from = any(state.doc.length + 1), to = any(4) ? from : Math.min(state.doc.length, from + any(5)), change = state.update({ changes: { from, to, insert: any(5) ? bits[any(bits.length)]! : '' }, selection: { anchor: any(2) ? from : 0 }, userEvent: 'input.type' })
      state = change.state
      const whole = settled(state), quick = settled(state, change.changes)
      assert.equal(quick === null, whole === null, JSON.stringify([noteBody(state), from, to]))
      if (whole === 'later') break // A mark that waits: the field reads the whole note until it is settled.
      if (whole) { found++; state = state.update(whole).state }
    }
  }
  assert.ok(found > 100)
})

test('the caret moved after steps back leaves the steps forward, and a copy with nothing chosen leaves the clipboard', () => {
  const field = readFileSync('src/renderer/src/notes/note-field.tsx', 'utf8')
  assert.match(field, /if \(!mine && \(changed \|\| \(update\.selectionSet && waiting\)\)\) settle/)
  assert.match(field, /for \(const kind of \['copy', 'cut'\] as const\) holder\.current!\.addEventListener\(kind, event => \{ if \(view\.current\?\.state\.selection\.main\.empty\) event\.stopPropagation\(\) \}, true\)/)
})

test('«공유» offers no one this account blocked, and «취소» while it waits puts nothing anywhere', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), box = readFileSync('src/renderer/src/notes/note-share-box.tsx', 'utf8')
  const targets = session.slice(session.indexOf('  wordTargets(): ForwardTarget[] {'), session.indexOf('  flushCloudDrafts()'))
  assert.match(targets, /blockedPeerOf\(dialog, this\.profile\.uid, this\.contacts\.snapshot\.blocked \?\? null\) \? \[\] : \[target\]/); assert.match(targets, /this\.forwardDestination\(chatId, true\)/)
  assert.match(box, /await savedChatReady\(accountUid\)\n\s+if \(gone\.current\) return\n/); assert.match(box, /if \(gone\.current\) return\n\s+close\(\); controller\.openChat\(chatId\)/)
})
