import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { systemNoticeShortcut, systemNoticeText, type SystemNotice } from '../../src/shared/system-notices'
import { translateAllNote } from '../../src/shared/translation'
import { setLanguage } from '../../src/shared/i18n'

// #817 · #812 (reports/marketing/2026-12-24-settings-text-facts.md): words that said something else than what the app does.
const read = (path: string): string => readFileSync(path, 'utf8')
const tables = Object.fromEntries((['en', 'ru', 'ja'] as const).map(code => [code, JSON.parse(read(`src/shared/i18n/${code}.json`)) as Record<string, string>]))
const notice = (kind: string): SystemNotice => ({ kind, deviceLabel: 'iPhone', platform: 'ios', country: '', ip: '', resetAt: 0 }) as unknown as SystemNotice

test('a security notice names the way this app has, and a recovery code nobody asked for leads to the sessions', () => {
  setLanguage('ko')
  assert.equal(systemNoticeText(notice('newLogin'), ''), '새 로그인이 있었어요: iPhone. 본인이 아니면 설정 › 개인 계정 및 보안 › 활성 세션에서 그 세션을 종료하세요.')
  assert.equal(systemNoticeText(notice('backupCodeReset'), ''), '복구 코드를 새로 만들었어요. 만든 기기: iPhone. 본인이 아니면 설정 › 개인 계정 및 보안 › 활성 세션에서 로그인된 기기를 확인하세요.')
  assert.match(systemNoticeText(notice('passwordResetRequested'), ''), /설정 › 개인 계정 및 보안 › 2단계 인증에서 취소하세요\.$/)
  assert.equal(systemNoticeShortcut(notice('backupCodeReset')), 'sessions')
  // Each language names the menus as its own settings do.
  for (const code of ['en', 'ru', 'ja'] as const) {
    const table = tables[code]!, words = Object.entries(table).filter(([key]) => key.includes('설정 › 개인 계정 및 보안 ›') && !key.includes('데스크톱 연결')) // the phone's own way, qr-sign-in.tsx
    assert.equal(words.length, 5, code) // S2 (12-25): a sign-in stopped at the password, with and without its device
    for (const [key, value] of words) for (const menu of ['설정', '개인 계정 및 보안', key.includes('활성 세션') ? '활성 세션' : key.includes('복구 코드에서') ? '복구 코드' : '2단계 인증']) assert.ok(value.includes(table[menu]!), `${code}: ${table[menu]}`)
  }
})

test('translating everything says first where the words go, and nothing is turned on before the answer', () => {
  setLanguage('ko')
  assert.match(translateAllNote('server'), /Morse 서버를 거쳐 Anthropic에서 처리돼요/)
  assert.doesNotMatch(translateAllNote('device'), /서버|Anthropic/)
  const compose = read('src/renderer/src/history/compose.tsx')
  const turn = compose.slice(compose.indexOf('async function turnAutoTranslation'), compose.indexOf('export function Compose('))
  assert.match(turn, /if \(on && !await confirmBox\(\{[^\n]*translateAllNote\(desktop\.value\?\.translationRoute\)[^\n]*\)\) return\n[\s\S]*updatePreferences\(\{ autoTranslateChats: on \}\)/)
  assert.equal(compose.split('updatePreferences({ autoTranslateChats').length, 2, 'the menu turns it on nowhere else')
})

test('no screen says any more what the app does not do', () => {
  const old = ['다른 사람이 내 메시지를 전달해도 내 계정으로 연결되지 않아요.', '모든 데이터가 곧바로 동기화돼요', '구독자에게는 구독자 수만 보여요', '보유한 내 정보 전체를', '앱 설정 값', 'Morse가 사용 중인 저장공간', '이 기기의 메모',
    '24시간 동안 모든 사람에게 보여요', '알림은 이 Mac에서', '설정 화면을 두 번 탭하면', '설정 더블탭으로', '대화별 사진 배경', '설정 › 기기에서', '설정 › 2단계 인증에서']
  for (const path of ['src/shared/system-notices.ts', 'src/main/messaging/outbox.ts', 'src/main/accounts/contacts.ts', ...['settings/settings-box', 'settings/security-boxes', 'settings/support-boxes', 'info/info-panel', 'channels/channel-stories', 'channels/discussion-leave', 'history/event-box'].map(name => `src/renderer/src/${name}.tsx`.replace('discussion-leave.tsx', 'discussion-leave.ts'))]) {
    const source = read(path)
    for (const words of old) assert.ok(!source.includes(words), `${path}: ${words}`)
  }
})

test('a computer that makes no video smaller does not offer three sizes, and clearing the cache says whose it is', () => {
  const settings = read('src/renderer/src/settings/settings-box.tsx')
  assert.match(settings, /\{!mac \? <p className="settings-note">\{tr\('Windows에서는 동영상을 줄이지 않고 보내요\./)
  assert.match(settings, /\{mac && \(\[\['auto', tr\('자동'\), '480p/)
  assert.match(read('src/main/index.ts'), /if \(process\.platform === 'darwin'\) setVideoCompressor\(/, 'what the words stand on')
  assert.match(settings, /\[bytes\(cache \?\? 0\)\]\) \+ '\\n' \+ cacheOfAll\(\), confirm: tr\('정리'\)/)
  assert.match(settings, /\{rows\.length > 0 && <p className="box-note">\{cacheOfAll\(\)\}<\/p>\}/)
})

test('pinning for oneself says it stays on this computer', () => {
  assert.match(read('src/renderer/src/history/pinned-bar.tsx'), /동일하게 표시됩니다\.'\)\} \{tr\('나에게만 고정하면 이 컴퓨터에만 표시됩니다\.'\)\}/)
})

// 다-16 · #823 (reports/marketing/2026-12-24-irreversible-dialogs.md): what goes for everyone, and what cannot be taken back, is said where it is asked.
test('unpinning says when it is for everyone, by the same rule the unpinning itself goes by', () => {
  const bar = read('src/renderer/src/history/pinned-bar.tsx')
  assert.match(bar, /const unpinQuestion = \(everyone: boolean\): string => tr\('이 메시지의 고정을 해제할까요\?'\) \+ \(everyone \? ' ' \+ tr\('모두에게 고정한 메시지입니다\. 해제하면 모두에게서 고정이 풀립니다\.'\) : ''\)/)
  assert.deepEqual([...bar.matchAll(/text: unpinQuestion\(([^)]*)\)/g)].map(match => match[1]), ['target.forAll && canPinAll', 'item.forAll && canPinAll'], 'the bar and the list')
  assert.match(bar, /if \(item\.forAll && canPinAll\) await trackWrite\(window\.morse\.pinMessage\(accountUid, \{ chatId, messageId, scope: 'all', pin: false \}\)\)/, 'what it says is what togglePin does')
})

test('a public channel about to be made private is told it cannot be made public again, before it is saved', () => {
  assert.match(read('src/renderer/src/channels/channel-access-box.tsx'), /\{current\?\.type === 'public' && next\.type !== 'public' && <p className="box-note channel-access-note">\{tr\('비공개로 저장하면 지금은 다시 공개 채널로 바꿀 수 없습니다\.'\)\}<\/p>\}/)
  for (const code of ['en', 'ru', 'ja'] as const) for (const key of ['비공개로 저장하면 지금은 다시 공개 채널로 바꿀 수 없습니다.', '모두에게 고정한 메시지입니다. 해제하면 모두에게서 고정이 풀립니다.']) assert.ok(tables[code]![key], `${code}: ${key}`)
})

test('the Mac permission prompts say that speech may go to Apple, the same in every copy', () => {
  const korean = '음성 메시지를 글자로 바꿀 때 음성 인식을 사용합니다. 이때 음성이 Apple로 전송될 수 있습니다.'
  assert.ok(read('package.json').includes(korean)); assert.ok(read('native/morse-media/Info.plist').includes(korean)); assert.ok(read('resources/locales/ko.lproj/InfoPlist.strings').includes(korean))
  for (const code of ['en', 'en_GB', 'ru', 'ja']) assert.match(read(`resources/locales/${code}.lproj/InfoPlist.strings`), /"NSSpeechRecognitionUsageDescription" = "[^"]*Apple[^"]*";/, code)
})
