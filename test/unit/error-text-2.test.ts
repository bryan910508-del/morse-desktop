import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pause } from '../../src/main/network/morse-callable'
import { foreignError } from '../../src/main/platform/foreign-error'
import { StickerFileFailure, stickerWords } from '../../src/main/network/sticker-files'
import { GrantedReadFailure, MediaGone } from '../../src/main/network/granted-storage-read'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// Review 11-21 22:2x — sweep part 2 (reports/desktop/2026-11-21-server-english-sweep.md «덧 2»): stories and stickers say
// their own words, not fetch's, an abort's, Node's or our own English kept for the log.
const read = (path: string) => readFileSync(path, 'utf8')

test('«Resend cancelled» is an abort, so foreignError takes it', async () => {
  const stopped = new AbortController(); stopped.abort()
  await assert.rejects(pause(1000, stopped.signal), (error: Error) => error.name === 'AbortError' && foreignError(error))
  assert.match(read('src/main/network/resend.ts'), /fail\(Object\.assign\(new Error\('Resend cancelled'\), \{ name: 'AbortError' \}\)\)/)
})

test('S1 · S2 a story\'s upload stopped or offline says the upload\'s words', () => {
  assert.match(read('src/main/accounts/story-publication.ts'), /throw foreignError\(error\) \? new Error\(tr\('사진 업로드가 중단되었습니다\. 연결을 확인한 뒤 다시 게시해 주세요\.'\)\) : error/)
  const video = read('src/main/accounts/story-video-upload.ts')
  assert.match(video, /throw abort\.signal\.aborted \? new Error\(tr\('영상 업로드를 중단했습니다\.'\)\) : foreignError\(error\) \? new Error\(tr\('스토리를 올리지 못했습니다\. 연결을 확인해 주세요\.'\)\) : error/)
})

test('S3 a story video or sound that cannot be read: the pick\'s words, the file system\'s code only in the log (no path)', () => {
  for (const [file, words] of [['story-video-inputs', '이 영상을 읽지 못했습니다\\. 다른 MP4 영상을 선택해 주세요\\.'], ['story-audio-inputs', '선택한 소리 파일을 읽지 못했습니다\\.']] as const) {
    const source = read(`src/main/platform/${file}.ts`)
    assert.match(source, new RegExp(`if \\(foreignError\\(error\\)\\) \\{ recordStoryStep\\('input-read-failed', String\\(\\(error as \\{ code\\?: unknown \\}\\)\\.code \\?\\? \\(error as Error\\)\\.name\\)\\); throw new Error\\(fileWords\\(error\\) \\?\\? tr\\('${words}'\\)\\) \\}`), file)
  }
})

test('S4 · S5 a channel story: gone, refused or offline, and its upload', () => {
  const stories = read('src/main/accounts/channel-stories.ts')
  // The account still answers MediaGone (b423-deleted-story); the window's door says the words.
  assert.match(read('src/main/index.ts'), /throw error instanceof MediaGone \? new Error\(tr\('스토리가 만료되었거나 삭제되었습니다\.'\)\) : foreignError\(error\) \|\| error instanceof GrantedReadFailure \? new Error\(tr\('스토리를 불러오지 못했습니다\.'\)\) : error/)
  assert.match(stories, /throw foreignError\(error\) \? new Error\(tr\('채널 스토리를 올리지 못했습니다\. 연결을 확인해 주세요\.'\)\) : error/)
})

test('S6 the hidden audience read that times out is «could not check», not the timeout\'s words', () => {
  const hidden = read('src/main/accounts/story-hidden-audience.ts')
  assert.match(hidden, /const still = \(\): void => \{ try \{ validate\(\) \} catch \(error\) \{ if \(!foreignError\(error\)\) throw error \} \}/)
  assert.match(hidden, /\} catch \{ still\(\); result = \{ outcome: 'unavailable'/)
})

test('T1 · T2 · T3 a sticker\'s English (ours or fetch\'s) becomes the sticker\'s words', () => {
  assert.equal(stickerWords(new TypeError('fetch failed'), 'W') instanceof Error && (stickerWords(new TypeError('fetch failed'), 'W') as Error).message, 'W')
  assert.equal((stickerWords(new StickerFileFailure('Sticker file unavailable'), 'W') as Error).message, 'W')
  assert.equal((stickerWords(new GrantedReadFailure('response', 'x'), 'W') as Error).message, 'W')
  assert.equal((stickerWords(new MediaGone('x'), 'W') as Error).message, 'W')
  const ours = new Error('스티커팩을 다시 열어 주세요.')
  assert.equal(stickerWords(ours, 'W'), ours, 'our own words stay')
  for (const file of ['src/main/network/sticker-files.ts', 'src/main/network/sticker-pack-media.ts'])
    assert.doesNotMatch(read(file), /throw new Error\('/, `${file}: its English is a StickerFileFailure`)
  assert.match(read('src/main/accounts/sticker-packs.ts'), /throw new StickerFileFailure\('Sticker pack account changed'\)/)
  const library = read('src/main/accounts/sticker-library.ts')
  assert.match(library, /\.catch\(error => \{ throw stickerWords\(error, tr\('스티커를 불러오지 못했습니다\.'\)\) \}\)/, 'T3 the library\'s bytes')
  // Not a StickerRefused: the favourites' move gives a sticker up only when refused, and waits for the network otherwise
  // (b195-b210-stickers «moving the favourites waits for the network»).
  assert.match(library, /const words = stickerWords\(error, tr\('파일을 올리지 못했습니다\.'\)\)\n\s*if \(words !== error\) return words as Error/, 'T1 a registration')
  const packs = read('src/main/accounts/sticker-packs.ts')
  assert.equal(packs.split('\n').filter(line => line.includes('await downloadStickerPackItem(') && line.includes(".catch(error => { throw stickerWords(error, tr('스티커를 불러오지 못했습니다.')) })")).length, 2, 'T3 both pack downloads')
  const session = read('src/main/accounts/session.ts')
  assert.match(session, /throw new StickerFileFailure\('Account changed'\)/)
  assert.match(session, /catch \(error\) \{ throw stickerWords\(error, tr\('스티커를 불러오지 못했습니다\.'\)\) \}/, 'T2 a sticker message\'s bytes')
  assert.match(session, /this\.stickerPacks\.addToPack\(setId, stickerToSend\(bytes\), still\)\.catch\(error => \{ throw stickerWords\(error, tr\('파일을 올리지 못했습니다\.'\)\) \}\)/, 'T1 a pack\'s new sticker')
})

test('P1 a story photo worker passes only its own words; P2 every link the app opens fails in words', () => {
  const worker = read('src/renderer/src/photos/story-composer-photo-worker.ts')
  assert.match(worker, /worker\.postMessage\(\{ error: error instanceof Error && error\.constructor === Error \? error\.message : '스토리 사진을 준비하지 못했습니다\.' \}\)/)
  const index = read('src/main/index.ts')
  assert.equal((index.match(/shell\.openExternal\(/g) ?? []).length, 1, 'one place opens a link')
  assert.match(index, /const openLink = \(url: string\): Promise<void> => shell\.openExternal\(url\)\.catch\(\(\) => \{ throw new Error\(tr\('링크를 열지 못했습니다\.'\)\) \}\)/)
})

test('the two new words in ko · en · ru', () => {
  const table = en as Record<string, string>, rus = ru as Record<string, string>
  for (const key of ['영상 업로드를 중단했습니다.', '채널 스토리를 올리지 못했습니다. 연결을 확인해 주세요.']) assert.ok(table[key] && rus[key], key)
})

// Review 11-21 23:0x — release review delta #2 · #3 (reports/desktop/2026-11-21-release-review-0241-55-delta.md).
test('#2 an inquiry room\'s words to translate come from the one the window draws (inquiryChatMessage)', () => {
  const session = read('src/main/accounts/session.ts')
  const source = session.slice(session.indexOf('  translationSource(chatId: string, messageId: string): string {'), session.indexOf('  selectReply(chatId: string'))
  assert.match(source, /const shown = item \? inquiryChatMessage\(item, room\.roomId\) : null/)
  assert.match(source, /if \(!shown \|\| !menuTranslatable\(shown, 'inquiry'\)\) throw new Error\(tr\('번역할 수 있는 메시지가 아닙니다\.'\)\)\n\s*return translationText\(shown, 'inquiry'\)/)
})

test('#3 «사진 업로드가 중단» only where the work was the upload; elsewhere the work\'s own words', () => {
  for (const [file, fallback] of [['channel-photo-upload', '채널 사진 작업을 완료하지 못했습니다\\.'], ['group-photo-upload', '그룹 사진 작업을 완료하지 못했습니다\\.'], ['profile-photo-upload', '사진 작업을 완료하지 못했습니다\\.']] as const) {
    const source = read(`src/main/accounts/${file}.ts`)
    assert.match(source, /private async run\(work: [^)]*\) => Promise<void>, uploading = false\): Promise<void> \{/, file)
    assert.match(source, new RegExp(`const failure = foreignError\\(error\\) \\|\\| lineCut\\(error\\) \\? new Error\\(uploading \\? tr\\('사진 업로드가 중단되었습니다\\. 연결을 확인한 뒤 다시 시도해 주세요\\.'\\) : tr\\('${fallback}'\\)\\)`), file)
    assert.match(source, /\}, (action|request)\.action === 'upload'\)/, `${file}: the action passes whether it uploads`)
  }
})
