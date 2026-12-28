import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bytes } from '../../src/renderer/src/app/format'
import { setLanguage } from '../../src/shared/i18n'

// #1077: sizes are written as the phones write them (Android TransferBytes.size) — 1,024 to a unit, one decimal, rounded.
test('a size under 1 KB is in bytes, and KB, MB and GB keep one decimal, rounded', () => {
  assert.equal(bytes(0), '0 KB')
  assert.equal(bytes(20), '20 B')
  assert.equal(bytes(1023), '1023 B')
  assert.equal(bytes(1024), '1.0 KB')
  assert.equal(bytes(1535), '1.5 KB')
  assert.equal(bytes(36681), '35.8 KB')
  assert.equal(bytes(482304), '471.0 KB')
  assert.equal(bytes(1024 * 1024 - 1), '1024.0 KB')
  assert.equal(bytes(1024 * 1024), '1.0 MB')
  assert.equal(bytes(2189438), '2.1 MB')
  assert.equal(bytes(1.99 * 1024 * 1024 * 1024), '2.0 GB')
})
test('the decimal point is the one of the app\'s language', () => {
  try {
    for (const [language, words] of [['ru', '471,0 KB'], ['en', '471.0 KB'], ['ja', '471.0 KB'], ['ko', '471.0 KB']] as const) {
      setLanguage(language); assert.equal(bytes(482304), words, language)
    }
    setLanguage('ru'); assert.equal(bytes(2189438), '2,1 MB')
  } finally { setLanguage('ko') }
})
