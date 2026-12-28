// Carried from the line after March (tests of ea69b59e).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-67 (reports/desktop/2026-12-16-p2-gaps-67.md): the forward boxes' search field, as tdesktop's PeerListBox
// (boxes/peer_list_box.cpp): ↑↓ choose a row (:230-238 · selectSkip), Enter takes the chosen row, else — only while searching —
// the first row drawn, Saved Messages included (:2540-2554; nothing without a search: noSearchSubmits has no taker here),
// Backspace in an empty field takes the last chip off (ui/widgets/multi_select.cpp:910-913 · :923-924). And the forward box's
// choosing ends when nothing is chosen — one press opens that chat again (window_peer_menu.cpp:3266-3280, `!count`).
test('G67-F1 the search field\'s keys: ↑↓ choose, Enter the chosen or the first found, Backspace the last chip', async () => {
  const { peerSearchKey } = await import('../../src/renderer/src/boxes/peer-keys')
  const order = ['memo_me', 'room:r1', 'chat1', 'chat2']
  assert.deepEqual(peerSearchKey('ArrowDown', '', null, order, 0, false), { kind: 'step', step: 1 })
  assert.deepEqual(peerSearchKey('ArrowUp', 'ki', 'chat1', order, 0, false), { kind: 'step', step: -1 })
  assert.deepEqual(peerSearchKey('Enter', '', 'chat2', order, 0, false), { kind: 'choose', key: 'chat2' }, 'the chosen row')
  assert.deepEqual(peerSearchKey('Enter', 'ki', null, order, 0, false), { kind: 'choose', key: 'memo_me' }, 'searching: the first drawn, Saved Messages too')
  assert.equal(peerSearchKey('Enter', '', null, order, 0, false), null, 'no search, nothing chosen: nothing')
  assert.equal(peerSearchKey('Enter', '  ', null, order, 0, false), null)
  assert.equal(peerSearchKey('Enter', 'ki', null, [], 0, false), null)
  assert.equal(peerSearchKey('Enter', 'ki', null, order, 0, true), null, 'an IME composition')
  assert.equal(peerSearchKey('ArrowDown', 'ki', null, order, 0, true), null, 'the input method moves in its own list')
  assert.deepEqual(peerSearchKey('Backspace', '', null, order, 2, false), { kind: 'remove-last' })
  assert.equal(peerSearchKey('Backspace', 'k', null, order, 2, false), null)
  assert.equal(peerSearchKey('Backspace', '', null, order, 0, false), null)
  assert.equal(peerSearchKey('a', '', null, order, 0, false), null)
})
test('G67-F2 the forward box: keys through peerSearchKey, the chosen row marked, choosing ends at none', () => {
  const box = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8')
  assert.match(box, /const action = peerSearchKey\(event\.key, query, picked, order, chips\.length, composingKey\(event\.nativeEvent\)\)/)
  assert.match(box, /if \(action\?\.kind === 'remove-last' && !busy\) \{ event\.preventDefault\(\); chips\[chips\.length - 1\]!\.remove\(\) \}/)
  assert.match(box, /else if \(action\?\.kind === 'choose'\) \{ event\.preventDefault\(\); if \(!busy\) pickKey\(action\.key, event\) \}/)
  assert.match(box, /useEffect\(\(\) => \{ if \(!chosen && picking && !busy && !several\) setPicking\(false\) \}, \[chosen, picking, busy, several\]\)/)
  assert.match(box, /className=\{`peer-row\$\{picked === saved\.chatId \? ' selected' : ''\}`\}/)
  assert.doesNotMatch(box, /event\.key === 'Enter' && others\[0\]/)
})
test('G67-F3 the channel post\'s forward box takes ↑↓ and Enter too', () => {
  const box = readFileSync('src/renderer/src/boxes/channel-forward-box.tsx', 'utf8')
  assert.match(box, /const action = peerSearchKey\(event\.key, query, picked, order, 0, composingKey\(event\.nativeEvent\)\)/)
  assert.match(box, /else if \(action\?\.kind === 'choose'\) \{ event\.preventDefault\(\); if \(!busy\) pickKey\(action\.key, event\.shiftKey\) \}/)
  assert.match(box, /className=\{`peer-row\$\{picked === target\.chatId \? ' selected' : ''\}`\} data-key=\{target\.chatId\}/)
})
