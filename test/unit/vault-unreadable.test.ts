import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AuthenticationFailure } from '../../src/main/auth/contracts'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// Review 11-21 23:1x (reports/desktop/2026-11-21-reinstall-recovery-check.md observation 1): a saved sign-in this device
// cannot open (the Keychain item gone after a reinstall, another signer) is not «could not save» ('storage'): it is
// «cannot open — remove it and sign in again», and its row's first action is that, so «다시 연결» does not meet the same
// failure again and again. Removing it touches this device only: an unreadable credential cannot end the server session.
const read = (path: string) => readFileSync(path, 'utf8')

test('the words', () => {
  assert.equal(new AuthenticationFailure('vault-unreadable').message, '이 기기에 저장된 로그인을 열 수 없어요. 지우고 다시 로그인해 주세요.')
  const key = '이 기기에 저장된 로그인을 열 수 없어요. 지우고 다시 로그인해 주세요.'
  assert.ok((en as Record<string, string>)[key] && (ru as Record<string, string>)[key])
  assert.ok((en as Record<string, string>)['지우고 다시 로그인'] && (ru as Record<string, string>)['지우고 다시 로그인'])
})

test('the vault: a record that does not open is vault-unreadable; no encryption at all, or a failed write, stays storage', () => {
  const vault = read('src/main/auth/credential-vault.ts')
  const decrypt = vault.slice(vault.indexOf('  private async decrypt(path: string)'), vault.indexOf('  private async migrate()'))
  assert.match(decrypt, /try \{ await this\.requireEncryption\(\) \} catch \{ throw new AuthenticationFailure\('storage'\) \}/, 'checked before, outside the unreadable catch')
  // The hunt of 12-27: a keychain that does not answer for a moment is not a record that does not open (b0128-unread-is-not-absent).
  assert.match(decrypt, /\} catch \(error\) \{ throw new AuthenticationFailure\(notNow\(error\) \? 'storage' : 'vault-unreadable'\) \}/)
  assert.match(decrypt, /if \(reencrypt\) await this\.writeNow\(credential\)/)
})

test('the account state says it, and the row offers «지우고 다시 로그인» instead of «다시 연결»', () => {
  const controller = read('src/main/auth/controller.ts')
  assert.match(controller, /vaultUnreadable = phase === 'error' && this\.failure === 'vault-unreadable'/)
  assert.match(read('src/main/auth/domain.ts'), /\.\.\.\(snapshot\.vaultUnreadable \? \{ vaultUnreadable: true \} : \{\}\)/)
  const intro = read('src/renderer/src/auth/intro.tsx')
  assert.match(intro, /const unreadable = state\.vaultUnreadable === true && !working/)
  assert.match(intro, /\{unreadable \? <button className="button secondary" type="button" onClick=\{\(\) => \{ void forget\(\) \}\}>\{tr\('지우고 다시 로그인'\)\}<\/button>/)
})

test('removing it is this device only: an unreadable credential cannot reach the server', () => {
  const controller = read('src/main/auth/controller.ts')
  const signOut = controller.slice(controller.indexOf('  private async performSignOut()'), controller.indexOf('  async forgetDeletedAccount()'))
  // The saved record is read for the server's end; one that cannot be read is null, so nothing is sent.
  assert.match(signOut, /const saved = owner\?\.record \?\? \(this\.boundUid \? await this\.vault\.read\(this\.boundUid\)\.catch\(\(\) => null\) : null\)/)
  assert.match(signOut, /if \(saved && endLater && this\.accounts\.endSession\)/)
})
