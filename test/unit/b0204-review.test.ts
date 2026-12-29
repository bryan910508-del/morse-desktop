import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { notifyViewPatch } from '../../src/shared/notify-view'

// 2-04 release review (review 11-30 12:4x, tree diff 114cb510 → 58aa63f8, reports/desktop/2026-11-30-0204-release-review.md).
const list = (): string => readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')

// ① #81 ⓐ 8eb5674c: the search field's focus opens the recent list, and the chat list focuses the field whenever it mounts
// with a ⌘/Ctrl+F counter above 0 — so after one ⌘F, every time the list came back (one column after a chat, the channels
// tab and back, another account) it showed «최근» in the rows' place. Only a ⌘F not yet answered focuses the field.
test('① the chat list focuses its search only for a ⌘F it has not answered yet', () => {
  const source = list()
  assert.match(source, /let searchFocusTaken = 0/)
  assert.match(source, /useEffect\(\(\) => \{ if \(searchFocus > searchFocusTaken\) \{ if \(selecting\) \{ setChosen\(null\); return \} searchFocusTaken = searchFocus; search\.current\?\.focus\(\); search\.current\?\.select\(\) \} \}, \[searchFocus, selecting\]\)/)
})

// ② The recent row's menu gave the focus back to the search field after any close — a click into the message field that
// closed it had its focus taken, and the words typed next went to the search.
test('② the recent row\'s menu gives the focus back only when nothing else took it', () => {
  assert.match(list(), /onClose: \(\) => \{ requestAnimationFrame\(\(\) => \{ const now = document\.activeElement; if \(!document\.querySelector\('\.layer'\) && \(!now \|\| now === document\.body\)\) search\.current\?\.focus\(\) \}\) \}/)
})

// ③ Esc on a recent row closed the list and focused the field, whose focus opened it again in the same batch.
test('③ Esc on a recent row closes the list', () => {
  assert.match(list(), /if \(event\.key === 'Escape' && recentShown\) \{ event\.preventDefault\(\); search\.current\?\.focus\(\); setRecentOpen\(false\); return \}/)
})

// ④ #81 ⓑ 913b32ce: the speed menu's hover timer is the module's, so a bar gone within 300 ms opened the menu at a detached
// button (near the window's corner), its choices changing the kept speed.
test('④ the speed menu opens only over a button still on screen', () => {
  assert.match(readFileSync('src/renderer/src/history/playback-bar.tsx', 'utf8'), /function openSpeedMenu\(button: HTMLElement\): void \{\n  clearTimeout\(hover\)\n  if \(!button\.isConnected\) return/)
})

// ⑤ gaps-4 #7: tdesktop's ShowArchive opens the archive only when it holds chats, else the key is not taken
// (dialogs_inner_widget.cpp:6294-6305); Morse opened an empty one and cleared the search typed.
test('⑤ ⌘9 opens the archive only when it holds a chat', () => {
  assert.match(readFileSync('src/renderer/src/window/main-window.tsx', 'utf8'), /case 'show-archive': if \(!\(dialogs \?\? \[\]\)\.some\(dialog => dialog\.archived\) && !shownArchiveLine\(accountUid\)\) return false; controller\.openArchive\(\); return true/)
})

// ⑥ gaps-3 #4 3425382c: unticking «preview» left the name off for someone whose preview was on from before the name box
// (no showNotificationName kept, read false) — both boxes unticked. tdesktop goes from ShowPreview to ShowName
// (settings_notifications.cpp:1085-1127): the name box stays ticked.
test('⑥ the preview off keeps the name', () => {
  assert.deepEqual(notifyViewPatch('preview', false), { showNotificationPreview: false, showNotificationName: true })
})

// ⑦ gaps-4 #10 42609126: the contacts box's last-seen order listens to presenceRedacted/{me} whole. Its «off» went through
// requireActive (refused once another account is active, the refusal swallowed), and nothing else ended it but the account
// closing — a lock or another account kept it on. And a person watched one by one, let go while the order listened, kept an
// «online» nobody refreshed after the order ended (it was never the order's).
async function owner(fields: Record<string, unknown>) {
  const module = await import('../../src/main/accounts/presence') as unknown as { AccountPresence: { prototype: object } }
  return Object.assign(Object.create(module.AccountPresence.prototype), {
    uid: 'me', closed: false, watching: true, groupCounted: false, groupCount: { setFront: () => {}, close: () => {} }, changed: () => {}, surfaces: new Map(), watched: new Map(), values: new Map(),
    ordered: new Set(), resolving: new Set(), held: { forget: () => {}, start: () => {} }, stopOrder: null,
    db: () => { throw new Error('asked the database') }, ...fields
  }) as { setWatching(on: boolean): void; watchOrder(on: boolean): void; setPeers(surface: string, uids: string[]): void; values: Map<string, unknown>; stopOrder: unknown }
}
test('⑦-a a lock or another account ends the last-seen order, which does not start again until shown', async () => {
  let stopped = 0
  const presence = await owner({ stopOrder: () => { stopped++ } })
  presence.setWatching(false)
  assert.equal(stopped, 1)
  assert.equal(presence.stopOrder, null)
  presence.watchOrder(true)
  assert.equal(presence.stopOrder, null, 'not while not watching')
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /if \(on !== true\) \{ accounts\.all\.find\(session => session\.profile\.uid === identifier\(uid\)\)\?\.presence\.watchOrder\(false\); return \}/)
})
test('⑦-b someone let go while the order listened loses an «online» when the order ends', async () => {
  const presence = await owner({ stopOrder: () => {}, surfaces: new Map([['dialogs', ['x']]]), watched: new Map([['x', () => {}]]), values: new Map([['x', { s: 'online' }]]) })
  presence.setPeers('dialogs', [])
  assert.equal(presence.values.has('x'), true, 'kept while the order listens')
  presence.watchOrder(false)
  assert.equal(presence.values.has('x'), false)
})
