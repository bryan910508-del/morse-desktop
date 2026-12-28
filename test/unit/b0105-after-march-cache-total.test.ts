// Carried from the line after March (tests of f588603cf).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// ★2 (3월 다음 only — the per-type box is a 3월 screen) tdesktop settings_local_storage.cpp:1778-1804: after one kind of cache
// is cleared, the total is counted again. Here the row went blank (setCache(null)) and stayed so: the size is read only when
// «clearing» changes.
test('G29-2 the cache row counts its size again after one kind is cleared', () => {
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.doesNotMatch(settings, /showCacheTypesBox\(\(\) => \{ void clear\(\) \}, \(\) => setCache\(null\)\)/)
  assert.match(settings, /showCacheTypesBox\(\(\) => \{ void clear\(\) \}, \(\) => setCacheRead\(read => read \+ 1\)\)/)
  assert.match(settings, /setCache\(null\)\) \}, \[clearing, cacheRead\]\)/)
})
