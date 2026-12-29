import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { setLanguage, tr } from '../../src/shared/i18n'

// Marketing 2026-12-25 (march-strings-desktop.md), agreed by the review: the texts the phones' tables put right, here as there. The Korean text is
// the key, so one that changed must be gone from the code and from every table, and the new one stand in both.
const changed: readonly (readonly [string, string])[] = [
  ['계정이 제한된 동안에는 링크로 그룹에 들어갈 수 없어요.', '지금은 초대 링크를 쓸 수 없어요.'],
  ['끄면 그룹을 만든 사람만 할 수 있어요', '끄면 방장만 할 수 있어요.'],
  ['그룹을 만든 사람만 카테고리를 바꿀 수 있어요.', '방장만 카테고리를 바꿀 수 있어요.'],
  ['링크로 초대할 수 없어요', '초대 링크는 방장만 보낼 수 있어요.'],
  ['링크를 받은 사람은 그룹을 미리 본 뒤 들어올 수 있어요.', '링크를 받은 사람은 그룹 이름과 사진, 멤버 수를 먼저 보고 들어올 수 있어요.'],
  ['이름 (나만 보여요)', '이름 (나에게만 보여요)'],
  ['끝나는 때', '유효 기간'],
  ['끝 없음', '기한 없음'],
  ['들어올 수 있는 사람', '들어올 수 있는 사람 수'],
  ['{0} · 끝남', '{0} · 만료됨'],
  ['허용하지 않은 사람은 나를 그룹에 바로 추가할 수 없고, 초대 링크를 보낼 수 있어요.', '허용하지 않은 사람은 나를 그룹에 바로 추가할 수 없지만, 초대 링크는 보낼 수 있어요.'],
  ['보관 풀기', '보관 해제'],
  ['연락처가 아닌 사람이 처음 보낸 대화를 보관함에 넣고 알림을 꺼요', '대화가 보관함으로 들어가고 알림이 울리지 않아요.'],
  ['이 사람은 연락처에게서만 새 메시지를 받아요.', '이 사람은 연락처에 있는 사람에게서만 새 메시지를 받아요.'],
  ['번역할 말', '번역 언어'],
  ['번역할 말: {0}', '번역 언어: {0}'],
  ['다른 말로 번역…', '다른 언어로 번역…'],
  ['{0} · 앱 말 (기본)', '{0} · 앱 언어 (기본)'],
  ['이 대화의 메시지를 이 말로 번역해요. 이 기기에만 기억해요.', '이 대화의 메시지를 고른 언어로 번역해요. 고른 언어는 이 기기에만 저장돼요.'],
  ['재생 안 함', '아직 재생하지 않음'],
  ['나에게 새 메시지를 보낼 수 있는 사람', '나와 새 대화를 시작할 수 있는 사람'],
  ['내 연락처로 고르면 내 연락처에 없는 사람은 나와 새 대화를 시작할 수 없어요. 이미 하던 대화는 그대로예요.', '«내 연락처»를 고르면 연락처에 없는 사람은 나와 새 대화를 시작할 수 없어요. 이미 하던 대화는 그대로예요.'],
  ['내 연락처는 서로 연락처인 사람이에요. 허용하지 않은 사람에게는 사진 대신 이름 첫 글자가 보여요.', '«내 연락처»를 고르면 서로 연락처에 추가한 친구와 내 초대 링크를 연 사람에게 보여요. 허용하지 않은 사람에게는 사진 대신 이름 첫 글자가 보여요.'],
  // The review 12-25 01:5x: the same two words elsewhere.
  ['그룹은 만든 사람만 삭제할 수 있어요. 그룹 나가기를 사용해 주세요.', '그룹은 방장만 삭제할 수 있어요. 그룹 나가기를 사용해 주세요.'],
  ['이 말로 번역하려면 이 Mac에 번역 언어를 내려받아야 해요. 시스템 설정을 열까요?', '이 언어로 번역하려면 이 Mac에 번역 언어를 내려받아야 해요. 시스템 설정을 열까요?']
]
const kept = ['{0}명은 설정 때문에 그룹에 바로 추가할 수 없어요. 초대 링크를 받으면 직접 들어올 수 있어요.', '{0}명에게 초대 링크를 보냈어요.', '보관하고 알림 끄기']
const tables = (['en', 'ru', 'ja'] as const).map(lang => [lang, JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, unknown>] as const)
const source = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(file => /\.tsx?$/.test(file)).map(file => readFileSync(`src/${file}`, 'utf8')).join('\n')
const used = (key: string): number => source.split(`tr('${key}'`).length - 1

test('no old text is left in the code or a table, and each new one is in both, in every language', () => {
  assert.equal(changed.length, 25)
  for (const [old, now] of changed) {
    assert.equal(used(old), 0, `«${old}» in the code`); assert.ok(used(now) > 0, `«${now}» is not used`)
    for (const [lang, table] of tables) { assert.ok(!(old in table), `${lang} still has «${old}»`); assert.ok(table[now], `${lang} has no «${now}»`) }
  }
  for (const key of kept) { assert.ok(used(key) > 0, key); for (const [lang, table] of tables) assert.ok(table[key], `${lang}: ${key}`) }
  // Said in more than one place: every one of them.
  for (const [key, count] of [['방장만 카테고리를 바꿀 수 있어요.', 2], ['초대 링크는 방장만 보낼 수 있어요.', 2], ['이 사람은 연락처에 있는 사람에게서만 새 메시지를 받아요.', 2], ['기한 없음', 2], ['들어올 수 있는 사람 수', 2], ['보관 해제', 4]] as const) assert.equal(used(key), count, key)
})

test('the count of people has a noun and its form in English and Russian', () => {
  const say = (lang: 'en' | 'ru', key: string, count: number): string => { setLanguage(lang); try { return tr(key, [count]) } finally { setLanguage('ko') } }
  const [left, sent] = [kept[0]!, kept[1]!]
  assert.match(say('en', left, 1), /^1 person can't be added/); assert.match(say('en', left, 3), /^3 people can't be added/)
  assert.equal(say('en', sent, 1), 'Invite link sent to 1 person.'); assert.equal(say('en', sent, 3), 'Invite link sent to 3 people.')
  for (const [count, noun] of [[1, 'человека'], [2, 'человек'], [5, 'человек'], [21, 'человека']] as const) assert.match(say('ru', left, count), new RegExp(`^${count} ${noun} нельзя добавить`))
})

test('with the privacy rule on and invite links off, whom the server left out is only counted: no box, no button, no word of a link', () => {
  const boxes = readFileSync('src/renderer/src/boxes/group-boxes.tsx', 'utf8'), settings = readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8')
  assert.match(boxes, /const links = privacy\.length > 0 && await groupInviteLinksOn\(accountUid\), told = missing\.length - \(links \? privacy\.length : 0\)/)
  assert.match(boxes, /if \(links\) showGroupInviteLinkBox\(/); assert.equal(source.split('showGroupInviteLinkBox(').length - 1, 2, 'its one caller and itself')
  assert.match(settings, /warning = links \? groupAddsWithLinks : words\.warning/)
})
