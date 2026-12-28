import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #937 (marketing 12-25 04:46, handoff/desktop-0.241.65-notes-draft.md «앱 글»): four words as the two phones say them.
const table = (code: string): Record<string, unknown> => JSON.parse(readFileSync(`src/shared/i18n/${code}.json`, 'utf8')) as Record<string, unknown>
test('Russian says who has read as it says who has not, and a dropped change is dropped, not cancelled', () => {
  const ru = table('ru'), seen = 'Прочитали: {0}'
  assert.deepEqual(ru['{0}명 읽음'], { one: seen, few: seen, many: seen, other: seen }); assert.equal(ru['읽은 사람'], 'Прочитали')
  assert.equal(ru['변경 사항을 버릴까요?'], 'Сбросить изменения?'); assert.equal(ru['취소'], 'Отмена')
})
test('the button of three dots is «More», and the one that unfolds words keeps its own', () => {
  assert.deepEqual(['en', 'ru'].map(code => [table(code)['더 보기\u0004menu'], table(code)['더 보기']]), [['More', 'Show more'], ['Ещё', 'Показать больше']])
})
test('a note’s dropped change says the same word in its menu, its question and the button, in Russian too', () => {
  const ru = table('ru'); assert.deepEqual([ru['변경 버리기'], ru['버리기\u0004changes'], ru['변경을 버리지 못했습니다.']], ['Сбросить изменения', 'Сбросить', 'Не удалось сбросить изменения.'])
  assert.match(readFileSync('src/renderer/src/notes/note-editor.tsx', 'utf8'), /confirmBox\(\{ title: tr\('변경 버리기'\), text: [^\n]*, confirm: tr\('버리기', \[\], 'changes'\), danger: true \}\)/)
})
