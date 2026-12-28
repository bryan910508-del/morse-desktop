// Carried from the line after March (tests of 84dad6608).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// gaps-87 E6: the shared media tabs' list, failing, said «패널을 다시 열어 주세요» and nothing more; the channel feed offers a retry
// (channel-section.tsx). Now the failure carries «다시 시도», which reads the same tab again.
test('D86c-E6 a shared media list that failed offers «다시 시도»', () => {
  const media = readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8')
  assert.match(media, /const \[attempt, setAttempt\] = useState\(0\)/)
  assert.match(media, /\}, \[accountUid, chatId, filter, applied, attempt\]\)/)
  assert.equal((media.match(/<button type="button" className="button flat" onClick=\{\(\) => setAttempt\(value => value \+ 1\)\}>\{tr\('다시 시도'\)\}<\/button>/g) ?? []).length, 2)
})
