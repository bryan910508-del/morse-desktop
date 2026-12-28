import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { autoSearchDelay, searchCounter, searchStep, searchStepKey } from '../../src/renderer/src/history/search-steps'

// P2 gaps 11-27 second round ⑤ (review 18:3x): the in-chat search goes as tdesktop's does
// (history/view/controls/history_view_compose_search.cpp @42f8a36d4):
// - it searches by itself 0.9 s after typing stops (requestSearchDelayed :596-608, AutoSearchTimeout config.h:19), Enter at once;
// - found, it shows «1 / N» and goes to the first (setTotal → setCurrent(1) :810-812, :997 → jump :1014-1035);
// - next and previous (:776-779; next = an older message, the list is newest first), F3 / Shift+F3 and on macOS ⌘G / ⇧⌘G
//   (:782-800); at the end of what was found so far it searches further back (:1020-1026);
// - a result picked in the list becomes the current one (:1037-1044).

test('0.9 s, as tdesktop\'s AutoSearchTimeout', () => { assert.equal(autoSearchDelay, 900) })

test('a step: the next result, more to find, or nothing', () => {
  assert.deepEqual(searchStep(1, 1, 5, false), { kind: 'go', index: 2 })
  assert.deepEqual(searchStep(2, -1, 5, false), { kind: 'go', index: 1 })
  assert.deepEqual(searchStep(1, -1, 5, false), { kind: 'none' }, 'nothing newer than the first')
  assert.deepEqual(searchStep(5, 1, 5, false), { kind: 'none' }, 'the last, nothing more to find')
  assert.deepEqual(searchStep(5, 1, 5, true), { kind: 'more' }, 'the last found so far: search further back')
  assert.deepEqual(searchStep(0, 1, 0, false), { kind: 'none' })
})

test('the counter: «n / m», «+» while more may be found, none before a result is picked', () => {
  assert.equal(searchCounter(1, 5, false), '1 / 5')
  assert.equal(searchCounter(3, 20, true), '3 / 20+')
  assert.equal(searchCounter(0, 5, false), '')
})

test('the keys: F3 and Shift+F3 everywhere; ⌘G and ⇧⌘G on macOS only', () => {
  const key = (input: Partial<{ key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }>) =>
    ({ key: '', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...input })
  assert.equal(searchStepKey(key({ key: 'F3' }), 'Windows'), 1)
  assert.equal(searchStepKey(key({ key: 'F3', shiftKey: true }), 'macOS'), -1)
  assert.equal(searchStepKey(key({ key: 'g', metaKey: true }), 'macOS'), 1)
  assert.equal(searchStepKey(key({ key: 'G', metaKey: true, shiftKey: true }), 'macOS'), -1)
  assert.equal(searchStepKey(key({ key: 'g', ctrlKey: true }), 'Windows'), 0)
  assert.equal(searchStepKey(key({ key: 'g', metaKey: true }), 'Windows'), 0)
  assert.equal(searchStepKey(key({ key: 'F3', altKey: true }), 'Windows'), 0)
})

test('the panel: typing searches after the pause, a result arriving is gone to, the buttons, keys and counter are there', () => {
  const panel = readFileSync('src/renderer/src/history/chat-search.tsx', 'utf8')
  assert.match(panel, /setTimeout\(\(\) => \{ void start\(\) \}, autoSearchDelay\)/)
  assert.match(panel, /if \(value && value\.id === active\.current && value\.hits\.length && current === 0\) \{ setCurrent\(1\); void jump\(value\.hits\[0\]!\.id\) \}/)
  assert.match(panel, /const way = searchStepKey\(event, platform\)/)
  assert.match(panel, /aria-label=\{tr\('이전 결과'\)\}/)
  assert.match(panel, /aria-label=\{tr\('다음 결과'\)\}/)
  assert.match(panel, /onClick=\{\(\) => \{ setCurrent\(index \+ 1\); fold\(\); void jump\(hit\.id\) \}\}/)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) {
    const words = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    for (const word of ['이전 결과', '다음 결과', '검색어를 입력하세요.']) assert.ok(words[word], `${file}: ${word}`)
  }
})
