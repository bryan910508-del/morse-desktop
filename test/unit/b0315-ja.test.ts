import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { isLanguage, resolveLanguage } from '../../src/shared/i18n/resolve'
import { waitingWords } from './i18n-waiting'

// Backlog #105 (review 12-04 19:0x «권장대로해라», target the 3월 release): Japanese as the fourth language — the words by
// contracts/i18n-ja-glossary.md (§1 words, §2 tone, §4 forbidden), last in the language list (review 22:13 덧: settings
// keep their order and ja comes after), and where Morse has no Japanese data yet (the policy pages, the emoji search
// words, the voice text language, the translate target #119) the English one is used.
const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, unknown>
const jaPath = 'src/shared/i18n/ja.json'
const ja = (existsSync(jaPath) ? JSON.parse(readFileSync(jaPath, 'utf8')) : {}) as Record<string, unknown>

test('JA-1 the Japanese table has exactly the English table\'s keys, every value a non-empty string', () => {
  assert.ok(existsSync(jaPath), 'ja.json')
  const missing = Object.keys(en).filter(key => !(key in ja) && !waitingWords.ja.includes(key)), extra = Object.keys(ja).filter(key => !(key in en))
  assert.deepEqual([missing.length, extra.length], [0, 0], `missing ${missing.slice(0, 5).join(' | ')} · extra ${extra.slice(0, 5).join(' | ')}`)
  assert.deepEqual(waitingWords.ja.filter(key => key in ja || !(key in en)), [], 'its Japanese is here: take it off i18n-waiting.ts')
  const empty = Object.entries(ja).filter(([, value]) => typeof value !== 'string' || !value.trim())
  assert.deepEqual(empty.map(([key]) => key), [])
})

test('JA-2 every value keeps the Korean key\'s {n} marks, no Hangul or Cyrillic, one-character …, no word §4 forbids', () => {
  const marks = (text: string): string => (text.match(/\{\d+\}/g) ?? []).sort().join()
  const plural = new Set(Object.entries(en).filter(([, value]) => typeof value !== 'string').map(([key]) => key))
  const forbidden = ['最も安全', '世界一', 'すべて暗号化', '匿名', '痕跡が残らない', 'Telegram', 'WhatsApp', 'LINE', 'Talky', 'トーキー', 'スタンプ', '通報', 'ミュート', 'ヶ月', 'させていただ']
  const wrong: string[] = []
  for (const [key, value] of Object.entries(ja)) {
    if (typeof value !== 'string') continue
    const base = key.split('\u0004')[0]!
    if (!plural.has(key) && marks(base) !== marks(value)) wrong.push(`marks ${key}`)
    if (plural.has(key) && (value.match(/\{\d+\}/g) ?? []).some(mark => !base.includes(mark))) wrong.push(`plural marks ${key}`)
    if (/[가-힣]/.test(value)) wrong.push(`hangul ${key}`)
    if (/[А-Яа-яЁё]/.test(value)) wrong.push(`cyrillic ${key}`)
    if (value.includes('...')) wrong.push(`dots ${key}`)
    if (/トーク(?!ン)/.test(value)) wrong.push(`トーク ${key}`)
    for (const word of forbidden) if (value.includes(word) && !key.includes(word)) wrong.push(`${word} ${key}`)
  }
  assert.deepEqual(wrong.slice(0, 20), [])
})

test('JA-3 Japanese is a language: chosen by the system, saved, named 日本語 and listed last', () => {
  assert.equal(isLanguage('ja'), true)
  assert.equal(resolveLanguage(null, ['ja-JP']), 'ja')
  assert.equal(resolveLanguage('ja', ['ko-KR']), 'ja')
  for (const file of ['src/shared/i18n/index.ts', 'src/shared/i18n/korean.ts']) {
    const source = readFileSync(file, 'utf8')
    assert.match(source, /export const languages: readonly Language\[\] = \['ko', 'ru', 'en', 'ja'\]/, file)
    assert.match(source, /ja: '日本語'/, file)
  }
  const index = readFileSync('src/shared/i18n/index.ts', 'utf8')
  assert.match(index, /import japanese from '\.\/ja\.json'/)
  assert.match(index, /ja: 'ja-JP'/)
  assert.match(index, /ja: japanese as unknown as Record<string, Entry>/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /languageArgument === 'ja'/)
  assert.match(readFileSync('src/shared/validation.ts', 'utf8'), /record\.language !== 'ru' && record\.language !== 'ja'\)/)
  assert.match(readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8'), /ja: '🇯🇵'/)
})

test('JA-4 the Mac app is localized in Japanese (system menus and the permission prompts)', () => {
  const build = JSON.parse(readFileSync('package.json', 'utf8')) as { build: { mac: { extraResources: { from: string; to: string }[] } } }
  assert.ok(build.build.mac.extraResources.some(entry => entry.from === 'resources/locales/ja.lproj' && entry.to === 'ja.lproj'))
  const strings = readFileSync('resources/locales/ja.lproj/InfoPlist.strings', 'utf8')
  for (const key of ['NSMicrophoneUsageDescription', 'NSCameraUsageDescription', 'NSSpeechRecognitionUsageDescription'])
    assert.match(strings, new RegExp(`"${key}" = "Morseは[^"]+。";`), key)
})

test('JA-5 where Morse has no Japanese data yet the English one is used; voice text is Japanese, translation Japanese when the device has it (review 22:4x · 23:28)', async () => {
  const { legalLanguage } = await import('../../src/shared/legal-links')
  assert.equal(legalLanguage('ja'), 'en')
  const { emojiKeywordLanguages } = await import('../../src/shared/emoji-keywords')
  assert.deepEqual(emojiKeywordLanguages('ja'), ['ja', 'en'])
  // #188 (12-05 10:5x, the user's «네, 받으세요»): the Japanese words ship now (b0315-ja-emoji JE-1..JE-3), English after them.
  assert.match(readFileSync('src/renderer/src/history/emoji-suggest.tsx', 'utf8'), /emoji-keywords-ja/)
  // backlog #228 (+ v3): the sender's language first, then the candidates; the screen's language is the last word.
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /candidates\.push\(transcriptLocale\(spoken, speech\.locales, speech\.region, locale\(\)\)\)/)
  // The room's default target: Japanese when this device's translation offers it (or before it is known), else English.
  const target = await import('../../src/shared/translate-target') as { appTranslateTarget?(app: string, offered: readonly string[] | null): string }
  assert.equal(typeof target.appTranslateTarget, 'function', 'appTranslateTarget')
  assert.equal(target.appTranslateTarget!('ja', ['en', 'ko']), 'en')
  assert.equal(target.appTranslateTarget!('ja', ['ja', 'en']), 'ja')
  assert.equal(target.appTranslateTarget!('ja', null), 'ja')
  assert.equal(target.appTranslateTarget!('ko', ['en']), 'ko')
  assert.match(readFileSync('src/renderer/src/app/translate-target.ts', 'utf8'), /translateTarget\(savedRoomTarget\(accountUid, room\), appTranslateTarget\(language\(\), offered \? offered\.map\(item => item\.code\) : null\),/)
})

// Japanese counts in 万 as Korean does in 만 (1.2万人, YouTube Japan's 登録者 1.2万人 · 1.2千人), and an event's date reads
// «12月4日 19:05» (glossary §2 dates, 24-hour) — the Russian «4 дек. 19:05» order would come out «4日 12月».
test('JA-6 the subscriber count folds by 万 and an event date reads 月日 in Japanese', () => {
  const count = readFileSync('src/shared/channel-subscriber-count.ts', 'utf8')
  assert.match(count, /if \(language\(\) === 'ko' \|\| language\(\) === 'ja'\) \{/)
  assert.equal(ja['{0}만명'], '{0}万人')
  assert.equal(ja['{0}k명'], '{0}千人')
  const event = readFileSync('src/shared/chat-event.ts', 'utf8')
  assert.match(event, /if \(lang === 'ja'\) return `\$\{date\.getMonth\(\) \+ 1\}月\$\{date\.getDate\(\)\}日 \$\{String\(hour\)\.padStart\(2, '0'\)\}:\$\{String\(date\.getMinutes\(\)\)\.padStart\(2, '0'\)\}`/)
})

// The marketing sample check (reports/marketing/2026-12-04-ja-sample-check.md §2 必須 ③④ · §3 推奨, review 23:37 — the
// glossary first, then Android) and the overflow pass on the renderer harness (?lang=ja, 1180×820): the sticker tile
// broke «ステッカーを作 / 成» in its 82 px square, the add-account description left «す。» alone on its second line.
test('JA-7 account deletion, leaving, members and menu paths read as the glossary and Android; two lines that broke fit', () => {
  const words: Record<string, string> = {
    '회원 탈퇴': 'アカウントを削除', '탈퇴한 계정': '削除されたアカウント', '나가기': '退会', '{0}에서 나가기': '{0}から退会',
    '이어서 진행': '続ける', '세션 정보': '端末の情報', '커버 변경': '背景を変更', '미성년자 위험': '未成年者の安全', '음란물': '性的なコンテンツ',
    '원본': 'オリジナル', '원본 복원': '元の画像に戻す', 'ID로 시작하기': 'IDではじめる', '스팸/광고': 'スパム・広告', '고정 비우기': 'ピン留めをすべて解除',
    '스티커 만들기\u0004tile': '新規作成', '더 보기\u0004menu': 'その他', '기존 Morse 계정을 이 데스크톱에 연결합니다.': '既存のMorseアカウントをこのパソコンに接続します。'
  }
  for (const [key, value] of Object.entries(words)) assert.equal(ja[key], value, key)
  const member = Object.entries(ja).filter(([key, value]) => typeof value === 'string' && value.includes('参加者') && /\bmembers?\b/i.test(String(en[key])))
  assert.deepEqual(member.map(([key]) => key), [])
  const arrows = Object.entries(ja).filter(([, value]) => typeof value === 'string' && /」\s*→\s*「|」の「[^」]+」→/.test(value))
  assert.deepEqual(arrows.map(([key]) => key), [])
  assert.match(readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8'), /tr\('스티커 만들기', \[\], 'tile'\)/)
  for (const file of ['src/renderer/src/history/history-widget.tsx', 'src/renderer/src/channels/channel-inquiry-panel.tsx', 'src/renderer/src/history/sticker-pack-sheet.tsx'])
    assert.match(readFileSync(file, 'utf8'), /aria-label=\{tr\('더 보기', \[\], 'menu'\)\}/, file)
})

// Security read 12-05 00:0x (wording, P3): «나가기» → 退会 (leaving a group, glossary §1-2) also became the button that unsubscribes
// from a channel and leaves a channel's discussion, whose results still say 退出. Those two keep 退出 under their own context.
test('JA-8 leaving a channel or its discussion keeps 退出; leaving a group is 退会', () => {
  assert.equal(ja['나가기'], '退会')
  assert.equal(ja['나가기\u0004channel'], '退出')
  assert.match(readFileSync('src/renderer/src/channels/discussion-leave.ts', 'utf8'), /confirm: tr\('나가기', \[\], 'channel'\)/)
  assert.match(readFileSync('src/renderer/src/channels/post-menu.tsx', 'utf8'), /confirm: tr\('구독 취소'\)/, '#1090: a channel is unsubscribed from')
})

test('JA-9 the glossary addenda (12-04 23:3x · 12-05): no カバー, 原本, セッション or 参加者; a round video is a 動画メッセージ; a story view count in the app language (#188)', () => {
  const values = Object.entries(ja).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  for (const word of ['カバー', '原本', 'セッション', '参加者']) {
    assert.deepEqual(values.filter(([, value]) => value.includes(word)).map(([key]) => key), [], word)
  }
  assert.equal(ja['영상 메시지'], '動画メッセージ')
  assert.equal(ja['채널 커버'], 'チャンネルの背景')
  assert.equal(ja['활성 세션'], 'ログイン中の端末')
  assert.equal(ja['멤버 {0}명'], 'メンバー{0}人')
  assert.equal(ja['원본을 불러오는 중…'], '元のメッセージを読み込み中…')
  // A number in a sentence reads in the app's language, not the system's (tdesktop Lang::FormatCountDecimal).
  const stories = readFileSync('src/renderer/src/channels/channel-stories.tsx', 'utf8')
  assert.doesNotMatch(stories, /\.toLocaleString\(\)/)
})

// Review 12-05 11:5x (the user 11:3x: no native check — «decide by data»; contracts/i18n-ja-glossary.md last two addenda,
// reports/marketing/ja-review/2026-12-05-ja-data-decisions.md §1 · §5, LINE · WhatsApp · Signal · Apple · Google ja by majority).
// Desktop has: «delete for everyone», «send when online», «create account», session log-out, «last seen recently»,
// «nobody», the support chat, the generic new-message line. It has no poll-creation button, no app-lock name (its lock is
// «로컬 암호» = ローカルパスコード) and neither onboarding line A003 · A009. The unread divider is 未読メッセージ already.
test('JA-10 the words decided by data (12-05 11:5x)', () => {
  const expected: Record<string, string> = {
    '모두에게 삭제': '全員分を削除',
    '온라인시 보내기': 'オンライン時に送信',
    '온라인시 보내기 {0}개': 'オンライン時に送信{0}件',
    '온라인 시 보내기는 1:1 채팅에서만 할 수 있어요': '「オンライン時に送信」は1対1のチャットでのみ使用できます',
    '새 계정 만들기': 'アカウントを新規作成',
    '세션 종료': 'ログアウト',
    '다른 모든 세션 종료': '他の端末をすべてログアウト',
    '이 세션을 종료할까요?': 'この端末をログアウトしますか？',
    '최근에 접속함': '最終接続：最近',
    '아무도 없음': '公開しない',
    '새 메시지가 도착했습니다.': '新着メッセージがあります。',
    '새 메시지\u0004divider': '未読メッセージ'
  }
  for (const [key, value] of Object.entries(expected)) assert.equal(ja[key], value, key)
  const values = Object.values(ja).filter((value): value is string => typeof value === 'string')
  for (const word of ['全員から削除', 'ログアウトさせ', '「オンラインになったら送信」', '最近オンライン']) assert.deepEqual(values.filter(value => value.includes(word)), [], word)
})

// Review 12-05 13:28 ② (the three apps' ja values side by side): the decision 1-4-08 is the channel's «運営者に1対1で問い合わせ»
// (reports/marketing/ja-review/2026-12-05-ja-data-decisions.md:32) — Desktop's «운영자에게 1:1 문의», channel-info-panel.tsx —
// as iOS channel.ownerOneOnOneInquiry and Android inquiry_open_menu took it. The support center's «채팅으로 문의하기» stays
// チャットで問い合わせ, as iOS support.chatInquiry and Android support_chat.
test('JA-11 お問い合わせ（1対1チャット） is the channel owner\'s inquiry, not the support chat', () => {
  assert.equal(ja['운영자에게 1:1 문의'], 'お問い合わせ（1対1チャット）')
  assert.equal(ja['채팅으로 문의하기'], 'チャットで問い合わせ')
})

// Review 12-05 14:03 (the three apps compared, reports/desktop/2026-12-05-ja-three-apps-compare.md; glossary addendum 14:0x):
// where Desktop alone differed and iOS and Android agree, Desktop takes their value — the last-seen times 「⟨⟩に接続」 (one
// family with 最終接続：最近), the old-session line, the counts, the invite limit, the cache line, the auto-delete line, the
// channel share text and three notices.
test('JA-12 Desktop takes the value iOS and Android share', () => {
  const expected: Record<string, string> = {
    '오늘 {0} 접속': '今日 {0}に接続',
    '어제 {0} 접속': '昨日 {0}に接続',
    '{0} 접속': '{0}に接続',
    '{0}분 전 접속': '{0}分前に接続',
    '{0}시간 전 접속': '{0}時間前に接続',
    '오래된 세션 자동 종료': '古い端末を自動でログアウト',
    '영상 {0}개': '動画{0}本',
    '항목 {0}개': '{0}項目',
    '{0} · 횟수를 다 씀': '{0} · 上限到達',
    '{0}의 캐시를 정리해요.\n메시지는 삭제되지 않으며, 필요할 때 다시 다운로드돼요.': '{0}のキャッシュを消去します。\nメッセージは削除されず、必要なときに再ダウンロードされます。',
    '메시지가 {0} 후 삭제됨': 'メッセージの自動削除：{0}',
    '📢 [{0}] 채널을 공유했어요\n{1}': '📢 [{0}]チャンネルを共有しました\n{1}',
    '이 계정에 로그인하려는 기기({0})에 2단계 인증 비밀번호를 물었습니다. 본인이 아니면 설정 › 개인 계정 및 보안 › 복구 코드에서 새 코드를 만드세요. Apple·Google 계정을 연결했다면 그 계정의 비밀번호도 바꾸세요.': 'このアカウントにログインしようとした端末（{0}）に、2段階認証のパスワードの入力を求めました。心当たりがない場合は、「設定」>「アカウントとセキュリティ」>「復旧コード」で新しいコードを作成してください。AppleやGoogleのアカウントを連携している場合は、そのパスワードも変更してください。',
    '지금은 다른 사람에게 아이디 @{0}(으)로 보여요. 이름을 정하면 대화와 알림에 이름이 보여요.': '現在、ほかの人にはID @{0}で表示されています。名前を設定すると、チャットと通知に名前が表示されます。',
    '지금은 서로 연락처인 사람에게만 보낼 수 있습니다({0}까지).': '現在は、お互いに友だちになっている人にのみ送信できます（{0}まで）。'
  }
  for (const [key, value] of Object.entries(expected)) assert.equal(ja[key], value, key)
  const values = Object.values(ja).filter((value): value is string => typeof value === 'string')
  assert.deepEqual(values.filter(value => /(分前|時間前|今日|昨日)?\{0\}にオンライン$/.test(value)), [], 'no last-seen time says にオンライン')
})

// J3: the session list's confirm button was the app's «종료» (終了, the same key as quitting the app in update-required.tsx and
// main's reopen dialog), so its Japanese could not be ログアウト alone. It takes the session key «세션 종료» (ja ログアウト,
// en Terminate session, ru Завершить сеанс), as iOS sessions.terminateSessionConfirm's button and Android
// sessions_terminate_confirm; quitting the app keeps «종료».
test('JA-13 the session confirm button is «세션 종료» (ログアウト); quitting the app keeps «종료»', () => {
  const boxes = readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8')
  assert.match(boxes, /title: tr\('이 세션을 종료할까요\?'\), text: tr\('[^']+'\), confirm: tr\('세션 종료'\)/)
  assert.match(boxes, /title: tr\('다른 모든 세션을 종료할까요\?'\), text: tr\('[^']+'\), confirm: tr\('세션 종료'\)/)
  assert.doesNotMatch(boxes, /confirm: tr\('종료'\)/)
  assert.match(readFileSync('src/renderer/src/window/update-required.tsx', 'utf8'), /\{tr\('종료'\)\}<\/button>/)
  assert.equal(ja['세션 종료'], 'ログアウト')
})

// Deep queue 12-05 day §Desktop 4 (the three apps compared again, reports/desktop/2026-12-05-ja-three-apps-compare.md 덧): iOS
// scheduledList.onlineHead now says オンライン時に送信 as Android deferred_online_head does — two to one, so Desktop's queued
// «상대가 접속하면 전송» takes it too (the review's 14:03 rule).
test('JA-14 «상대가 접속하면 전송» is オンライン時に送信, as iOS and Android', () => {
  assert.equal(ja['상대가 접속하면 전송'], 'オンライン時に送信')
})

// 12-24, found by walking the app in Japanese for the 0.241.64 day sheet: a button says what its own box says it does. «다시 시작» read
// «やり直す» (do it over) under a text that says «再起動», and each kind of cache had «整理» (put in order) beside «すべて消去».
test('JA the restart button and the cache buttons say the word of their own box', () => {
  assert.equal(ja['다시 시작'], '再起動')
  assert.ok(String(ja['언어를 바꾸려면 Morse를 다시 시작해야 해요. 작성 중인 내용은 저장돼요.']).includes('再起動'))
  assert.deepEqual([ja['정리'], ja['정리 중...'], ja['모두 정리'], ja['캐시 정리']], ['消去', '消去中…', 'すべて消去', 'キャッシュを消去'])
})
