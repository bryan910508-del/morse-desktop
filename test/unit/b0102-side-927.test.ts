import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { unreadCounterText } from '../../src/renderer/src/app/format'

// #927 (the user, 12-25: «기기마다 다르면 안 된다»): what the two phones were made to do alike, done here as well. The table is
// reports/desktop/2026-12-25-927-desktop-side.md; C1–C24 are the rows of reports/ios/2026-12-25-927-c-table.md.
const source = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')

test('#927 C11: ↓ says how many are unread in full, in a chat and in an inquiry room (tdesktop jump_down_button.cpp:49-57)', () => {
  assert.deepEqual([0, 7, 99, 100, 1234].map(unreadCounterText), ['', '7', '99', '100', '1234'])
  for (const path of ['history/history-widget.tsx', 'channels/channel-inquiry-panel.tsx']) {
    const down = source(path).split('\n').filter(line => line.includes('<ArrowDown size={22} />'))
    assert.equal(down.length, 1, path)
    assert.match(down[0]!, /<span>\{unreadCounterText\([^)]*\)\}<\/span>/, path)
    assert.doesNotMatch(source(path), /99\+/, path)
  }
})

test('#927 C14: a person\'s words about themselves and a group\'s description open their links and are copied by the right button', async () => {
  const { AboutText, aboutMenuRows } = await import('../../src/renderer/src/info/about-text')
  const drawn = renderToStaticMarkup(createElement(AboutText, { accountUid: 'me', text: '집 https://example.com 그리고 a@example.com' }))
  assert.match(drawn, /<a class="bubble-link"[^>]*data-link="https:\/\/example\.com"/); assert.match(drawn, /data-email=""/)
  assert.equal(renderToStaticMarkup(createElement(AboutText, { accountUid: 'me', text: '링크 없음' })), '링크 없음')
  // tdesktop info_profile_actions.cpp:1484-1525: the link's own copy first, on a link, then the words'.
  const labels = (rows: ReturnType<typeof aboutMenuRows>): string[] => rows.map(row => row.label)
  assert.deepEqual(labels(aboutMenuRows('글', null)), ['텍스트 복사'])
  assert.deepEqual(labels(aboutMenuRows('글', { url: 'https://example.com', email: false })), ['링크 복사', '텍스트 복사'])
  assert.deepEqual(labels(aboutMenuRows('글', { url: 'mailto:a@example.com', email: true })), ['이메일 복사', '텍스트 복사'])
  const info = source('info/info-panel.tsx')
  assert.match(info, /profile\.visibility === 'visible' && profile\.bio && <InfoRow [^\n]*value=\{<AboutText accountUid=\{accountUid\} text=\{profile\.bio\} \/>\}[^\n]*onMenu=\{aboutMenu\(profile\.bio\)\}/)
  assert.match(info, /<InfoRow [^\n]*value=\{<AboutText accountUid=\{accountUid\} text=\{current\.groupAnnouncement\} \/>\}[^\n]*onMenu=\{aboutMenu\(current\.groupAnnouncement\)\}/)
  assert.match(source('channels/channel-info-panel.tsx'), /onMenu=\{channelContentProtected\(ready\.type\) \? undefined : aboutMenu\(ready\.description\)\}/, 'not in a channel whose words are not copied')
  assert.match(source('channels/channel-section.tsx'), /<ChannelAbout key=\{channelId\} accountUid=\{accountUid\} text=\{ready\.description\} \/>/)
  assert.match(source('channels/channel-about.tsx'), /<LinkedText accountUid=\{accountUid\} text=\{text\} \/>/, 'the channel\'s own page as well')
})

test('#927 C9: a press on a voice message beside its button plays it, and in the player the waveform still seeks (tdesktop history_view_document.cpp:1494-1520 · :1584-1595)', async () => {
  const { voiceBodyPlays } = await import('../../src/renderer/src/history/voice-seek')
  assert.equal(voiceBodyPlays({ available: true, seekable: false, loading: false }), true, 'not in the player: it is opened, as by the button')
  assert.equal(voiceBodyPlays({ available: true, seekable: true, loading: false }), false, 'in the player: the press is a place in it')
  assert.equal(voiceBodyPlays({ available: false, seekable: false, loading: false }), false)
  assert.equal(voiceBodyPlays({ available: true, seekable: false, loading: true }), false, 'one on its way is not asked for twice')
  const player = source('history/message.tsx').split('export function VoicePlayer(')[1]!.split('\n}\n')[0]!
  assert.match(player, /<span className="voice-message-body" onClick=\{\(\) => \{ if \(voiceBodyPlays\(\{ available: Boolean\(message\.attachments\?\.\[0\]\?\.available\), seekable, loading: state === 'loading' \}\)\) toggle\(\) \}\}>/)
  // A second press is the player's too, not the bubble's reply (no quick action over a link, history_inner_widget.cpp:2803).
  assert.match(player, /<div className=\{`voice-message\$\{own \? ' own' : ''\}`\} onDoubleClick=\{event => event\.stopPropagation\(\)\}>/)
  assert.match(source('styles/history.css'), /\.voice-message-body \{[^}]*cursor: pointer/)
})

test('#927 C4: back is the story\'s left third, on is the rest', () => {
  const css = source('styles/stories.css')
  assert.match(css, /\.story-tap\.previous \{ left: 0; width: 33% \}/)
  assert.match(css, /\.story-tap\.next \{ right: 0; width: 67% \}/)
})

test('#927 C7: past a channel\'s last story the next channel of the strip follows, and back before its first the one before', async () => {
  const { channelStoryStep } = await import('../../src/renderer/src/channels/channel-stories')
  const has = (id: string): boolean => id !== 'gone'
  const order = ['a', 'gone', 'b', 'c']
  assert.deepEqual([0, 2, 3].map(at => channelStoryStep(order, at, 1, has)), [2, 3, null], 'a channel with no story now is stepped over; after the last the viewer closes')
  assert.deepEqual([3, 2, 0].map(at => channelStoryStep(order, at, -1, has)), [2, 0, null])
  const file = source('channels/channel-stories.tsx')
  assert.match(file, /const next = \(\): void => \{ if \(index \+ 1 < ids\.length\) \{ setIndex\(index \+ 1\); setDuration\(null\) \} else onEnd\(\) \}/)
  assert.match(file, /const previous = \(\): void => \{ if \(index > 0\) \{ setIndex\(index - 1\); setDuration\(null\) \} else if \(onStart\) onStart\(\); else setReplay\(replay \+ 1\) \}/)
  assert.match(file, /<ChannelStoryViewer key=\{stop\.channel\.id\} /, 'the next channel\'s viewer begins anew')
  assert.match(file, /useEffect\(\(\) => \{ root\.current\?\.focus\(\) \}, \[\]\)/, 'and takes the arrow keys over')
  assert.match(source('channels/channel-home.tsx'), /<ChannelStoryRing accountUid=\{accountUid\} channel=\{channel\} owned=\{channel\.owned\} size=\{52\} order=\{strip\} /)
})

test('#927 C22: a wrong answer to a quiz rolls its bubble (tdesktop history_view_poll.cpp:2976-3000 · :4441-4465)', async () => {
  const { quizAnswerWrong, wrongAnswerRoll, wrongAnswerRollMs } = await import('../../src/shared/poll-results')
  assert.deepEqual([0, 1, 2].map(index => quizAnswerWrong({ quiz: true, correctOption: 1 }, index)), [true, false, true])
  assert.equal(quizAnswerWrong({ quiz: true, correctOption: null }, 0), false, 'a quiz whose answer is not known says nothing')
  assert.equal(quizAnswerWrong({ quiz: false, correctOption: 1 }, 0), false)
  assert.equal(wrongAnswerRollMs, 400)
  assert.deepEqual(wrongAnswerRoll().map(frame => frame.transform), ['rotate(0deg) scale(1)', 'rotate(-3deg) scale(0.9925)', 'rotate(0deg) scale(0.985)', 'rotate(3deg) scale(0.9775)', 'rotate(0deg) scale(0.97)',
    'rotate(-3deg) scale(0.9775)', 'rotate(0deg) scale(0.985)', 'rotate(3deg) scale(0.9925)', 'rotate(0deg) scale(1)'])
  const cards = source('history/attachment-cards.tsx')
  assert.match(cards, /onClick=\{event => \{ event\.stopPropagation\(\); if \(!busy && quizAnswerWrong\(poll, index\)\) rollBubble\(event\.currentTarget\); choose\(index\) \}\}/, 'only the answer pressed here')
  assert.match(cards, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches \|\| effectivePowerSaving\('reduceMessageAnimations'\)\) return/)
})

test('#927 C20: leaving a picture or a video with something changed asks first, once, and nothing goes on «취소»', async () => {
  const { DiscardQuestion, sameList } = await import('../../src/renderer/src/media/discard-changes')
  const one = {}, two = {}
  assert.deepEqual([sameList([one], [one]), sameList([one], [one, two]), sameList([one, two], [one, one]), sameList([], [])], [true, false, false, true], 'a stroke drawn and taken back is no change')
  const asked: ((yes: boolean) => void)[] = [], left: string[] = []
  const question = new DiscardQuestion(() => new Promise(resolve => { asked.push(resolve) }))
  await question.leave(false, () => left.push('unchanged'))
  assert.deepEqual([left, asked.length], [['unchanged'], 0], 'nothing changed: it closes at once')
  const first = question.leave(true, () => left.push('no'))
  assert.equal(question.asking, true)
  await question.leave(true, () => left.push('twice'))
  assert.equal(asked.length, 1, 'one question at a time')
  asked[0]!(false); await first
  assert.deepEqual([left, question.asking], [['unchanged'], false])
  const second = question.leave(true, () => left.push('yes'))
  asked[1]!(true); await second
  assert.deepEqual(left, ['unchanged', 'yes'])
  for (const path of ['media/photo-editor.tsx', 'media/video-editor.tsx']) {
    const editor = source(path)
    // Escape and «취소» are one way out, and while it asks Escape is the question's (LayerHost, 100 under this editor's 140).
    assert.match(editor, /useShortcut\(140, command => \{\n    if \(command !== 'back' \|\| question\.current\.asking\) return false\n    if \(!saving\) leave\(\)\n    return true\n  \}\)/, path)
    assert.match(editor, /disabled=\{saving\} onClick=\{leave\}>\{tr\('취소'\)\}<\/button>/, path)
  }
  assert.match(source('media/photo-editor.tsx'), /if \(mode === 'paint'\) void question\.current\.leave\(!sameList\(strokes, paintEntry\), \(\) => leavePaint\(false\)\)\n    else void question\.current\.leave\(changed, close\)/, 'the drawing alone goes from the drawing, what was drawn before stays')
  assert.match(source('media/video-editor.tsx'), /if \(drawing\) void question\.current\.leave\(!sameList\(strokes, entry\), \(\) => stopDrawing\(false\)\)\n    else void question\.current\.leave\(changed, close\)/)
  const { setLanguage, tr } = await import('../../src/shared/i18n')
  try {
    const said = (['ko', 'en', 'ru', 'ja'] as const).map(lang => { setLanguage(lang); return [tr('변경 사항을 버릴까요?'), tr('버리기', [], 'changes')] })
    assert.deepEqual(said, [['변경 사항을 버릴까요?', '버리기'], ['Discard changes?', 'Discard'], ['Сбросить изменения?', 'Сбросить'], ['変更を破棄しますか？', '破棄']], 'the phones\' words (Android markup_discard_title · markup_discard)')
  } finally { setLanguage('ko') }
})

test('#927 B8: every reaction\'s panel has the emoji search (tdesktop history_view_reactions_selector.cpp:1286 · :1424)', () => {
  const panel = source('history/history-widget.tsx').split('function ReactionPanel(')[1]!.split('\n}\n')[0]!
  assert.match(panel, /const search = useEmojiSearch\(\(\) => \{\}\)/)
  assert.match(panel, /<EmojiSearchField search=\{search\} \/>/)
  assert.match(panel, /search\.results \? search\.results\.length \? search\.results\.map\(emoji => button\(emoji, `found-\$\{emoji\}`\)\) : <div className="entity-emoji-label entity-emoji-empty">\{tr\('이모지를 찾지 못했어요'\)\}<\/div>/, 'what is found is left as a reaction by the same button')
  // The panel's sides are .entity-emoji's 8px, which the field's own margins take back (seen in the renderer harness 12-25); it keeps its height while few are found.
  const css = source('styles/history.css')
  assert.match(css, /\n\.reaction-panel \{ width: 304px; height: min\(360px, 70vh\); align-content: start \}/)
  // Escape empties the search first; the menu (200) closes at the next.
  assert.match(panel, /useShortcut\(201, command => command === 'back' && search\.clear\(\)\)/)
  assert.match(source('ui/popup-menu.tsx'), /if \(!\['ArrowDown', 'ArrowUp', 'Home', 'End'\]\.includes\(event\.key\) \|\| !element\.current \|\| \(event\.target as Element\)\.tagName === 'INPUT'\) return/, 'the keys of the field are the field\'s')
})

test('#927 the message menu stands in the phones\' order, in a chat and in an inquiry room', async () => {
  const { messageMenu, messageMenuOrder } = await import('../../src/shared/message-menu-order')
  // two-phones-1225.md §7 · reports/android/2026-12-25-927-order.md §4: 스티커 즐겨찾기 · 답장 · 복사 · 번역 · 다른 언어로 번역 · 텍스트 변환 · 저장 · 편집 · 투표 취소 · 고정 · 투표 닫기 · 전달 · 신고 · 삭제 · 선택.
  assert.deepEqual(messageMenuOrder.filter(row => !['copyChosen', 'cancelDownload', 'showInFolder', 'copyFileName', 'copyImage', 'selectUpTo'].includes(row)),
    ['favourite', 'reply', 'copy', 'translate', 'translateOther', 'transcribe', 'save', 'edit', 'takeBackVote', 'pin', 'closePoll', 'forward', 'report', 'delete', 'select'])
  assert.deepEqual(messageMenu<string>({ select: '선택', delete: '삭제', reply: '답장', pin: null, copy: '복사' }), ['답장', '복사', '삭제', '선택'])
  // Every row a menu makes has its place in the order, and is written once.
  for (const [path, from] of [['history/history-widget.tsx', 'const rows: MessageMenuRows<MenuEntry> = {'], ['channels/channel-inquiry-panel.tsx', 'const rows: MessageMenuRows<MenuEntry> = {']] as const) {
    const text = source(path), body = text.split(from)
    assert.equal(body.length, 2, path)
    const keys = [...body[1]!.split('\n      }\n')[0]!.split('\n    }\n')[0]!.matchAll(/^ {6,8}([a-zA-Z]+): /gm)].map(match => match[1]!)
    assert.ok(keys.length >= 9 && keys.every(key => (messageMenuOrder as readonly string[]).includes(key)) && new Set(keys).size === keys.length, `${path}: ${keys.join(' ')}`)
    assert.match(text, /\.\.\.messageMenu\(rows\)/, path)
  }
})

const inOrder = (text: string, words: readonly string[]): void => {
  const at = words.map(word => text.indexOf(word))
  assert.ok(at.every(place => place >= 0), `all there: ${words.filter((_, index) => at[index]! < 0).join(' | ')}`)
  assert.deepEqual([...at].sort((a, b) => a - b), at, words.join(' → '))
}
test('#927 a post\'s and a comment\'s menu stand in the phones\' order', () => {
  // reports/android/2026-12-25-927-order.md §4: 복사 · 수정 · 고정 · 삭제 · 구독 취소 · 신고; §7: 복사 · 답장 · 삭제 · 신고.
  const post = source('channels/channel-section.tsx').split('function openPostMenu(')[1]!.split('popupMenu.open(point, [')[1]!.split('\n    ])\n')[0]!
  inOrder(post, ["tr('텍스트 복사')", "tr('전달')", "tr('링크 복사')", "tr('수정')", "tr('고정')", "tr('고정 해제')", "tr('구독자에게만 공개')", "tr('삭제')", '...postSafetyItems('])
  const comment = source('channels/channel-comments-panel.tsx').split('const openMenu = ')[1]!.split('\n    ])\n')[0]!
  inOrder(comment, ["tr('텍스트 복사')", "tr('답글')", "tr('삭제')", "tr('신고')"])
})
test('#927 the settings stand in the phones\' order: privacy and security, notifications', () => {
  const box = source('settings/settings-box.tsx')
  const page = box.split("{page === 'privacy' && <>")[1]!.split("{page === 'data' &&")[0]!
// #1004: the order of contracts/1004-privacy-screen.md; the file row and the story switch are this app's own.
  inOrder(page, ["tr('차단된 사용자')", "tr('앱 잠금')", '<TwoStepEntry', "tr('복구 코드')", "tr('활성 세션')", "tr('파일 열기 확인')", '<NewChatTimerEntry', "tr('새로 시작하는 대화의 메시지를 정한 시간이 지나면 지워요.')", "tr('개인정보')", '<PrivacyRows',
    "tr('스토리 몰래 보기')", "tr('누가 내 정보를 보고, 나에게 연락하고, 나를 그룹에 넣을 수 있는지 정해요.')", "tr('내 데이터')", "tr('내 데이터 다운로드')", '<AutoDeleteEntry', "tr('회원 탈퇴')"])
  const rows = box.split('function PrivacyRows(')[1]!.split('  return <>')[1]!.split('\n}\n')[0]!
  inOrder(rows, ['"Morse ID"', "tr('마지막 접속 시간')", "tr('프로필 사진')", "tr('전달된 메시지', [], 'privacy')", "tr('메시지')", "tr('그룹 초대')"])
  const notices = box.split("{page === 'notifications' && <>")[1]!
  inOrder(notices, ["tr('알림 받기')", "tr('앱 사용 중')", "tr('앱 아이콘 배지')", "tr('그 밖의 알림')"])
})

test('#927 C15: a service line has a menu too — its words, and «삭제» for oneself where a message has it', async () => {
  // tdesktop shows the same menu on a service message, «Delete» in it (HistoryItem::canDelete, history_item.cpp:3546-3570 @be80088b6);
  // Android since 973b7fc66 (#230).
  const view = source('history/message.tsx')
  const menu = view.indexOf('const openMenu = '), line = view.indexOf('if (message.system) return <div className="history-service"')
  assert.ok(menu > 0 && line > menu, 'the line is drawn once the menu is there for it')
  assert.match(view, /if \(message\.system\) return <div className="history-service" data-message-id=\{message\.id\} onContextMenu=\{selecting \? undefined : openMenu\}>/)
  const widget = source('history/history-widget.tsx')
  assert.match(widget, /const readers = owner && !message\.system && readByShown\(/, 'nobody «read» a service line')
  const { deletionChoices } = await import('../../src/shared/message-deletion')
  const line1 = (room: Partial<Parameters<typeof deletionChoices>[0]>): unknown => deletionChoices({ kind: 'direct', saved: false, ...room } as Parameters<typeof deletionChoices>[0], false, false)
  assert.deepEqual(line1({}), { everyone: false, me: true })
  assert.deepEqual(line1({ kind: 'group' }), { everyone: false, me: true })
  assert.deepEqual(line1({ kind: 'group', discussion: true } as never), { everyone: false, me: false }, 'a discussion room keeps its lines')
  assert.deepEqual(line1({ saved: true }), { everyone: false, me: false })
})

test('#927 A17: the player\'s bar says whose voice it is and when, one\'s own as «나»', async () => {
  // tdesktop FormatVoiceName, ui/text/format_song_document_name.cpp:48-88 @be80088b6; the phones (Android ec08ab5b6).
  const { playbackFrom } = await import('../../src/renderer/src/history/voice-queue')
  const message = (over: object): never => ({ id: 'm', senderId: 'peer', senderName: '상대', position: { seconds: 1000, nanoseconds: 0, id: 'm' }, ...over }) as never
  assert.deepEqual(playbackFrom(message({}), 'me', '방'), { name: '상대', at: 1000000 })
  assert.equal(playbackFrom(message({ senderId: 'me' }), 'me', '방').name, '나')
  assert.equal(playbackFrom(message({ senderId: 'me', forward: { fromName: '원래 사람', date: null, hidden: false } }), 'me', '방').name, '나', 'what I passed on is mine here')
  assert.equal(playbackFrom(message({ forward: { fromName: '원래 사람', date: null, hidden: false } }), 'me', '방').name, '원래 사람')
  assert.equal(playbackFrom(message({ senderName: undefined }), 'me', '방').name, '방', 'a chat of two without the name kept')
  const bar = source('history/playback-bar.tsx')
  assert.match(bar, /onClick=\{focus\}>\{playback\.from\?\.name \? <>\{playback\.from\.name\}<small>\{savedFromTime\(playback\.from\.at\)\}<\/small><\/> : playback\.kind === 'voice' \? tr\('음성 메시지'\) : tr\('📹 영상 메시지'\)\}<\/button>/)
  assert.match(bar, /kind: 'voice', element, blob, from: playbackFrom\(message, accountUid, roomName\(chatId\)\),/)
  assert.match(source('history/round-video.tsx'), /kind: 'round', element, from: playbackFrom\(message, accountUid, roomName\(chatId\)\) \}\)/)
})
