import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { cacheAgeMs, cacheDaySteps, cacheLimits, cacheLimitsDefaults, cacheSizeLabel, cacheSizeSteps, cacheTimeUnit } from '../../src/shared/cache-limits'
import { defaultPreferences } from '../../src/shared/model'
import { MediaCacheStore, type MediaCacheCommand } from '../../src/main/storage/media-cache-table'
import { MediaCache } from '../../src/main/accounts/media-cache'

// Review 12-02 17:3x (backlog #161 step 1, contracts/cache-limits.md): the cache's size and how long it keeps what is not
// used, chosen by the person — tdesktop's «Manage local storage» (settings/sections/settings_local_storage.cpp: the size
// steps TotalSizeLimitInMB :83-88, the time steps TimeLimitInDays :113-130 with «Never» last :132-147, the bars
// setupLimits :2047-2091, applied at once applyLimits :2093-). Until now Desktop kept a fixed 1 GB and 31 days.
const MB = 1024 * 1024, day = 24 * 60 * 60 * 1000

test('L-1 tdesktop\'s steps, today\'s values as the default, the words the bars say', () => {
  assert.deepEqual(cacheSizeSteps.map(bytes => bytes / MB), [200, 300, 400, 500, 600, 700, 800, 900, 1024, 2048, 3072, 4096, 5120, 6144, 7168, 8192, 9216, 10240])
  assert.deepEqual(cacheDaySteps, [7, 14, 21, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365, 0])
  assert.deepEqual(cacheLimitsDefaults, { bytes: 1024 * MB, days: 31 })
  assert.deepEqual(defaultPreferences.cacheLimits, cacheLimitsDefaults)
  assert.deepEqual(cacheTimeUnit(14), { unit: 'weeks', count: 2 })
  assert.deepEqual(cacheTimeUnit(31), { unit: 'months', count: 1 })
  assert.deepEqual(cacheTimeUnit(365), { unit: 'months', count: 12 }, 'TimeLimitText: days / 29')
  assert.deepEqual(cacheTimeUnit(0), { unit: 'never', count: 0 })
  assert.equal(cacheSizeLabel(1024 * MB), '1 GB')
  assert.equal(cacheSizeLabel(300 * MB), '300 MB')
})

test('L-2 a stored setting is read strictly: a value off the steps is the default; days 0 never ages', () => {
  assert.deepEqual(cacheLimits({ bytes: 2048 * MB, days: 90 }), { bytes: 2048 * MB, days: 90 })
  assert.deepEqual(cacheLimits({ bytes: 1500 * MB, days: 30 }), cacheLimitsDefaults)
  for (const raw of [null, 'big', { bytes: '1' }, []]) assert.throws(() => cacheLimits(raw), /캐시/)
  assert.equal(cacheAgeMs({ bytes: MB, days: 31 }), 31 * day)
  assert.equal(cacheAgeMs({ bytes: MB, days: 0 }), Number.MAX_SAFE_INTEGER)
})

test('L-3 the store takes new limits at once: smaller, the oldest go; shorter, the stale go; never, nothing ages', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'morse-cache-limits-'))
  try {
    let now = 1000
    const store = new MediaCacheStore(join(dir, 'media.sqlite'), randomBytes(32).toString('hex'), () => now, { bytes: 10_000, entries: 100, age: 100 * day })
    const put = (name: string): void => { now += day; store.execute({ kind: 'media-cache-write', key: MediaCache.key(name), data: Buffer.alloc(100, 1) }) }
    const has = (name: string): boolean => store.execute({ kind: 'media-cache-has', key: MediaCache.key(name) }) as boolean
    for (const name of ['a', 'b', 'c', 'd']) put(name)
    store.execute({ kind: 'media-cache-limits', bytes: 300, age: 100 * day } as MediaCacheCommand)
    assert.deepEqual(['a', 'b', 'c', 'd'].map(has), [false, true, true, true], 'over 300 bytes: the oldest went at once')
    store.execute({ kind: 'media-cache-limits', bytes: 10_000, age: day + 1 } as MediaCacheCommand)
    assert.deepEqual(['b', 'c', 'd'].map(has), [false, true, true], 'unused for more than a day: gone at once')
    store.execute({ kind: 'media-cache-limits', bytes: 10_000, age: Number.MAX_SAFE_INTEGER } as MediaCacheCommand)
    now += 1000 * day
    assert.deepEqual(['c', 'd'].map(has), [true, true], 'never: nothing ages')
    assert.throws(() => store.execute({ kind: 'media-cache-limits', bytes: -1, age: day } as MediaCacheCommand))
    store.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('L-4 the wiring: every account\'s cache takes the setting as it starts and when it changes; two bars in Settings', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /cacheLimitsChanged\(\): void \{ this\.mediaFiles\.limits\(events\.notifications\.preferences\(\)\.cacheLimits\) \}|cacheLimitsChanged\(\): void \{ this\.mediaFiles\.limits\(this\.events\.notifications\.preferences\(\)\.cacheLimits\) \}/)
  assert.match(session, /this\.mediaFiles\.limits\(events\.notifications\.preferences\(\)\.cacheLimits\)/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /if \('cacheLimits' in update\) for \(const session of accounts\.all\) session\.cacheLimitsChanged\(\)/)
  assert.match(readFileSync('src/main/storage/delivery-worker.ts', 'utf8'), /case 'media-cache-limits':/)
  assert.match(readFileSync('src/shared/validation.ts', 'utf8'), /result\.cacheLimits = cacheLimits\(record\.cacheLimits\)/)
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /aria-label=\{tr\('최대 캐시 크기'\)\}/)
  assert.match(settings, /aria-label=\{tr\('보관 기간'\)\}/)
  for (const lang of ['en', 'ru']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>
    for (const key of ['최대 캐시 크기', '보관 기간', '계속 보관', '{0}주', '{0}개월']) assert.ok(words[key], `${lang}: ${key}`)
  }
})
