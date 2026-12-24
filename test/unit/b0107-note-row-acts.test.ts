import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SpaceNotesReader } from '../../src/main/accounts/space-notes'

// #150 after (found on the app, 12-20): a note row's right-click «노트 삭제» and «고정» failed for every note but the open one — main took a delete and a
// pin only for the note selected in the editor («현재 노트 원문에서 편집을 다시 시작해 주세요.»). The menu acts on its row, as tdesktop's does
// (window_peer_menu.cpp: the row's own thread, not the open chat): a note of the list shown, at the version shown. An edit still begins from the open note.
const version = '1:0', note = (id: string) => ({ id, version, title: id, body: 'text', pinned: false, updated: { seconds: 1, nanos: 0, id } })
function reader(): SpaceNotesReader {
  const notes = new SpaceNotesReader('me', { signal: new AbortController().signal } as never, () => true, () => {}), inner = notes as unknown as Record<string, unknown>
  inner.owner = { requestId: 'list', abort: new AbortController(), reader: { close() {} } }
  inner.notes = new Map(['open', 'other'].map(id => [id, note(id)])); inner.remoteDocs = new Map(['open', 'other'].map(id => [id, { name: id, updateTime: { seconds: '1', nanos: 0 } }]))
  inner.selectedId = 'open'; inner.value = { ...(inner.value as object), status: 'ready', requestId: 'list', rows: [] }
  return notes
}
const pin = (notes: SpaceNotesReader, noteId: string, at = version) => (notes as unknown as { pinSource(request: object, exact: boolean): { name: string } }).pinSource({ id: 'p', requestId: 'list', noteId, version: at, pinned: false, desired: true }, true)
const target = (noteId: string, at = version, requestId = 'list') => ({ noteId, requestId, version: at })

test('a note of the list that is not open can be deleted and pinned from its row', () => {
  const notes = reader()
  assert.deepEqual(notes.removalSource(target('other')), { title: 'other', body: 'text' }); assert.deepEqual(notes.removalSource(target('open')), { title: 'open', body: 'text' })
  assert.equal(pin(notes, 'other').name, 'other'); assert.equal(pin(notes, 'open').name, 'open')
})

test('not at another version, from another list, or a note the list does not hold', () => {
  const notes = reader()
  for (const wrong of [target('other', '2:0'), target('other', version, 'before'), target('gone')]) assert.throws(() => notes.removalSource(wrong))
  assert.throws(() => pin(notes, 'other', '2:0')); assert.throws(() => pin(notes, 'gone'))
})

test('an edit begins only from the note that is open', () => {
  const notes = reader(); assert.equal(notes.editDraftSource(target('open')).body, 'text'); assert.throws(() => notes.editDraftSource(target('other')))
})

test('the delete reads its words by the list, not by the editor', () => {
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /\}, target => this\.spaceNotes\.removalSource\(target\), \(command, validate\) => this\.delivery\.noteRemovalState/)
})
