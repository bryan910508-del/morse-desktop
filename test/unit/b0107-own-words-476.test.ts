import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { errorText } from '../../src/renderer/src/app/format'
import { setLanguage, tr, type Language } from '../../src/shared/i18n'
import { forWindow, maskedReason } from '../../src/main/platform/window-errors'
import { OwnWords } from '../../src/shared/own-words'
import { AuthenticationFailure } from '../../src/main/auth/contracts'
import { ServerRejection } from '../../src/main/network/contracts'
import { groupFullText } from '../../src/main/api/groups'
import { rateLimitedText } from '../../src/main/auth/backup-code-rotation'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'
import ja from '../../src/shared/i18n/ja.json'
import { waitingWords } from './i18n-waiting'

// Review 12-21 04:0x (#476): the window says an error's own words only when they are this app's words — told by where they
// were made (tr, or an OwnWords), never by how they look. Anything else is the caller's words, and the English stays in the log.
const languages: Language[] = ['ko', 'en', 'ru', 'ja'], fallback = 'the caller\'s words', log: string[] = []
// What Electron does to an error that leaves a handler: only its String() crosses, behind the channel's name.
const crossed = (error: unknown): Error => new Error(`Error invoking remote method 'morse:x': ${String(forWindow('x', error, line => log.push(line)))}`)
afterEach(() => { setLanguage('ko'); log.length = 0 })

const foreign: [string, unknown][] = [
  ['fetch', new TypeError('fetch failed')],
  ['a time limit', new DOMException('The operation was aborted due to timeout', 'TimeoutError')],
  ['a stop', new DOMException('This operation was aborted', 'AbortError')],
  ['a picture', new DOMException('The source image could not be decoded.', 'InvalidStateError')],
  ['a path', Object.assign(new Error('EACCES: permission denied, open \'/Users/someone/Pictures/my trip.jpg\''), { code: 'EACCES' })],
  ['a full disk', Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })],
  ['our own English for the log', new Error('Channel not in current list')],
  ['not an error', 'words']
]
test('foreign words do not reach the screen, from main or from the window itself, in any language', () => {
  for (const lang of languages) {
    setLanguage(lang)
    for (const [name, error] of foreign) {
      assert.equal(errorText(crossed(error), fallback), fallback, `${lang}: ${name}, from main`)
      assert.equal(errorText(error, fallback), fallback, `${lang}: ${name}, in the window`)
    }
    assert.equal(errorText(new Error('Error invoking remote method \'morse:x\': Error: No handler registered for \'morse:x\''), fallback), fallback, 'Electron\'s own')
    assert.equal(errorText(new Error('Error invoking remote method \'morse:x\': TypeError: fetch failed'), fallback), fallback)
  }
})

test('the foreign words do not even cross; the log has them, without a path', () => {
  for (const [, error] of foreign) assert.doesNotMatch(crossed(error).message, /fetch|abort|decoded|EACCES|ENOSPC|Channel not/)
  assert.ok(log.some(line => line.includes('fetch failed')) && log.some(line => line.includes('EACCES')))
  assert.ok(log.every(line => !/someone|my trip|Pictures/.test(line)), log.join('\n'))
  for (const path of ['/Users/a b/c d.jpg', '/private/var/x.bin', 'C:\\Users\\kim\\사진 1.png', '\\\\server\\share\\x', 'file:///Users/x/y.png'])
    assert.doesNotMatch(maskedReason(new Error(`ENOENT: no such file or directory, open '${path}'`)), /a b|c d|var|x\.bin|kim|사진 1|server|y\.png/, path)
  assert.equal(maskedReason(new SyntaxError('Unexpected token h in JSON "hello there"')), 'SyntaxError', 'a parse quotes what it read')
  assert.doesNotMatch(maskedReason(new Error('5 NOT_FOUND: projects/p/databases/(default)/documents/chats/AbCdEfGhIjKlMnOpQrSt')), /AbCdEf/)
})

test('every reason this app words stays as it is, in each language: all of the tables, with and without values', () => {
  const tables = { en, ru, ja } as unknown as Record<string, Record<string, unknown>>, keys = Object.keys(en).map(key => key.split('\u0004'))
  assert.ok(keys.length > 3000)
  for (const lang of languages) {
    setLanguage(lang); if (lang !== 'ko') assert.ok(tables[lang])
    for (const [key, context] of keys) {
      // A word whose Russian or Japanese is still to come is shown in Korean there, and is no entry of that table yet.
      if ((lang === 'ru' || lang === 'ja') && waitingWords[lang].includes([key, context].filter(Boolean).join('\u0004'))) continue
      const text = tr(key!, /\{\d+\}/.test(key!) ? [3, 'x', 5, 'y', 7] : [], context); if (!text) continue
      assert.equal(errorText(crossed(new Error(text)), fallback), text, `${lang}: ${key}`)
      assert.equal(errorText(new Error(text), fallback), text, `${lang}, in the window: ${key}`)
    }
  }
})

test('reasons worth keeping: how many may join, how long to wait, an account\'s failure, a server\'s refusal', () => {
  for (const lang of languages) {
    setLanguage(lang)
    for (const error of [new Error(groupFullText(1000)), new Error(rateLimitedText(180000)), new ServerRejection('X'),
      ...(lang === 'ko' ? [new AuthenticationFailure('network')] : [])]) // its words are read once, in the language the app started in
      assert.equal(errorText(crossed(error), fallback), error.message, `${lang}: ${error.message}`)
  }
})

test('words in Korean from a worker or the preload are shown in the window\'s language', () => {
  const key = '첨부 목록을 확인해 주세요.'
  for (const lang of languages) { setLanguage(lang); for (const message of [key, `Uncaught Error: ${key}`]) assert.equal(errorText(new Error(message), fallback), tr(key)) }
  const literals = [...readFileSync('src/preload/index.ts', 'utf8').matchAll(/new Error\('([^']*[가-힣][^']*)'\)/g)].map(match => match[1]!)
  for (const name of readdirSync('src/renderer/src/photos')) if (/worker/.test(name))
    literals.push(...[...readFileSync(join('src/renderer/src/photos', name), 'utf8').matchAll(/'([^']*[가-힣][^']*)'/g)].map(match => match[1]!))
  assert.ok(literals.length > 15)
  for (const literal of literals) for (const table of [en, ru, ja]) assert.ok((table as Record<string, unknown>)[literal], literal)
})

test('a state\'s words put into an error in the window are vouched for; a refusal\'s code for a device still crosses', () => {
  assert.equal(errorText(new OwnWords('약 7분 뒤에 다시 해 주세요 (상태의 글)'), fallback), '약 7분 뒤에 다시 해 주세요 (상태의 글)')
  assert.equal(errorText(new OwnWords(''), fallback), fallback)
  assert.match(crossed(new Error('device-denied:microphone,camera')).message, /device-denied:microphone,camera$/)
  const walk = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap(item => item.isDirectory() ? walk(join(folder, item.name)) : /\.tsx?$/.test(item.name) ? [join(folder, item.name)] : [])
  for (const file of walk('src/renderer/src')) assert.doesNotMatch(readFileSync(file, 'utf8'), /new Error\([a-z]+(?:\.current)?\??\.message/, `${file}: a state's words go in an OwnWords`)
  // Every handler goes through the one door.
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.equal(index.match(/ipcMain\.handle\(/g)?.length, 1); assert.match(index, /catch \(error\) \{ throw forWindow\(channel, error, recordRefusal\) \}/)
})

test('a state does not take an error\'s English either', () => {
  for (const file of ['accounts/channel-access-edit', 'accounts/channel-operations', 'accounts/session', 'media/forward-media', 'media/opened-files', 'media/media-session'])
    assert.doesNotMatch(readFileSync(`src/main/${file}.ts`, 'utf8'), /error instanceof Error (?:&& [\w. =]+ )?\? error\.message : tr\(/, file)
})

test('a report that has gone is sent, even when its time cannot be written down', () => {
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /problemPreviews\.delete\(token as string\)\n(?: {4}\/\/.*\n)* {4}await noteSent\(\)\.catch\(/)
})

// #1093: the third is not said any more — a failed upload says what to do next.
test('the joined words are written apart, and their old keys are gone from every table', () => {
  for (const [old, now] of [['계정이변경되었습니다.', '계정이 변경되었습니다.'], ['준비한 사진이2MB를 넘습니다. 다른 사진을 선택해 주세요.', '준비한 사진이 2MB를 넘습니다. 다른 사진을 선택해 주세요.'],
    ['서버 업로드 위치가 준비 미디어과 다릅니다.', '올리지 못했어요. 연결을 확인하고 다시 시도해 주세요.']])
    for (const table of [en, ru, ja] as unknown as Record<string, unknown>[]) { assert.equal(table[old!], undefined, old); assert.ok(table[now!], now) }
})

// Review 12-21 04:1x: the two a person can put right themselves keep their reason, told by the system's code alone.
test('a full disk and a refused file say so, in each language, by the code and never with a path; a refused line does not', () => {
  const told = { full: '컴퓨터 저장 공간이 부족합니다. 공간을 비운 뒤 다시 시도해 주세요.', refused: '이 파일을 열거나 저장할 권한이 없습니다.' }
  const failed = (code: string, syscall: string): Error => Object.assign(new Error(`${code}: words, ${syscall} '/Users/someone/a b.jpg'`), { code, syscall })
  for (const lang of languages) {
    setLanguage(lang)
    for (const [code, key] of [['ENOSPC', told.full], ['EDQUOT', told.full], ['EACCES', told.refused], ['EPERM', told.refused]] as const) {
      const shown = errorText(crossed(failed(code, 'open')), fallback)
      assert.equal(shown, tr(key), `${lang} ${code}`); if (lang !== 'ko') assert.notEqual(shown, key, `${lang}: translated`)
      assert.doesNotMatch(shown, /someone|a b/)
    }
    assert.equal(errorText(crossed(failed('EACCES', 'connect')), fallback), fallback, 'a firewall, not a file')
    assert.equal(errorText(crossed(failed('EPERM', 'spawn helper')), fallback), fallback, 'a program, not a file')
    assert.equal(errorText(crossed(new Error('ENOSPC: no space left on device')), fallback), fallback, 'its words alone prove nothing')
    assert.equal(errorText(crossed(failed('ENOENT', 'open')), fallback), fallback)
  }
  assert.ok(log.some(line => line.includes('ENOSPC')), 'the log still has it')
  // What reads a picked file under words of its own asks first.
  for (const [file, words] of [['index', '사진을 보내지 못했습니다\\.'], ['media/opened-files', '첨부를 불러오지 못했습니다\\.'], ['platform/story-video-inputs', '이 영상을 읽지 못했습니다'], ['platform/story-audio-inputs', '선택한 소리 파일을 읽지 못했습니다']] as const)
    assert.match(readFileSync(`src/main/${file}.ts`, 'utf8'), new RegExp(`fileWords\\(error\\) \\?\\? tr\\('${words}`), file)
})

test('a channel story takes no HEIC: not in the picker, and a picture that cannot be drawn says so as it is picked', () => {
  const source = readFileSync('src/renderer/src/channels/channel-stories.tsx', 'utf8')
  assert.doesNotMatch(source, /image\/hei[cf]/)
  const pick = source.slice(source.indexOf('async function pick('), source.indexOf('const preview: ReactNode'))
  assert.match(pick, /if \(kind === 'image' && !await drawable\(chosen\)\) \{ setError\(tr\('이 사진 파일을 열지 못했습니다\. 다른 JPEG 또는 PNG 사진을 선택해 주세요\.'\)\); return \}/)
  assert.match(source, /async function drawable\(file: Blob\): Promise<boolean> \{\n  try \{ \(await createImageBitmap\(file\)\)\.close\(\); return true \} catch \{ return false \}/)
})
