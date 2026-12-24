import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { showsStartWays } from '../../src/shared/start-ways'

// Backlog #108 (marketing G2, review 11-29 12:5x; plan reports/desktop/2026-11-29-empty-dialogs-ways.md): a new account
// saw its list with the notes row alone and nothing to do — «아직 대화가 없습니다» never showed in the whole list, the
// notes row being always there (B503), and the ways to a first chat sat two menus deep. tdesktop shows, for an empty
// whole list, «You have no conversations yet» with «New Message» and «New contact» (dialogs_inner_widget.cpp:5024-5100);
// Telegram-Android shows the contacts on Telegram below a short list (DialogsAdapter.java:1635-1651). Morse reads no
// phone contacts, so it shows the three ways to make one: invite a friend, find a Morse ID, my QR.
const view = (rows: string[], extra: Partial<Parameters<typeof showsStartWays>[0]> = {}) => showsStartWays({ folder: 'all', archived: false, query: '', ready: true, rows, ...extra })

test('the ways show in the whole list when it holds nothing but the notes row', () => {
  assert.equal(view(['notes']), true)
  assert.equal(view([]), true)
  for (const kind of ['dialog', 'inquiry', 'pending', 'archive']) assert.equal(view(['notes', kind]), false, kind)
  assert.equal(view(['notes'], { folder: 'personal' }), false)
  assert.equal(view(['notes'], { archived: true }), false)
  assert.equal(view(['notes'], { query: '민' }), false)
  assert.equal(view(['notes'], { ready: false }), false, 'not while the list is loading')
})

test('the list draws them below its rows; each way opens its box, «내 QR» only with a Morse ID', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /showsStartWays\(\{ folder, archived, query, ready: status === 'ready', rows: rows\.map\(row => row\.kind\) \}\)/)
  const ways = widget.slice(widget.indexOf('function StartWays('), widget.indexOf('\n}\n', widget.indexOf('function StartWays(')))
  assert.ok(ways.length > 0)
  assert.match(ways, /tr\('아직 대화가 없습니다'\)/)
  assert.match(ways, /tr\('친구를 초대하거나 Morse ID로 찾아 대화를 시작해 보세요\.'\)/)
  assert.match(ways, /onClick=\{\(\) => showInviteBox\(accountUid\)\}[^\n]*tr\('친구 초대'\)/)
  assert.match(ways, /onClick=\{\(\) => showAddContactBox\(accountUid\)\}[^\n]*tr\('아이디로 찾기'\)/)
  assert.match(ways, /self\?\.userId && <button[^\n]*showProfileShareBox\(self\.displayName, self\.userId, [^\n]*tr\('내 QR'\)/)
})
