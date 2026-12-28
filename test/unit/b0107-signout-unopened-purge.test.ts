import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as registryModule from '../../src/main/accounts/registry'

// Release security pass 12-01 (review 20:3x C ⓒ, 1-07): signing out (or forgetting a deleted) saved account that was not
// opened this run left its folder — drafts, the send queue, caches — because only an open session purged on close
// (controller.ts performSignOut: detach() is null, so accounts.closed was never called), though the box promised «로컬 초안과
// 미완료 전송 기록을 지웁니다». tdesktop's logOut resets the account's local storage whatever was loaded
// (main/main_account.cpp:530-558 → local().reset(), storage/storage_account.cpp:819). Now the account's folder goes after any
// close of it, and a sign-in again waits for that.
type Registry = { purgeStored?(uid: string, directory: string): void; flush(): Promise<void> }
const make = () => new registryModule.AccountRegistry(() => ({}) as never) as unknown as Registry

test('S-1 a saved account signed out without a session loses its folder on this device', async () => {
  const root = mkdtempSync(join(tmpdir(), 'morse-s1-')), folder = join(root, 'uidA1')
  mkdirSync(join(folder, 'opened-files'), { recursive: true }); writeFileSync(join(folder, 'delivery.db'), 'x')
  try {
    const registry = make()
    assert.equal(typeof registry.purgeStored, 'function', 'purgeStored')
    registry.purgeStored!('uidA1', root)
    await registry.flush()
    assert.equal(existsSync(folder), false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('S-2 a name that is not an account id removes nothing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'morse-s2-')), outside = join(root, 'keep')
  mkdirSync(join(root, 'accounts'), { recursive: true }); mkdirSync(outside)
  try {
    const registry = make()
    for (const uid of ['../keep', '', '.', 'a/b']) registry.purgeStored?.(uid, join(root, 'accounts'))
    await registry.flush()
    assert.equal(existsSync(outside), true)
    assert.equal(existsSync(join(root, 'accounts')), true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('S-3 sign-out and forgetting a deleted account say «closed, purge» with no session; only those two and a sign-in the server ended purge the folder', () => {
  const controller = readFileSync('src/main/auth/controller.ts', 'utf8')
  assert.equal(controller.match(/if \(!owner && this\.boundUid\) \{ this\.accounts\.closed\(this\.boundUid, true\); this\.accounts\.forgetStored\?\.\(this\.boundUid\) \}/g)?.length, 2)
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /forgetStored: uid => (?:\{ savedAccountPhotos\.drop\(uid\); )?accounts\.purgeStored\(uid, join\(app\.getPath\('userData'\), 'accounts'\)\)(?: \})?,/)
  // A restore that failed or was cancelled before the account opened closes without purge (controller.ts operationScope, the
  // hunt of 12-27); the folder is not touched there — the two sign-out paths ask for it, and (#842) a sign-in the server said is
  // gone, once its credential is off this device: the next one would only clear what is in it (store-owner.ts keepsStore).
  assert.match(index, /closed: \(uid, purge\) => \{ accounts\.close\(uid, purge\); if \(purge\) forgetAccountWindowValues\(uid\); updatePresence\(\) \},/)
  assert.equal(controller.match(/forgetStored\?\.\(/g)?.length, 3)
  assert.match(controller, /catch \{ this\.set\('error', new AuthenticationFailure\('sign-out-left'\)\.message\); return \}\n[^\n]*\n\s*if \(gone && this\.boundUid\) this\.accounts\.forgetStored\?\.\(this\.boundUid\)/)
})
