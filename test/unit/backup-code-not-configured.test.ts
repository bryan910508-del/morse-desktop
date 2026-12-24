import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { BackupCodeRotations, rotationAnswer, type Rotation, type RotationStore } from '../../src/main/auth/backup-code-rotation'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { noBackupCodeText } from '../../src/shared/backup-code-text'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// Review 11-21 22:3x: an account with no recovery code at all. The server's old-code path answers «Backup code not
// configured.» — failed-precondition with no reason (talky-security.js:438-442 @8dffa83c, via updateBackupCode
// talky-auth-callables.js:300-375) — and only its Apple or Google identity shown again makes one (A3 §6 3-1d). The code
// this device kept is not the account's: it is marked (as a refused one is), and the person is told to make one that way.
function store(kept: string | null) {
  const state = { pending: null as Rotation | null, kept, refused: [] as [string, string][] }
  const value: RotationStore = {
    read: async () => state.pending, save: async (_uid, rotation) => { state.pending = rotation }, clear: async () => { state.pending = null },
    kept: async () => state.kept, keep: async (_uid, code) => { state.kept = code },
    refuse: async (_uid, code, mark) => { state.refused.push([code, mark.answer]) }, refused: async () => null
  }
  return { state, value }
}
const notConfigured = (): never => { throw new MorseCallableFailure('answered', 'FAILED_PRECONDITION') }
const opened: BackupCodeRotations[] = []
after(() => { for (const rotations of opened) rotations.close() })
function rotations(s: ReturnType<typeof store>, answers: (() => void)[]) {
  let counter = 0
  const value = new BackupCodeRotations(s.value, () => async () => { (answers.shift() ?? (() => {}))() }, () => `NEW-${++counter}`, () => 1_000_000)
  opened.push(value)
  return value
}

test('«not configured» is its own answer, not a refusal to try again', () => {
  assert.equal(rotationAnswer(new MorseCallableFailure('answered', 'FAILED_PRECONDITION')), 'not-configured')
  assert.equal(rotationAnswer(new MorseCallableFailure('answered', 'FAILED_PRECONDITION', 'something-else')), 'refused', 'another precondition stays a refusal')
})

// Review 11-22 23:0x (server MorseIOS claude/server-backup-not-configured-reason 44a6eeec, reports/server/2026-11-22-night-queue.md
// ②): the server will name it — failed-precondition with details.reason 'backup-not-configured' (talky-security.js:440).
// Read both ways, the old server's (no reason) and the new one's, so the server can name it once this app is out; any
// other reason stays a refusal.
test('«not configured» named by the server (reason backup-not-configured) is the same answer, and does the same', async () => {
  assert.equal(rotationAnswer(new MorseCallableFailure('answered', 'FAILED_PRECONDITION', 'backup-not-configured')), 'not-configured')
  assert.equal(rotationAnswer(new MorseCallableFailure('answered', 'FAILED_PRECONDITION')), 'not-configured', 'the old server, no reason')
  for (const other of ['something-else', 'backup-not-configured ', 'BACKUP-NOT-CONFIGURED', 'provider-proof-stale']) {
    assert.equal(rotationAnswer(new MorseCallableFailure('answered', 'FAILED_PRECONDITION', other)), 'refused', `${other}: a refusal`)
  }
  assert.equal(rotationAnswer(new MorseCallableFailure('unknown', 'FAILED_PRECONDITION', 'backup-not-configured')), 'waiting', 'no answer known: waits as a lost one')
  const s = store('KEPT-CODE'), r = rotations(s, [() => { throw new MorseCallableFailure('answered', 'FAILED_PRECONDITION', 'backup-not-configured') }])
  await assert.rejects(r.change('u1', null), (error: Error) => error.message === noBackupCodeText())
  assert.deepEqual(s.state.refused, [['KEPT-CODE', 'not-configured']])
  assert.equal(s.state.pending, null, 'nothing goes again by itself')
})

test('the kept code is marked, nothing waits, and the words say to make one with Apple or Google', async () => {
  const s = store('KEPT-CODE'), r = rotations(s, [notConfigured])
  await assert.rejects(r.change('u1', null), (error: Error) => error.message === noBackupCodeText())
  assert.deepEqual(s.state.refused, [['KEPT-CODE', 'not-configured']])
  assert.equal(s.state.kept, 'KEPT-CODE', 'contract 697 §7: it stays')
  assert.equal(s.state.pending, null, 'nothing goes again by itself')
})

test('a code typed in gets the same words (it is not the account\'s either)', async () => {
  const s = store(null), r = rotations(s, [notConfigured])
  await assert.rejects(r.change('u1', 'TYPED-CODE'), (error: Error) => error.message === noBackupCodeText())
})

test('the box turns to its Apple / Google way with the reason, without the code field', () => {
  const box = readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8')
  assert.match(box, /const noCode = mode === 'no-code'/)
  assert.match(box, /errorText\(reason, ''\) === noBackupCodeText\(\)/)
  assert.match(box, /\{!noCode && <TextField label=\{tr\('현재 복구 코드'\)\}/)
  assert.match(box, /const note = noCode \? noBackupCodeText\(\) :/)
  // From the field's «새 코드 만들기» with the kept code: the box opens in that way at once.
  assert.match(box, /<BackupCodeChangeBox accountUid=\{accountUid\} refused mode=\{noCodeAnswer \? 'no-code' : 'code'\} close=\{close\} \/>/)
})

test('the words in ko · en · ru', () => {
  const key = '이 계정에는 복구 코드가 없어요. Apple 또는 Google로 확인하고 새로 만들어 주세요.'
  assert.ok((en as Record<string, string>)[key] && (ru as Record<string, string>)[key])
})
