import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { initials } from '../../src/renderer/src/app/format'
import { cutWhole, nameInLine } from '../../src/shared/cut-whole'
import { noticeAccountName } from '../../src/shared/notification-account'
import { reactionNoticeText } from '../../src/main/messaging/reaction-notifications'
import { cleanNotice, noticeText } from '../../src/main/messaging/notifications'
import { far, farNames } from '../harness/extreme'

// #1096: names of 128 letters, of emoji only, written from right to left; large counts; long addresses.
const read = (file: string): string => readFileSync(join(process.cwd(), 'src/renderer/src', file), 'utf8')

test('the letter in a circle without a picture is a whole one', () => {
  assert.equal(initials('👨‍👩‍👧‍👦 가족'), '👨‍👩‍👧‍👦')
  assert.equal(initials('🇰🇷한국'), '🇰🇷')
  assert.equal(initials('정민'.normalize('NFD')).normalize('NFC'), '정')
  assert.equal(initials(' morse'), 'M')
  assert.equal(initials('  '), '?')
  for (const file of ['channels/channel-cover.tsx', 'channels/channel-section.tsx', 'history/entity-panel.tsx']) assert.doesNotMatch(read(file), /\{[\w.]*(name|title)\.slice\(0, 1\)\}/, file)
})

test('a notification is cut between characters, never inside one', () => {
  for (const [value, max] of [['가'.repeat(79) + '😀끝', 80], ['a'.repeat(78) + '🇰🇷', 80], [farNames.emoji, 20]] as const) {
    const cut = cleanNotice(value, max)
    assert.ok(cut.length <= max && value.startsWith(cut) && cut.isWellFormed(), cut)
  }
  assert.equal(cleanNotice('가'.repeat(79) + '😀끝', 80), '가'.repeat(79))
  assert.equal(cleanNotice('짧은\n이름', 80), '짧은 이름')
  assert.equal(cutWhole('가'.repeat(300), 240).length, 240)
  assert.equal(cutWhole('e' + '\u0301'.repeat(300), 80).length, 80, 'one endless letter still says something')
  assert.equal(noticeAccountName({ userId: 'x', displayName: 'a'.repeat(49) + '👨‍👩‍👧‍👦' }), 'a'.repeat(49))
})

test('a long name in a notification leaves room for the words', () => {
  const text = (senderName: string, forwarded = 1): string => noticeText({ kind: 'text', text: '내일 봐요', senderName } as never, { fields: {} } as never, '방', 'preview', forwarded).body
  assert.equal(text('가'.repeat(40)), `${'가'.repeat(40)}: 내일 봐요`)
  assert.equal(text(farNames.word), `${farNames.word.slice(0, 40)}…: 내일 봐요`)
  assert.equal(text(farNames.word, 3), `${farNames.word.slice(0, 40)}…: 전달된 메시지 3개`)
  assert.equal(text(''), '내일 봐요')
  assert.match(reactionNoticeText('방', farNames.long, '👍', '내일 봐요', 'preview').body, /…님이 👍 반응: “내일 봐요”$/)
  assert.ok(nameInLine(farNames.emoji.repeat(3)).isWellFormed())
  assert.equal(nameInLine(`${'a'.repeat(39)} bcd`), `${'a'.repeat(39)}…`)
})

test('a long name stays in its place and a right-to-left one keeps its beginning', () => {
  const base = read('styles/base.css'), window = read('styles/window.css'), history = read('styles/history.css'), channels = read('styles/channels.css')
  assert.match(base, /\.ellipsis:is\(strong, strong > \*, \.dialog-row-name,[^{]*\{ unicode-bidi: plaintext; text-align: -webkit-match-parent \}/)
  assert.match(/^body \{[^}]*\}/m.exec(base)![0], /overflow-wrap: break-word/)
  assert.match(read('styles/ui.css'), /\.toast, \.popup-menu button\[role=menuitem\], \.service-pill \{ overflow-wrap: anywhere \}/)
  assert.match(window, /\.main-menu-account \{ display: grid; grid-template-columns: minmax\(0, 1fr\)/)
  assert.doesNotMatch(/\.bubble-quote strong \{[^}]*\}/.exec(history)![0], /display: *flex/)
  assert.match(history, /\.bubble-quote strong svg \{ vertical-align: -2px \}/) // a story's reply has a camera before the name
  assert.match(channels, /\.channel-cards \{ display: grid; grid-template-columns: minmax\(0, 1fr\)/)
  assert.match(channels, /\.channel-pinned-post \{ display: grid; grid-template-columns: minmax\(0, 1fr\)/)
})

test('the set itself: 128 letters, and nothing but names and counts changes', () => {
  assert.equal(farNames.word.length, 128)
  assert.deepEqual(far({ id: 'a', title: '모스', unreadCount: 3, media: { name: '파일' } }, 'word'), { id: 'a', title: farNames.word, unreadCount: 12_345, media: { name: '파일' } })
})
