import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inviteLinkHours, inviteShareText } from '../../src/shared/account-tools'
import { setLanguage } from '../../src/shared/i18n'

// Backlog #109 (marketing G3, review 11-29 12:5x; reports/marketing/2026-11-29-invite-flow.md §4): the invite went as its
// address alone, so whoever got it saw a strange «talky» link with nothing said. Telegram shares one line that says what
// it is with the link (Telegram-Android strings.xml:1888 InviteText2 «Hey, I'm using Telegram to chat. Join me! Download
// it here: %1$s», shared as text — InviteContactsActivity.java:482-486). The link's own page offers the downloads, and
// Android is not out yet, so the line asks to add the sender and promises no download. The same three lines go to iOS
// and Android (the report gives them).
const url = 'https://talky-a38c3.web.app/i/AbCdEfGhIjKlMnOp'

test('an invite is one line about Morse with the link, in the app\'s language', () => {
  try {
    setLanguage('ko')
    assert.equal(inviteShareText({ url }), `Morse에서 같이 대화해요! 이 링크로 저를 친구로 추가해 주세요 (24시간 안에 한 번 쓸 수 있어요): ${url}`)
    setLanguage('en')
    assert.equal(inviteShareText({ url }), `Let's chat on Morse! Add me as a friend with this link (it works once, within 24 hours): ${url}`)
    setLanguage('ru')
    assert.equal(inviteShareText({ url }), `Давай общаться в Morse! Добавь меня в друзья по этой ссылке (она работает один раз в течение 24 часов): ${url}`)
  } finally { setLanguage('ko') }
})

test('the invite box copies that line and says so; the link itself stays shown to select', () => {
  const box = readFileSync('src/renderer/src/boxes/invite-box.tsx', 'utf8')
  assert.match(box, /copyText\(inviteShareText\(link\)\) \? tr\('초대 글을 복사했습니다\.'\) : tr\('초대 글을 복사하지 못했습니다\.'\)/)
  assert.match(box, /<Copy size=\{16\} \/>\{tr\('초대 글 복사'\)\}/)
  assert.doesNotMatch(box, /copyText\(link\.url\)/)
  assert.match(box, /<span className="selectable ellipsis">\{link\.url\}<\/span>/)
})

// Review 11-29 16:4x: the line says how long the link lasts and that it works once — what Desktop asks for (account-tools
// createInviteLink { oneTime: true, expiresInHours: inviteLinkHours }) and the server's own default (talky-invite-link.js:43-44).
test('the line\'s hours are the hours Desktop asks the link for', () => {
  assert.equal(inviteLinkHours, 24)
  const tools = readFileSync('src/main/api/account-tools.ts', 'utf8')
  assert.match(tools, /this\.call\('createInviteLink', \{ oneTime: true, expiresInHours: inviteLinkHours \}\)/)
})

// Review 11-29 17:3x: the three apps say it alike (Android 0522e356) — the note before the link, the link last, so a
// receiving app does not take the bracket into the address.
test('the link ends the line', () => {
  for (const lang of ['ko', 'en', 'ru'] as const) {
    setLanguage(lang)
    try { assert.ok(inviteShareText({ url }).endsWith(`: ${url}`), lang) } finally { setLanguage('ko') }
  }
})
