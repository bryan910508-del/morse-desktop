import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { setLanguage, tr } from '../../src/shared/i18n'
import { messageKindLabel, messageLineLabel } from '../../src/shared/message-kinds'
import { systemNoticeShortcut, systemNoticeText } from '../../src/shared/system-notices'
import * as volume from '../../src/renderer/src/media/viewer-volume'
import * as reach from '../../src/shared/compose-reach'
import * as press from '../../src/renderer/src/channels/post-press'

// The user, 12-25 15:47: «사용자가 느끼기에 불편한게 없는지 한번더 확인해라» — what a person meets that 0.241.63 did not have
// (reports/desktop/2026-12-25-user-eyes.md).
const read = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')

test('EYES-1 a viewer whose buttons rest takes a press on them: «next» pressed again without moving goes on, it does not close the picture', () => {
  const css = read('styles/info.css'), rules = css.split('\n').filter(line => line.includes('.media-viewer.resting'))
  assert.ok(rules.length >= 1)
  for (const rule of rules) assert.match(rule, /opacity: 0/)
  assert.doesNotMatch(rules.join('\n'), /pointer-events/, 'tdesktop asks what is under the pointer, shown or not (media_view_overlay_widget.cpp handleMousePress)')
})

test('EYES-2 a story whose sound can be off has the button that turns it on: a video has its own sound', () => {
  const shown = (volume as unknown as { soundButtonShown?: (story: { mediaType: string; audio: string } | null | undefined) => boolean }).soundButtonShown
  assert.equal(typeof shown, 'function', 'media/viewer-volume.ts soundButtonShown')
  assert.equal(shown!({ mediaType: 'video', audio: 'none' }), true, 'its own sound')
  assert.equal(shown!({ mediaType: 'video', audio: 'attached' }), true)
  assert.equal(shown!({ mediaType: 'image', audio: 'attached' }), true, 'a photo with music')
  assert.equal(shown!({ mediaType: 'image', audio: 'none' }), false, 'a photo alone has none')
  assert.equal(shown!(null), false); assert.equal(shown!(undefined), false)
  assert.match(read('stories/story-viewer.tsx'), /\{soundButtonShown\(item\) && <button className="icon-button small" aria-label=\{muted \? tr\('소리 켜기'\) : tr\('소리 끄기'\)\}/)
  assert.match(read('stories/own-story-viewer.tsx'), /\{soundButtonShown\(row\) && <button className="icon-button small" aria-label=\{muted \? tr\('소리 켜기'\) : tr\('소리 끄기'\)\}/)
})

// A place under the pointer, as far as onMessageText and onCommentBlank ask of it.
function place(classes: string[], tags: string[] = []): EventTarget {
  const has = (selector: string): boolean => selector.split(',').map(one => one.trim()).some(one => one.startsWith('.') ? classes.includes(one.slice(1)) : tags.includes(one))
  return { closest: (selector: string) => has(selector) ? { contains: () => true } : null } as unknown as EventTarget
}
const letters = { caretRangeFromPoint: () => ({ startContainer: { nodeType: 3, length: 5 }, startOffset: 2 }),
  createRange: () => ({ setStart() {}, setEnd() {}, getClientRects: () => [{ left: 0, right: 100, top: 0, bottom: 20 }] }) } as unknown as Pick<Document, 'caretRangeFromPoint' | 'createRange'>

test('EYES-3 a word of a comment pressed twice is chosen, as a message\'s is; beside the words it is answered', () => {
  const blank = (press as unknown as { onCommentBlank?: (target: EventTarget | null, x: number, y: number, doc?: unknown) => boolean }).onCommentBlank
  assert.equal(typeof blank, 'function', 'channels/post-press.tsx onCommentBlank')
  assert.equal(blank!(place(['selectable']), 50, 10, letters), false, 'on a letter')
  assert.equal(blank!(place(['selectable']), 300, 10, letters), true, 'beside the end of the line')
  assert.equal(blank!(place([], ['button']), 50, 10, letters), false, 'the name and the picture open the person')
  assert.equal(blank!(place([]), 50, 10, letters), true, 'the empty room of the row')
  assert.match(read('channels/channel-comments-panel.tsx'), /onDoubleClick=\{event => \{ if \(onCommentBlank\(event\.target, event\.clientX, event\.clientY\)\) \{ window\.getSelection\(\)\?\.removeAllRanges\(\); replyTo\(item\) \} \}\}/)
})

test('EYES-4 a letter an input method makes is not put in a field by the app: «한글» typed in the list would be «ㅎㅏㄴ글»', () => {
  const key = (value: string) => ({ key: value, ctrlKey: false, metaKey: false, altKey: false }), plain = { closest: () => null }
  for (const value of ['ㅎ', 'ㅏ', '한', 'か', 'カ', 'ㄅ', '字']) assert.equal(reach.typesIntoComposer(key(value), plain), false, value)
  for (const value of ['a', 'Z', 'я', '1', '?', '😀']) assert.equal(reach.typesIntoComposer(key(value), plain), true, value)
})

test('EYES-5 ⌘O opens the file window on a Mac: the window is told «macOS», not Node\'s «darwin»', () => {
  const key = (held: Partial<{ metaKey: boolean; ctrlKey: boolean }>) => ({ code: 'KeyO', key: 'o', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...held })
  assert.equal(reach.attachKey(key({ metaKey: true }), 'macOS'), true)
  assert.equal(reach.attachKey(key({ ctrlKey: true }), 'macOS'), false)
  assert.equal(reach.attachKey(key({ ctrlKey: true }), 'Windows'), true)
  assert.equal(reach.attachKey(key({ metaKey: true }), 'Windows'), false)
  assert.match(readFileSync('src/shared/model.ts', 'utf8'), /platform: 'macOS' \| 'Windows' \| 'unsupported'/)
})

test('EYES-6 a message of an inquiry forwarded: a press chooses the chat, «전달» sends it — it cannot wait in the chat\'s field, so one press would send it', () => {
  const box = read('boxes/share-box.tsx')
  assert.match(box, /const \[picking, setPicking\] = useState\(inquiry\)/)
  assert.match(box, /if \(picking \|\| event\.shiftKey \|\| event\.ctrlKey \|\| event\.metaKey\) \{ setPicking\(true\); toggle\(chatId, event\.shiftKey\); return \}/)
  assert.match(box, /const \[several, setSeveral\] = useState\(inquiry\)/)
  assert.match(box, /if \(!chosen && picking && !busy && !several\) setPicking\(false\)/, 'and it stays so once nothing is chosen')
  assert.ok(box.indexOf('const inquiry = ') < box.indexOf('useState(inquiry)'))
})

test('EYES-7 a video message stopped at its longest length says that it waits, as a voice message does', () => {
  assert.match(read('history/round-video-record.tsx'), /limit = setTimeout\(\(\) => \{ if \(phaseRef\.current !== 'recording'\) return; actions\.current\.end\('review'\); controller\.toast\(longestVideo\(\)\) \}, maxRoundVideoSeconds \* 1000\)/)
  assert.match(read('history/record-button.tsx'), /export const longestVideo = \(\): string => tr\('영상 메시지는 1분까지 찍을 수 있어요\. 보고 나서 보내 주세요\.'\)/)
})

test('EYES-8 the night switch asks what it is about to do: turning night on is not answered with «끄기»', () => {
  const menu = read('window/main-menu.tsx')
  assert.match(menu, /if \(theme === 'system' && !await confirmBox\(\{ title: tr\('야간 모드'\), text: tr\('지금은 시스템 설정을 따라 바뀌어요\. 이제부터 직접 바꿀까요\?'\), confirm: tr\('직접 바꾸기'\) \}\)\) return/)
})

test('EYES-9 the panel of ⌘Q tells both ways it has', () => {
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /quitPanel\.show\(tr\('종료하려면 ⌘Q를 길게 누르거나 한 번 더 누르세요'\)\)/)
})

test('EYES-10 what did not go says what to do next', () => {
  const photos = read('app/photos.ts'), story = read('stories/story-composer.tsx')
  assert.match(readFileSync('src/main/network/profile-photo-upload-api.ts', 'utf8'), /\[401, 403\][^\n]*tr\('사진을 올리지 못했어요\. 잠시 후 다시 시도해 주세요\.'\)/, 'one\'s own picture needs nobody\'s leave')
  assert.match(photos, /if \(upload\.status === 'committing'\) throw new Error\(tr\('앞서 바꾼 사진이 아직 적용되지 않았어요\. 잠시 후 다시 시도해 주세요\.'\)\)/, 'nothing for the person to finish')
  assert.match(photos, /checking \? tr\('사진이 바뀌었는지 확인하고 있어요\.'\)/); assert.match(read('settings/settings-box.tsx'), /outcome === 'checking' \? tr\('사진이 바뀌었는지 확인하고 있어요\.'\)/)
  assert.equal(story.split("tr('스토리를 올리지 못했어요. 잠시 후 다시 올려 주세요.')").length - 1, 2)
  // An outcome read later comes long after the press: it says again what to do.
  const outcome = read('app/channel-outcome.ts')
  for (const words of ['채널을 구독하지 못했어요. 연결을 확인하고 다시 시도해 주세요.', '구독을 취소하지 못했습니다. 잠시 후 다시 시도해 주세요.', '채널을 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.', '문의를 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.'])
    assert.ok(outcome.includes(`failed(tr('${words}'))`), words)
  for (const file of ['notes/note-actions.tsx', 'notes/note-editor.tsx']) assert.match(read(file), /not: tr\('노트를 삭제하지 못했어요\. 잠시 후 다시 시도해 주세요\.'\)/, file)
})

test('EYES-11 several chats are chosen from a button that is seen, as on the phones («선택»): it stands where «전달» would, which one press never needs', () => {
  const box = read('boxes/share-box.tsx')
  assert.match(box, /\{picking \|\| chosen \|\| busy \? <button className="button flat" disabled=\{busy \|\| !chosen \|\| queuedSome\} onClick=\{\(\) => \{ void submit\(\) \}\}/)
  assert.match(box, /: <button className="button flat" onClick=\{\(\) => \{ setSeveral\(true\); setPicking\(true\) \}\}>\{tr\('채팅 선택'\)\}<\/button>\}/)
})

// Review 12-25 16:33 (the table's answers): the reply goes first, as in 0.241.63, words typed or not.
test('EYES-12 Esc while answering takes the reply off first, the words typed kept: it does not close the chat', () => {
  assert.match(read('history/compose.tsx'), /if \(reply\.selection\) \{ void cancelReply\(\); return true \}\s*if \(forward\) \{ void cancelForward\(\); return true \}\s*return false\s*\}\)/)
})

test('EYES-13 a press on a member opens the profile now, so the owner\'s «내보내기» stands at the end of the row the mouse is on; it asks first', () => {
  const panel = read('info/info-panel.tsx'), css = read('styles/info.css')
  assert.match(panel, /<div key=\{member\.uid\} className="member-line">/)
  assert.match(panel, /<\/button>\s*\{removable\(member\) && <button type="button" className="member-remove" onClick=\{\(\) => \{ void removeMember\(member\) \}\}>\{tr\('내보내기'\)\}<\/button>\}<\/div>\)\}<\/div>/, 'a button beside the row\'s, not in it')
  assert.match(css, /\.member-remove \{[^}]*position: absolute;[^}]*opacity: 0/)
  assert.match(css, /\.member-line:hover \.member-remove, \.member-remove:focus-visible \{ opacity: 1/)
  assert.match(css, /\.member-line:has\(\.member-remove\):hover \.member-row \{ padding-right: /, 'the name does not run under it')
})

// S3 (reports/server/2026-12-25-user-eyes.md): a sign-in stopped at the password makes no session, so «활성 세션» showed nobody.
test('EYES-14 a sign-in that came as far as the password had the recovery code: its notice leads to changing that', () => {
  assert.equal(systemNoticeShortcut({ kind: 'passwordStage' }), 'recovery-code')
  assert.equal(systemNoticeShortcut({ kind: 'newLogin' }), 'sessions'); assert.equal(systemNoticeShortcut({ kind: 'backupCodeReset' }), 'sessions')
  assert.match(read('history/message.tsx'), /systemNoticeShortcut\(message\.notice\) === 'recovery-code' && <button type="button" className="bubble-notice-action" disabled=\{selecting\}\s*onClick=\{event => \{ event\.stopPropagation\(\); void changeBackupCode\(accountUid\) \}\}>\{tr\('복구 코드'\)\}<\/button>/)
})

test('EYES-15 a reel\'s own controls stand above the channel\'s name and words, not under them', () => {
  const viewer = read('channels/channel-media-viewer.tsx'), css = read('styles/info.css')
  assert.match(viewer, /<div className="media-viewer-post-over" ref=\{over\}>/)
  assert.match(viewer, /style\.setProperty\('--post-over', `\$\{[^`]*\}px`\)/, 'as high as the words are')
  assert.match(css, /\.media-viewer\[data-tall\]:not\(\.video-fill\) \.media-viewer-stage video:not\(:fullscreen\)::-webkit-media-controls-panel \{ transform: translateY\(calc\(-1 \* var\(--post-over, 0px\)\)\) \}/)
  assert.match(css, /\.media-viewer\[data-tall\]:not\(\.resting\):has\(\.media-viewer-stage > video\) \.media-viewer-post-over::after \{ opacity: 1 \}/, 'one shade under both while the bar is up')
})

// reports/marketing/2026-12-25-user-eyes-app-words.md 1-1 · 1-2 · 1-3 (review 12-25 16:49): the three apps say the same.
test('EYES-16 the words of the three apps: «계속 보관», «그 밖의 알림», «쓰다 만 글»; a message that is an event is «일정» in the notice and the pinned bar too', () => {
  const settings = read('settings/settings-box.tsx')
  assert.match(settings, /unit === 'never' \? tr\('계속 보관'\)/); assert.match(settings, /<div className="section-label">\{tr\('그 밖의 알림'\)\}<\/div>/)
  assert.doesNotMatch(settings, /tr\('[^']*모든 초안|tr\('초안을/, 'the list calls them «작성 중:»')
  assert.equal(messageLineLabel({ kind: 'event' }), '일정'); assert.equal(messageKindLabel('event'), '일정')
  try {
    setLanguage('en'); assert.deepEqual([tr('계속 보관'), tr('그 밖의 알림'), tr('쓰다 만 글 모두 지우기')], ['Forever', 'Other notifications', 'Delete all drafts'])
    setLanguage('ru'); assert.deepEqual([tr('계속 보관'), tr('그 밖의 알림'), tr('직접 바꾸기')], ['Всегда', 'Другие уведомления', 'Переключать вручную'])
    setLanguage('ja'); assert.deepEqual([tr('계속 보관'), tr('그 밖의 알림'), tr('쓰다 만 글 모두 지우기')], ['無期限', 'その他の通知', 'すべての下書きを削除'])
  } finally { setLanguage('ko') }
})

// S2 (the same table, §3): it said «누군가 …» and nothing to do; it comes to the person's own new device too.
test('EYES-17 a sign-in stopped at the password: what happened, and what to do, in four languages; no device known leaves no empty brackets', () => {
  const notice = { kind: 'passwordStage', deviceLabel: 'iPhone 15', country: 'KR', ip: '203.0.113.7' }, bare = { kind: 'passwordStage' }
  assert.equal(systemNoticeText(notice, ''), '이 계정에 로그인하려는 기기(iPhone 15 · KR · IP 203.0.113.7)에 2단계 인증 비밀번호를 물었어요. 본인이 아니면 설정 › 개인 계정 및 보안 › 복구 코드에서 새 코드를 만드세요. Apple·Google 계정을 연결했다면 그 계정의 비밀번호도 바꾸세요.')
  assert.match(systemNoticeText(bare, ''), /^이 계정에 로그인하려는 기기에 2단계 인증 비밀번호를 물었어요\. 본인이 아니면 /)
  try {
    setLanguage('en')
    assert.equal(systemNoticeText(notice, ''), "A device signing in to your account (iPhone 15 · KR · IP 203.0.113.7) was asked for your two-step verification password. If this wasn't you, make a new recovery code in Settings › Account & Security › Recovery code. If you've linked an Apple or Google account, change its password too.")
    assert.match(systemNoticeText(bare, ''), /^A device signing in to your account was asked for /)
    setLanguage('ru')
    assert.match(systemNoticeText(notice, ''), /^При входе в ваш аккаунт с другого устройства \(iPhone 15 · KR · IP 203\.0\.113\.7\) был запрошен пароль двухэтапной аутентификации\. .*Настройки › Аккаунт и безопасность › Код восстановления\. /)
    assert.match(systemNoticeText(bare, ''), /^При входе в ваш аккаунт с другого устройства был запрошен /)
    setLanguage('ja')
    assert.match(systemNoticeText(notice, ''), /^このアカウントにログインしようとした端末（iPhone 15 · KR · IP 203\.0\.113\.7）に、2段階認証のパスワードの入力を求めました。.*「設定」>「アカウントとセキュリティ」>「復旧コード」/)
    assert.match(systemNoticeText(bare, ''), /^このアカウントにログインしようとした端末に、/)
  } finally { setLanguage('ko') }
  // The way it names is where the button is.
  for (const [language, page, row] of [['en', 'Account & Security', 'Recovery code'], ['ru', 'Аккаунт и безопасность', 'Код восстановления'], ['ja', 'アカウントとセキュリティ', '復旧コード']] as const) {
    setLanguage(language); assert.deepEqual([tr('개인 계정 및 보안'), tr('복구 코드')], [page, row]) }
  setLanguage('ko')
})

test('EYES-18 a file sent says «압축하지 않고», never «as it is»: where it was made is already taken out of it', () => {
  const tables = ['en', 'ja', 'ru'].map(lang => JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>)
  for (const table of tables) { assert.ok(table['압축하지 않고 보냅니다']); assert.deepEqual(Object.keys(table).filter(key => key.includes('원본 그대로')), []) }
  assert.equal(tables[0]!['압축하지 않고 보냅니다'], 'Sends without compression')
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), /tr\('파일로 보내기'\)\}<\/strong><span>\{tr\('압축하지 않고 보냅니다'\)\}/)
  assert.match(readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8'), /tr\('Windows에서는 동영상을 줄이지 않고 보내요\. 50 MB 미만의 동영상을 보낼 수 있어요\.'\)/)
})

test('EYES-19 a long file name in the send box ends with its dots before the round mark that chooses it, not under it', () => {
  const css = read('styles/info.css'), number = (rule: RegExp): number => Number(css.match(rule)?.[1] ?? 0)
  const mark = number(/^\.send-files-check \{[^}]*right: (\d+)px/m) + number(/^\.send-files-check \{[^}]*width: (\d+)px/m)
  assert.equal(mark, 30); assert.ok(number(/^\.send-files-grid\.files \.send-files-item:has\(\.send-files-check\) \{ padding-right: (\d+)px \}/m) >= mark + 6)
})

test('EYES-20 the fields of «예약 전송», «일정 만들기» and «초대 링크» look as every other field of the app, not as the browser\'s own', () => {
  const css = read('styles/base.css'), rule = (end: RegExp): string => css.match(end)?.[1] ?? ''
  for (const selector of ['.text-input', '.group-invite-form input', '.group-invite-form select']) {
    assert.ok(rule(/([^}]*)\{\s*width: 100%; min-height: 44px; padding: 11px 14px;/).includes(selector), selector)
    assert.ok(rule(/([^}]*)\{ border-color: var\(--accent\) \}\n\.field \.counter/).includes(`${selector}:focus`), `${selector} says where one types`)
  }
  assert.equal(read('history/deferred-send.tsx').match(/className="text-input schedule-input" type="datetime-local"/g)?.length, 1)
  assert.equal(read('history/event-box.tsx').match(/className="text-input"/g)?.length, 2)
  assert.match(read('boxes/group-invite-box.tsx'), /className="group-invite-form"/)
})

test('EYES-21 «캐시 정리»: what a kind takes stands under its name and its button at the end of the row, not all in one run', () => {
  assert.match(read('settings/settings-box.tsx'), /className="settings-row cache-type-row">\s*<span className="settings-row-text"><span>\{names\[type\]\}<\/span><small>/)
  const css = read('styles/info.css')
  assert.match(css, /^\.cache-type-row \{ display: flex; align-items: center; justify-content: space-between; gap: 14px;/m)
  assert.match(css, /^\.settings-row-text \{ display: grid; gap: 2px; min-width: 0 \}/m)
  assert.match(css, /^\.settings-row-text small \{ color: var\(--text-weak\)/m)
})

test('EYES-22 an invite\'s picture has its letter in the middle, white and full size: the words\' look beside it is not the picture\'s', () => {
  const css = read('styles/info.css')
  for (const box of ['group-invite-preview', 'invite-creator']) {
    assert.match(css, new RegExp(`^\\.${box} > span:not\\(\\.avatar\\) \\{`, 'm')); assert.doesNotMatch(css, new RegExp(`^\\.${box} span \\{`, 'm'))
  }
  assert.match(read('ui/avatar.tsx'), /<span ref=\{ref\} className=\{`avatar\$\{/)
})

test('EYES-23 a long name, address or file name ends in dots in every list: it does not widen the list past its box, its end and its buttons out of sight', () => {
  // A grid that sets no column is as wide as its longest line, whatever that line was told to do with its end.
  const css = ['info', 'history'].map(file => read(`styles/${file}.css`)).join('\n')
  for (const list of ['forum-list', 'shared-media-list', 'common-groups', 'reaction-people', 'sticker-destinations'])
    assert.match(css, new RegExp(`^\\.${list} \\{ display: grid; grid-template-columns: minmax\\(0, 1fr\\)`, 'm'), list)
})

test('EYES-24 a note written in two paragraphs is read as two: «참고:» of the passcode, the second line of a report', () => {
  assert.match(read('styles/ui.css'), /^\.box-note \{[^}]*white-space: pre-line/m)
  assert.match(read('settings/passcode-boxes.tsx'), /className="box-note">\{tr\('\{0\}\\n\\n참고:/)
  assert.match(read('boxes/report-box.tsx'), /className="box-note">\{tr\('운영자가 24시간 안에 확인합니다\.\\n허위/)
})

test('EYES-25 the password of «2단계 인증» is written in a field with room beside it, as the words under it have', () => {
  const css = read('styles/info.css')
  assert.match(css, /^\.settings-list-box \.box-content \{ padding-inline: 0 \}/m)
  assert.match(css, /^\.settings-list-box \.field \{ margin: 8px 22px 0 \}/m)
  assert.match(css, /^\.settings-list-box \.intro-link \{ margin: 8px 16px 0 \}/m)
})

test('EYES-26 the letter in the picture over a QR code is white, as everywhere: the grey of the @ID beside it is not for the picture', () => {
  assert.match(read('styles/ui.css'), /^\.profile-share > span:not\(\.avatar\) \{[^}]*color: var\(--text-medium\)/m)
})

test('EYES-27 while messages are chosen, what they hold does not turn pale: a reaction, a link and a name are only not pressed', () => {
  const css = read('styles/history.css')
  assert.match(css, /^\.history-message\.selecting :is\(\.bubble-reactions button, \.bubble-link-card, \.bubble-forward, \.bubble-notice-action\):disabled \{ opacity: 1 \}/m)
  assert.ok(css.indexOf('.history-message.selecting :is(.bubble-reactions') > css.indexOf('.history-message.selecting {'))
})

test('EYES-28 a menu open when the app locks, or when another account comes in front, is not there again afterwards', () => {
  const window = read('window/main-window.tsx')
  assert.match(window, /useLayoutEffect\(\(\) => \{ if \(locked\) popupMenu\.close\(\) \}, \[locked\]\)/)
  assert.match(window, /useEffect\(\(\) => \(\) => popupMenu\.close\(\), \[accountUid\]\)/)
  assert.ok(window.indexOf('if (locked) popupMenu.close()') < window.indexOf('if (blocked) return'))
})

test('EYES-29 what a field asks for ends in dots where it does not fit, as a name does: «…님에게 답장» with a long name was cut in the middle of a letter', () => {
  assert.match(read('styles/base.css'), /^input:placeholder-shown \{ text-overflow: ellipsis \}/m)
})

test('EYES-30 a line of the settings page, which stands further in, is not used in a plain box, whose edge is already kept: the channel story\'s last line stood out of line with the rest', () => {
  assert.doesNotMatch(read('channels/channel-stories.tsx'), /className="settings-note"/)
  assert.match(read('channels/channel-stories.tsx'), /<p className="box-note">\{tr\('채널 스토리는 24시간 동안/)
})

test('EYES-31 «문제 보고» is a box of settings rows and keeps their edge: the report, the switch and the consent stood further in than its words, its link further out', () => {
  assert.match(read('settings/problem-report-box.tsx'), /<Box title=\{tr\('문제 보고'\)\} width=\{520\} className="settings-list-box" onClose=\{close\}/)
  assert.match(read('styles/info.css'), /^\.settings-list-box > \.box-content > \.box-text \{ padding-inline: 22px \}/m)
})

test('EYES-32 a hint under a field keeps its distance from it', () => {
  assert.match(read('styles/ui.css'), /^\.box:not\(\.settings-list-box\) :is\(\.field, \.event-field\) \+ \.box-note \{ margin-top: 8px \}/m)
})

test('EYES-33 no box puts settings rows, which bring their own edge, inside another one: «신고», «자동 잠금», «자동 회원 탈퇴» and «빠른 반응» stood 22 px further in than their words', () => {
  assert.match(read('boxes/report-box.tsx'), /<Box title=\{title\} width=\{420\} className="settings-list-box"/)
  assert.match(read('settings/passcode-boxes.tsx'), /<Box title=\{tr\('자동 잠금'\)\} width=\{320\} className="settings-list-box"/)
  assert.match(read('settings/settings-box.tsx'), /<Box title=\{tr\('자동 회원 탈퇴'\)\} width=\{380\} className="settings-list-box"/)
  // The rest — «빠른 반응», «로컬 암호», «파일 열기 확인», «사용자 차단», the rights of a member, «고화질» — by one rule.
  assert.match(read('styles/info.css'), /^\.box:not\(\.settings-list-box, \.channel-access-box, \.folder-box, \.auto-delete-box\) > \.box-content > :is\(\.settings-radio, \.settings-toggle\) \{ margin-inline: -22px \}/m)
  // Every box with radio rows is one of those that say where their edge is.
  for (const file of ['boxes/report-box.tsx', 'boxes/group-history-box.tsx', 'settings/passcode-boxes.tsx', 'settings/problem-report-box.tsx', 'channels/channel-access-box.tsx', 'settings/security-boxes.tsx'])
    for (const part of read(file).split(/^(?=(?:export )?function )/m)) if (part.includes('settings-radio') && part.includes('<Box ')) assert.match(part, /<Box [^\n]*className="(settings-list-box|channel-access-box)/, file)
})

test('EYES-34 a heading in a box that keeps its own edge stands in line with what it heads', () => {
  for (const [file, name] of [['info/forum-box.tsx', 'plain-headings'], ['settings/support-boxes.tsx', 'plain-headings'], ['settings/settings-box.tsx', 'plain-headings'], ['boxes/chat-background-box.tsx', 'plain-headings'], ['history/deferred-send.tsx', 'plain-headings']] as const)
    assert.match(read(file), new RegExp(`<Box [^\\n]*className="${name}"`), file)
  assert.match(read('styles/info.css'), /^:is\(\.plain-headings, \.folder-box, \.auto-delete-box, \.group-invite-box, \.invite-box\) \.section-label \{ padding-inline: 0 \}/m)
})
