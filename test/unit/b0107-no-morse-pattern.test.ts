import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

// The user's decision 12-06 18:2x (review 18:28 ①): the «Morse 패턴» background leaves the 1-07 release. Its picture
// (resources/brand/backgrounds/chat_bg_9.jpg, af21f07c 2026-09-16, the same 179,530 B as iOS) has no maker or rights record,
// and what it shows does not belong in the app. The background box no longer offers it, main no longer reads it, and the
// picture is not packed (electron.vite.config.ts publicDir resources/brand).
test('NP-1 no «Morse 패턴»: not offered, not read, not packed', () => {
  assert.equal(existsSync('resources/brand/backgrounds/chat_bg_9.jpg'), false)
  const box = readFileSync('src/renderer/src/boxes/chat-background-box.tsx', 'utf8')
  assert.ok(!box.includes("tr('Morse 패턴')") && !box.includes('pickBuiltinBackgroundPhoto') && !box.includes('Sparkles'))
  for (const path of ['src/main/index.ts', 'src/preload/index.ts', 'src/shared/model.ts']) {
    const source = readFileSync(path, 'utf8')
    assert.ok(!source.includes('chat_bg_9') && !source.includes('pick-builtin-background-photo') && !source.includes('pickBuiltinBackgroundPhoto'), path)
  }
  for (const locale of ['en', 'ru', 'ja']) {
    if (!existsSync(`src/shared/i18n/${locale}.json`)) continue
    assert.equal(JSON.parse(readFileSync(`src/shared/i18n/${locale}.json`, 'utf8'))['Morse 패턴'], undefined, locale)
  }
})
