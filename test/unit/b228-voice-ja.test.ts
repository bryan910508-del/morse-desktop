import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { transcriptLanguageNames } from '../../src/shared/voice-transcript-locale'

// backlog #228 v3 (review 12-07 09:5x, 3월 다음 only — the line with Japanese): «다른 언어로 텍스트 변환» and «변환할 언어» in
// Japanese, marketing's words (contracts/voice-transcript-language-draft.md «덧», the «文字起こし» form); 日本語 is one of
// the languages to choose.

test('VJ-1 the menu and the chooser speak Japanese', () => {
  const ja = JSON.parse(readFileSync('src/shared/i18n/ja.json', 'utf8')) as Record<string, string>
  assert.equal(ja['다른 언어로 텍스트 변환'], '別の言語で文字起こし')
  assert.equal(ja['변환할 언어'], '文字起こしの言語')
  assert.equal(transcriptLanguageNames.ja, '日本語')
})
