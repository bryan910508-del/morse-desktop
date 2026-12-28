import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import en from '../../src/shared/i18n/en.json'
import ja from '../../src/shared/i18n/ja.json'
import ru from '../../src/shared/i18n/ru.json'

// #1093 (12-27): what could not be read has «다시 시도» where nothing tries again by itself, the likers' box is never blank, and
// a failure says what happened and what to do next — not what the program was unsure of.
const read = (name: string): string => readFileSync(`src/${name}`, 'utf8')
const files = execFileSync('git', ['ls-files', 'src'], { encoding: 'utf8' }).split('\n').filter(name => /\.tsx?$/.test(name))
const words = new Set(files.flatMap(name => [...readFileSync(name, 'utf8').matchAll(/tr\('((?:[^'\\]|\\.)*)'/g)].map(match => match[1])))

test('the retry line is one shape, and its button asks again', () => {
  const controls = read('renderer/src/ui/controls.tsx')
  assert.match(controls, /ReadFailed\(\{ text, again \}[\s\S]{0,60}\{\n  return <div className="empty-state" role="alert">\{text\}<button type="button" className="button secondary" onClick=\{again\}>\{tr\('다시 시도'\)\}/)
  for (const name of ['channels/post-likers-box', 'channels/channel-members-box', 'channels/channel-inquiry-panel', 'channels/channel-comments-panel', 'channels/channel-discovery-box',
    'settings/security-boxes', 'stories/own-story-viewer', 'boxes/peer-picker', 'boxes/contacts-box']) assert.match(read(`renderer/src/${name}.tsx`), /<ReadFailed text=/, name)
})

test('a list that is not to be seen (blocked) has no retry: only one that ended in an error', () => {
  for (const name of ['channel-members-box', 'channel-comments-panel']) {
    const source = read(`renderer/src/channels/${name}.tsx`)
    for (const line of source.split('\n').filter(text => text.includes('<ReadFailed'))) assert.match(line, /'error'/, `${name}: ${line.trim().slice(0, 90)}`)
  }
})

test('the likers\' box says that nobody is there, or that nobody has that name', () => {
  const box = read('renderer/src/channels/post-likers-box.tsx')
  assert.match(box, /!items\.length \? <div className="empty-state">\{value\.items\.length \? tr\('검색 결과가 없어요'\) : tr\('아직 좋아요가 없어요'\)\}/)
  assert.match(box, /value\.partial && !value\.items\.length\) \? <ReadFailed/)
})

test('contacts are read again by the account that is open, and a refused press says why', () => {
  assert.match(read('renderer/src/boxes/peer-picker.tsx'), /refreshContacts\(accountUid\)\.catch\(reason => controller\.toast\(errorText\(reason, /)
  assert.match(read('renderer/src/channels/channel-discovery-box.tsx'), /<ReadFailed text=\{preview\.postMessage[^\n]{0,200}\.catch\(reason => controller\.toast\(errorText\(reason, /)
  assert.match(read('main/index.ts'), /handle\('refresh-contacts', uid => accounts\.requireActive\(identifier\([a-zA-Z]+\)\)\.contacts\.refresh\(\)/)
  assert.match(read('preload/index.ts'), /refreshContacts: [\s\S]{0,60}'morse:refresh-contacts'/)
})

test('an unsettled earlier request asks in plain words and never shows what main\'s reading said for itself', () => {
  const publish = read('renderer/src/app/channel-publish.ts')
  assert.match(publish, /export function offerRecovery\(key: string, dismiss: \(\) => Promise<unknown>\): void/)
  assert.doesNotMatch(publish, /\bobserved\b/)
  for (const [name, count] of [['renderer/src/app/channel-publish.ts', 1], ['renderer/src/stories/story-composer.tsx', 2]] as const)
    assert.equal(read(name).split(/(?<!function )offerRecovery\(`/).length - 1, count, name)
})

test('a failure is two short sentences in four languages, with no program words', () => {
  const said = ['불러오지 못했어요. 잠시 후 다시 시도해 주세요.', '저장됐는지 확인하지 못했어요. 다시 열어 확인해 주세요.', '보내졌는지 확인하지 못했어요. 대화를 확인해 주세요.',
    '지금은 이 채널의 게시물을 볼 수 없어요. 채널을 다시 열어 주세요.', '이미 됐을 수도 있으니 먼저 확인해 주세요. 새로 하면 같은 일이 한 번 더 될 수 있어요.', '아직 좋아요가 없어요']
  for (const key of said) {
    assert.ok(words.has(key), key)
    for (const table of [en, ru, ja] as Record<string, unknown>[]) { assert.equal(typeof table[key], 'string', key); assert.doesNotMatch(String(table[key]), /[가-힣]/, key) }
  }
  for (const key of words) assert.doesNotMatch(key, /서버 인덱스|조회 인덱스|자동으로 다시 추가하지 않|같은 요청을 자동|해석할 수 없거나|완료 응답의|응답이 너무 큽니다/, key)
})
