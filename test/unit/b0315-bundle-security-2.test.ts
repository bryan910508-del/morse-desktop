import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as fileTypes from '../../src/main/media/file-types'

// 3월 다음 묶음 보안 한 번 (review 12-04 18:2x ③, reports/desktop/2026-12-04-0315-bundle-security-2.md), two P3 in this day's code:
// SB-1 (D24): a received name like «보고서.exe pdf» has the extension «exe pdf» — the box asks about that, and «이 파일 종류는
//   다시 묻지 않기» kept its first word «exe», so a later real .exe opened without «실행할까요?». tdesktop keeps the very
//   extension it asked about (data_document_resolver.cpp:114-118): only a kind the box names is remembered, and a name
//   whose extension is not one kind offers no box to tick.
// SB-2 (ranged video finish, 80fd22e4): a part that fails while the whole is gathered (a lost line, a cancel, the lock)
//   left the partly filled plain copy to the collector; it is zeroed before the failure goes on (security checklist 10).
const f = fileTypes as unknown as Record<string, unknown>

test('SB-1 only the kind the box names is remembered', () => {
  const remembered = f.rememberedKind as ((extension: string) => string | null) | undefined
  assert.equal(typeof remembered, 'function')
  assert.equal(remembered!('exe'), 'exe')
  assert.equal(remembered!('PDF'), 'pdf')
  for (const name of ['exe pdf', 'a/b', '', 'x'.repeat(40)]) assert.equal(remembered!(name), null, name)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /const kind = rememberedKind\(extension\), remember = warning === 'address' \|\| kind !== null/)
  assert.match(main, /\.\.\.\(remember \? \{ checkboxLabel: warning === 'address' \? tr\('다시 묻지 않기'\) : tr\('이 파일 종류는 다시 묻지 않기'\), checkboxChecked: false \} : \{\}\)/)
  assert.doesNotMatch(main, /extensionList\(extension\)\[0\]/)
})

test('SB-2 a whole that fails half-gathered is zeroed', () => {
  const source = readFileSync('src/main/media/ranged-video.ts', 'utf8')
  assert.match(source, /try \{\s*for \(let index = 0; index < this\.parts; index\+\+\) \{[\s\S]*?\} catch \(error\) \{ whole\.fill\(0\); throw error \}/)
})
