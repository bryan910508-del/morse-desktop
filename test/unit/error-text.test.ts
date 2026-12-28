import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { errorText } from '../../src/renderer/src/app/format'
import { foreignError } from '../../src/main/platform/foreign-error'
import { AuthenticationFailure } from '../../src/main/auth/contracts'
import { GrantedReadFailure, MediaGone } from '../../src/main/network/granted-storage-read'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// Review 11-21 21:4x (A) + (B) — reports/desktop/2026-11-21-server-english-sweep.md: English made outside this app's own
// words (fetch, an abort, a parse, Node, our own internal checks) does not reach the screen.
const invoke = (rest: string) => new Error(`Error invoking remote method 'morse:x': ${rest}`)

// #476 (12-21): and what is not this app's own words is the caller's words — main marks its own (window-errors.ts).
test('(A) the window drops what an invoke puts before the words, and shows only words main marked as the app\'s own', () => {
  for (const foreign of ['TypeError: fetch failed', 'AbortError: This operation was aborted', 'TimeoutError: The operation was aborted due to timeout', 'Error: Note: kept'])
    assert.equal(errorText(invoke(foreign), 'x'), 'x', foreign)
  assert.equal(errorText(invoke('MorseWords: 계정 연결을 확인하지 못했습니다. 네트워크 연결을 확인해 주세요.'), 'x'), '계정 연결을 확인하지 못했습니다. 네트워크 연결을 확인해 주세요.')
  assert.equal(errorText(invoke('MorseWords: 대화: 다시 선택해 주세요.'), 'x'), '대화: 다시 선택해 주세요.', 'words of our own with a colon stay')
  assert.equal(errorText(new Error('대화를 다시 선택해 주세요.'), 'x'), '대화를 다시 선택해 주세요.', 'no invoke, as it is')
  assert.equal(errorText(new Error('Note: kept'), 'x'), 'x', 'nor the window\'s own foreign words')
})

test('(B) what is foreign: fetch, an abort or a timeout, a parse, a Node system error — not our own words', () => {
  assert.equal(foreignError(new TypeError('fetch failed')), true)
  assert.equal(foreignError(new DOMException('This operation was aborted', 'AbortError')), true)
  assert.equal(foreignError(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), true)
  assert.equal(foreignError(new SyntaxError('Unexpected token')), true)
  assert.equal(foreignError(new RangeError('bad B')), true)
  assert.equal(foreignError(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })), true)
  assert.equal(foreignError(new Error('사진 업로드 권한을 확인하지 못했습니다.')), false)
  assert.equal(foreignError(new AuthenticationFailure('network')), false)
  assert.equal(foreignError('text'), false)
})

test('#1 the three photo uploads say the upload stopped, not fetch\'s words', () => {
  for (const file of ['channel-photo-upload', 'group-photo-upload', 'profile-photo-upload']) {
    const source = readFileSync(`src/main/accounts/${file}.ts`, 'utf8')
    // Review 11-21 23:0x #3: «사진 업로드가 중단» only where the work was the upload (error-text-2.test.ts).
    assert.match(source, /const failure = foreignError\(error\) \|\| lineCut\(error\) \? new Error\(uploading \? tr\('사진 업로드가 중단되었습니다\. 연결을 확인한 뒤 다시 시도해 주세요\.'\)/, file)
    assert.match(source, /this\.message = failure\.message; throw failure/, file)
  }
})

test('#2 a forward\'s download: gone or refused is «no longer viewable», a dropped line or a bad answer is «could not load»', () => {
  assert.equal(new GrantedReadFailure('denied', 'Channel media authorization denied').kind, 'denied')
  assert.ok(new GrantedReadFailure('response', 'Invalid Channel media response') instanceof Error)
  const storage = readFileSync('src/main/network/granted-storage-read.ts', 'utf8')
  assert.doesNotMatch(storage, /throw new Error\(`\$\{(check\.)?label\}/, 'every English check is a GrantedReadFailure')
  const range = readFileSync('src/main/network/granted-range.ts', 'utf8')
  assert.doesNotMatch(range, /throw new Error\(`\$\{check\.label\}/)
  const forward = readFileSync('src/main/media/forward-media.ts', 'utf8')
  assert.match(forward, /error instanceof MediaGone \|\| \(error instanceof GrantedReadFailure && error\.kind === 'denied'\) \? tr\('이 첨부는 더 이상 볼 수 없습니다\.'\)/)
  assert.match(forward, /foreignError\(error\) \|\| error instanceof GrantedReadFailure \? tr\('첨부를 불러오지 못했습니다\. 다시 시도해 주세요\.'\)/)
  assert.ok(new MediaGone('x') instanceof Error)
})

test('#4 a channel post\'s media: a post that changed under the viewer says so in words', async () => {
  const { ChannelPostMediaSession } = await import('../../src/main/accounts/channel-post-media')
  const media = new ChannelPostMediaSession({} as never, () => { throw new Error('Post changed') }, () => {})
  await assert.rejects(media.load({ requestId: 'r', channelId: 'c', postId: 'p', revision: '1', index: 0, presentation: 'image' } as never), (error: Error) => error.message === '게시물이 바뀌었어요. 다시 열어 주세요.')
})

test('#3 the same account pressed again while it connects is the same connect; other work says what it is', () => {
  const controller = readFileSync('src/main/auth/controller.ts', 'utf8')
  assert.match(controller, /if \(this\.restoreTask\) return this\.restoreTask/)
  const scope = controller.slice(controller.indexOf('  private async operationScope('), controller.indexOf('    const controller = new AbortController()\n    this.operation = controller'))
  assert.match(scope, /if \(this\.loggingOut\) throw new AuthenticationFailure\('signing-out'\)/)
  assert.match(scope, /if \(this\.operation \|\| this\.owner\) throw new AuthenticationFailure\('busy'\)/)
  assert.doesNotMatch(scope, /AuthenticationFailure\('unavailable'\)/, '«이 버전에서는 …» is not what happened')
  assert.equal(new AuthenticationFailure('busy').message, '계정 작업이 진행 중이에요. 끝난 뒤 다시 시도해 주세요.')
  assert.equal(new AuthenticationFailure('signing-out').message, '로그아웃하는 중이에요. 끝난 뒤 다시 시도해 주세요.')
})

test('the new words in ko · en · ru', () => {
  const table = en as Record<string, string>, rus = ru as Record<string, string>
  for (const key of ['이 첨부는 더 이상 볼 수 없습니다.', '게시물이 바뀌었습니다. 다시 열어 주세요.', '계정 작업이 진행 중이에요. 끝난 뒤 다시 시도해 주세요.', '로그아웃하는 중이에요. 끝난 뒤 다시 시도해 주세요.'])
    assert.ok(table[key] && rus[key], key)
})

// Review 21:4x: #5–#9 read again by their consumers — #6 · #7 · #8 · #9 CONFIRMED and small, fixed with words already there.
test('#6 #7 #8 #9 a stop, a bad answer, a startup or a file error say the work\'s own words', () => {
  const creation = readFileSync('src/main/accounts/channel-post-creation.ts', 'utf8')
  assert.match(creation, /throw foreignError\(error\) \? new Error\(this\.value\.message\) : error/, '#6 a post\'s save stopped by a pause')
  const twoStep = readFileSync('src/main/api/two-step-settings.ts', 'utf8')
  assert.match(twoStep, /if \(foreignError\(error\)\) return \{ ok: false, reason: 'malformed', message: twoStepReasonText\('malformed'\) \}/, '#7')
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /dialog\.showErrorBox\(tr\('Morse를 열 수 없습니다'\), ownText\(error\) \?\? tr\('앱을 열지 못했어요\. 다시 열어 주세요\.'\)\)/, '#8')
  const pick = index.slice(index.indexOf("handle('pick-inquiry-photo'"), index.indexOf("handle('pick-inquiry-attachment'"))
  assert.match(pick, /catch \(error\) \{ if \(foreignError\(error\)\) throw new Error\(fileWords\(error\) \?\? tr\('사진을 보내지 못했습니다\.'\)\); throw error \}/, '#9')
})
