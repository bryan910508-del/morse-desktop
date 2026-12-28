import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { clearsHistory } from '../../src/renderer/src/dialogs/clear-history-box'

const read = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')

// Contract B327b §2-5: a channel's discussion has no «나에게만», on the phones neither.
test('«대화 기록 삭제» is not offered in a channel\'s discussion, in the room\'s menu and the list\'s', () => {
  const dialog = (patch: object): Parameters<typeof clearsHistory>[0] => ({ id: 'c1', kind: 'group', ...patch }) as Parameters<typeof clearsHistory>[0]
  assert.deepEqual([{}, { kind: 'direct' }, { discussion: true, id: 'channel_discuss_1' }, { kind: 'secret' }, { id: 'memo_me' }].map(patch => clearsHistory(dialog(patch))), [true, true, false, false, true])
  assert.match(read('history/history-widget.tsx'), /dialog && clearsHistory\(dialog\) \? \{ label: tr\('대화 기록 삭제'\)/); assert.match(read('dialogs/dialogs-widget.tsx'), /status === 'ready' && clearsHistory\(dialog\)\n\s*\? \{ label: tr\('대화 기록 삭제'\)/)
})
