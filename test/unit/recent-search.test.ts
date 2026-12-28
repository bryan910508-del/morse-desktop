import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { bumpRecent, recentDialogs, recentIds, recentSearchLimit, removeRecent } from '../../src/shared/recent-search'

// Backlog #81 ⓐ (review 11-28 10:4x): an empty search field with the focus shows the chats chosen from earlier searches,
// as tdesktop's Suggestions do. Data::RecentPeers keeps the peers chosen from a search result, newest first, at most 48
// (data/components/recent_peers.cpp:23 · :53-68), bumped only when a row is chosen while there is a query
// (dialogs/dialogs_widget.cpp:986-990); the list shows while the search field has the focus and nothing is typed
// (updateSuggestions :2112-2115 · :2163-2166) under «Recent» with «Clear» (dialogs_suggestions.cpp:908-926), and a row's
// menu removes it or clears them all (:866-890). TA the same (DialogsSearchAdapter.java:518 · :722).

test('the list: newest first, each once, at most 48; a row taken out or the whole list cleared', () => {
  assert.equal(recentSearchLimit, 48)
  assert.deepEqual(bumpRecent([], 'a'), ['a'])
  assert.deepEqual(bumpRecent(['a', 'b', 'c'], 'c'), ['c', 'a', 'b'])
  assert.deepEqual(bumpRecent(['a', 'b'], 'a'), ['a', 'b'])
  const full = Array.from({ length: 48 }, (_, index) => `c${index}`)
  const bumped = bumpRecent(full, 'new')
  assert.equal(bumped.length, 48)
  assert.equal(bumped[0], 'new')
  assert.ok(!bumped.includes('c47'))
  assert.deepEqual(removeRecent(['a', 'b', 'c'], 'b'), ['a', 'c'])
  assert.deepEqual(removeRecent(['a'], 'x'), ['a'])
})

test('what this device kept is read with care: only short strings, each once, at most 48', () => {
  assert.deepEqual(recentIds(['a', 'b', 'a', 3, null, '', 'x'.repeat(201)]), ['a', 'b'])
  assert.deepEqual(recentIds('a'), [])
  assert.deepEqual(recentIds(null), [])
  assert.equal(recentIds(Array.from({ length: 60 }, (_, index) => `c${index}`)).length, 48)
})

test('only chats still in the list show: a chat left, deleted for me or gone is not a row; the room of one\'s own is one as any (#1150)', () => {
  const dialogs = [{ id: 'a' }, { id: 'b' }, { id: 'memo_me' }]
  assert.deepEqual(recentDialogs(['b', 'gone', 'a', 'memo_me'], dialogs).map(dialog => dialog.id), ['b', 'a', 'memo_me'])
  assert.deepEqual(recentDialogs([], dialogs), [])
})

test('the chat list: bumped on a row chosen while searching, shown with the focus and no query, kept per account and forgotten with it', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /const recentShown = recentOpen && !query && recent\.length > 0/)
  assert.match(widget, /onFocus=\{\(\) => setRecentOpen\(true\)\}/)
  assert.match(widget, /onChosen=\{query \? chosenFromSearch : undefined\}/)
  assert.match(widget, /else if \(event\.key === 'Enter' && rows\[0\]\) \{ const row = rows\[0\]; if \(row\.kind === 'dialog'\) \{ bumpRecentSearch\(accountUid, row\.dialog\.id\); controller\.openChat\(row\.dialog\.id\) \}/)
  assert.match(widget, /tr\('최근'\)/)
  assert.match(widget, /tr\('최근 목록에서 지우기'\)/)
  assert.match(widget, /tr\('검색 기록을 모두 지울까요\?'\)/)
  const store = readFileSync('src/renderer/src/dialogs/recent-search.ts', 'utf8')
  assert.match(store, /const key = \(accountUid: string\): string => `morse\.recentSearch\.\$\{accountUid\}`/)
  const values = readFileSync('src/renderer/src/app/account-window-values.ts', 'utf8')
  assert.match(values, /forgetRecentSearch\(accountUid\)/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  for (const text of ['최근', '최근 목록에서 지우기', '모두 지우기', '검색 기록을 모두 지울까요?', '최근 검색']) { assert.ok(en[text], text); assert.ok(ru[text], text) }
})
