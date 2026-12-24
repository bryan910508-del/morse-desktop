import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { CredentialVault } from '../../src/main/auth/credential-vault'
import { BackupCodeRotations } from '../../src/main/auth/backup-code-rotation'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'

// Contract 697 §3 · §7 (review 12-24), in place of the review of 11-22 16:0x: a kept code the server refused used to leave the vault. It
// may be the only copy, and a server that reads its own codes wrongly refuses the right one too: it stays, with a mark beside it.
const vault = (): { vault: CredentialVault; directory: string } => {
  const directory = mkdtempSync(join(tmpdir(), 'morse-refused-'))
  return { vault: new CredentialVault(directory), directory }
}
const codes = (directory: string): string => join(directory, 'backup-codes'), keptFile = (directory: string, uid: string): string => join(codes(directory), `${uid}.bin`)
const day = 24 * 60 * 60000, wrong = { answer: 'wrong-code' as const, at: 1_000_000 }

test('a refused code stays as it was written, marked beside it; another code, or another account, is not marked', async () => {
  const { vault: v, directory } = vault()
  await v.saveBackupCode('u-one', 'KEPT-ONE'); await v.saveBackupCode('u-two', 'KEPT-TWO')
  const written = readFileSync(keptFile(directory, 'u-one'))
  await v.refuseBackupCode('u-one', 'SOME-OTHER', wrong)
  assert.equal(await v.backupCodeRefused('u-one'), null, 'a code that is not the kept one marks nothing')
  await v.refuseBackupCode('u-one', 'KEPT-ONE', wrong)
  assert.equal(await v.backupCode('u-one'), 'KEPT-ONE'); assert.deepEqual(await v.backupCodeRefused('u-one'), wrong)
  assert.deepEqual(readFileSync(keptFile(directory, 'u-one')), written, 'the file 0.241.61 reads is not touched')
  assert.equal(readdirSync(codes(directory)).some(name => readFileSync(join(codes(directory), name), 'utf8').includes('KEPT-ONE') && name !== 'u-one.bin'), false, 'the mark does not carry the code')
  assert.equal(await v.backupCodeRefused('u-two'), null); assert.deepEqual(await new CredentialVault(directory).backupCodeRefused('u-one'), wrong, 'after a restart too')
})
test('another code kept ends the mark, one kept by an earlier version too; a sign-out takes both', async () => {
  const { vault: v, directory } = vault()
  await v.saveBackupCode('u-one', 'KEPT-ONE'); await v.saveBackupCode('u-two', 'KEPT-TWO'); await v.refuseBackupCode('u-one', 'KEPT-ONE', wrong)
  // 0.241.61 writes the code's file and knows of no mark.
  copyFileSync(keptFile(directory, 'u-two'), keptFile(directory, 'u-one'))
  assert.equal(await v.backupCode('u-one'), 'KEPT-TWO'); assert.equal(await v.backupCodeRefused('u-one'), null)
  await v.refuseBackupCode('u-one', 'KEPT-TWO', wrong); await v.saveBackupCode('u-one', 'KEPT-NEW')
  assert.equal(await v.backupCodeRefused('u-one'), null); assert.deepEqual(readdirSync(codes(directory)).sort(), ['u-one.bin', 'u-two.bin'])
  await v.refuseBackupCode('u-one', 'KEPT-NEW', wrong); await v.remove('u-one')
  assert.deepEqual(readdirSync(codes(directory)), ['u-two.bin'])
})

// The rotations wired to the vault as main wires them (index.ts).
const opened: BackupCodeRotations[] = []
after(() => { for (const rotations of opened) rotations.close() })
function wired(v: CredentialVault, answers: (() => void)[], clock = { now: 1_000_000 }) {
  let counter = 0
  const sent: string[] = []
  const rotations = new BackupCodeRotations({
    read: uid => v.pendingRotation(uid), save: (uid, rotation) => v.savePendingRotation(uid, rotation), clear: uid => v.clearPendingRotation(uid),
    kept: uid => v.backupCode(uid), keep: (uid, code) => v.saveBackupCode(uid, code), refuse: (uid, code, mark) => v.refuseBackupCode(uid, code, mark), refused: uid => v.backupCodeRefused(uid)
  }, () => async request => { sent.push('old' in request ? request.old : 'proof'); (answers.shift() ?? (() => {}))() }, () => `NEW-${++counter}`, () => clock.now)
  opened.push(rotations)
  return { rotations, sent, clock }
}
for (const [name, status, answer] of [['Invalid backup code.', 'PERMISSION_DENIED', 'wrong-code'], ['Backup code not configured.', 'FAILED_PRECONDITION', 'not-configured']] as const) {
  const refuse = (): never => { throw new MorseCallableFailure('answered', status) }
  test(`refused as «${name}»: the kept code stays, is not sent again, and the right one typed takes its place`, async () => {
    const { vault: v, directory } = vault()
    await v.saveBackupCode('u-one', 'KEPT-ONE')
    const { rotations, sent } = wired(v, [refuse])
    assert.equal(await rotations.stored('u-one'), 'ready'); await assert.rejects(rotations.change('u-one', null))
    assert.equal(existsSync(keptFile(directory, 'u-one')), true); assert.equal(await v.backupCode('u-one'), 'KEPT-ONE')
    assert.deepEqual(await v.backupCodeRefused('u-one'), { answer, at: 1_000_000 }); assert.equal(await v.pendingRotation('u-one'), null, 'nothing waits to go again')
    assert.equal(await rotations.stored('u-one'), 'refused'); await assert.rejects(rotations.change('u-one', null), /현재 복구 코드를 입력해 주세요/)
    assert.deepEqual(sent, ['KEPT-ONE'], 'the server counts no second failure')
    assert.deepEqual(await rotations.change('u-one', 'TYPED-RIGHT'), { backupCode: 'NEW-2', confirmed: true })
    assert.equal(await v.backupCode('u-one'), 'NEW-2'); assert.equal(await rotations.stored('u-one'), 'ready')
  })
  test(`refused as «${name}»: after a day it may be tried once more, and once only`, async () => {
    const { vault: v } = vault()
    await v.saveBackupCode('u-one', 'KEPT-ONE')
    const { rotations, sent, clock } = wired(v, [refuse, refuse])
    await assert.rejects(rotations.change('u-one', null)); clock.now += day - 1; assert.equal(await rotations.stored('u-one'), 'refused')
    clock.now += 1; assert.equal(await rotations.stored('u-one'), 'ready'); await assert.rejects(rotations.change('u-one', null))
    assert.equal(await rotations.stored('u-one'), 'refused'); assert.equal(sent.length, 2)
    // The server is mended meanwhile: the same code is right.
    clock.now += day; assert.deepEqual(await rotations.change('u-one', null), { backupCode: 'NEW-3', confirmed: true }); assert.equal(await v.backupCode('u-one'), 'NEW-3')
  })
}
test('the settings ask for the code while the kept one is marked, and say why', () => {
  const main = readFileSync('src/main/index.ts', 'utf8'), box = readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8')
  assert.match(main, /handle\('has-stored-backup-code', async uid => await backupRotations\?\.stored\(identifier\(uid\)\)\.catch\(\(\) => null\) === 'ready'\)/)
  assert.match(main, /if \(code === null \? stored !== 'ready' :/); assert.match(main, /refused: await backupRotations\?\.stored\(account\)\.catch\(\(\) => null\) === 'refused' \}/)
  assert.match(box, /refused \|\| identities\?\.refused \? refusedIdentityNote\(\)/)
})
