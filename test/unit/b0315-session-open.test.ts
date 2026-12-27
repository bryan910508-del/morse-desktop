import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AccountSession } from '../../src/main/accounts/session'
import { defaultPreferences } from '../../src/shared/model'
import { test } from 'node:test'
import { MediaCache } from '../../src/main/accounts/media-cache'

// P1, found by Phase1 12-05 01:07 (main inspector on 1abf2b6d, after «restore save unknown TypeError» ×2 in connection-check.log):
// AccountSession's constructor sets the person's cache limits (#161, af0192ef 12-02) before its OutboxPump exists, and the cache's
// store reads this.delivery.mediaCacheState at once — a TypeError no .catch() sees, so no account opened on a 3월 build («アカウント
// 情報を確認できません» / «계정 정보를 확인할 수 없습니다»). The unit suite never builds a session; this pins the two halves.
test('SO-1 the media cache never throws where it is called: a store that is not there yet is a refused promise', async () => {
  const cache = new MediaCache(() => { throw new TypeError("Cannot read properties of undefined (reading 'mediaCacheState')") })
  assert.doesNotThrow(() => cache.limits({ bytes: 1024 * 1024 * 1024, days: 7 }))
  assert.equal(await cache.usage(), 0)
  await new Promise(resolve => setImmediate(resolve))
})

test('SO-2 the session sets the cache limits only after its delivery pump exists', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const pump = session.indexOf('this.delivery = new OutboxPump('), limits = session.indexOf('this.mediaFiles.limits(events.notifications.preferences().cacheLimits)')
  assert.ok(pump > 0 && limits > 0, 'both present')
  assert.ok(limits > pump, 'limits after the pump')
})

// Fakes that answer anything: a function returning a never-resolving-safe value, objects nested.
function fake(name: string, overrides: Record<string, unknown> = {}): any {
  return new Proxy(function () {}, {
    get: (_t, key) => key in overrides ? overrides[key as string] : key === 'then' ? undefined : typeof key === 'symbol' ? undefined : fake(`${name}.${String(key)}`),
    apply: () => undefined
  })
}
// Review 12-05 01:1x ①: every full run builds a real AccountSession with fake parts and closes it — the constructor-order
// class of bug (this P1) fails here first.
test('SO-3 a session is built with fake parts and closes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'morse-so3-'))
  try {
    const credentials = fake('credentials', { uid: 'so3-user', storageScope: 'so3', signal: new AbortController().signal,
      authorize: () => new Promise(() => {}), sender: { ready: false, send: () => new Promise(() => {}), markRead: () => new Promise(() => {}) } })
    const events = fake('events', { notifications: fake('notifications', { preferences: () => ({ ...defaultPreferences }) }),
      storyStealth: () => false, canRead: () => false, changed: () => {} })
    const session = new AccountSession({ uid: 'so3-user', userId: 'so3', displayName: 'so3' }, credentials, events, dir, Promise.resolve())
    assert.ok(session)
    await Promise.race([session.close(), new Promise(r => setTimeout(r, 5000))])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
