import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { menuTranslatable, translationText } from '../../src/shared/translation'

// Contract caption-translate (검토 11-21 21:1x): a photo's or a video's caption is translated as a text is — tdesktop offers
// «Translate» on a media message's originalText, its caption (history_view_context_menu.cpp:1901-1920 @42f8a36d4), TA on
// getMessageTextToTranslate (ChatActivity.java:31869-31874). The words come from the caption (imageCaption /
// videoCaption — what the server's textOf reads, morse-translation.js:90-102), never from `text`, which on a photo is a
// local key or an address. The rooms and the rules stay the text's (B356).
const photo = (fields: Record<string, unknown>) => ({ kind: 'image', text: 'chat_media/c1/m1.jpg', ...fields })

test('1 a photo with a caption → its caption', () => {
  assert.equal(translationText(photo({ caption: 'Good morning' }), 'direct'), 'Good morning')
  assert.equal(menuTranslatable(photo({ caption: 'Good morning' }), 'direct'), true)
})
test('2 a photo with no caption → nothing', () => {
  assert.equal(translationText(photo({ caption: '' }), 'direct'), '')
  assert.equal(menuTranslatable(photo({ caption: '' }), 'direct'), false)
})
test('3 a video → its videoCaption (the caption a video message carries)', () => {
  assert.equal(translationText({ kind: 'video', text: 'chat_videos/c1/m2.mp4', caption: 'Доброе утро' }, 'group'), 'Доброе утро')
  assert.equal(menuTranslatable({ kind: 'video', text: '', caption: 'Доброе утро' }, 'group'), true)
})
test('4 a photo whose only words are its text (a local key or an address) → nothing', () => {
  assert.equal(translationText(photo({}), 'direct'), '')
  assert.equal(menuTranslatable(photo({}), 'direct'), false)
  assert.equal(menuTranslatable({ kind: 'image', text: 'Hello there', caption: '' }, 'direct'), false, '`text` is never the source')
})
test('5 an encrypted message, a service line or a secret chat → nothing', () => {
  assert.equal(menuTranslatable(photo({ caption: 'Hi', encrypted: true }), 'direct'), false)
  assert.equal(menuTranslatable(photo({ caption: 'Hi', system: true }), 'group'), false)
  assert.equal(menuTranslatable(photo({ caption: 'Hi' }), 'secret'), false)
  assert.equal(translationText(photo({ caption: 'Hi', encrypted: true }), 'direct'), '')
})
test('6 a caption of spaces or zero-width characters only → nothing (the bubble shows no caption either)', () => {
  assert.equal(menuTranslatable(photo({ caption: '   \n ' }), 'direct'), false)
  assert.equal(menuTranslatable(photo({ caption: ' ​⁠﻿ ' }), 'direct'), false)
})
test('7 a text message → as before', () => {
  assert.equal(translationText({ kind: 'text', text: 'Hello' }, 'direct'), 'Hello')
  assert.equal(menuTranslatable({ kind: 'text', text: 'Hello' }, 'direct'), true)
  assert.equal(menuTranslatable({ kind: 'text', text: '   ' }, 'direct'), false)
  assert.equal(menuTranslatable({ kind: 'text', text: 'Hello' }, 'secret'), false)
  assert.equal(menuTranslatable({ kind: 'text', text: 'Hello', system: true }, 'direct'), false)
})
test('a file, a voice, a sticker or a poll is not added, whatever it carries', () => {
  for (const kind of ['file', 'voice', 'sticker', 'poll', 'location', 'event', 'channelPost'])
    assert.equal(menuTranslatable({ kind, text: 'words', caption: 'words' }, 'direct'), false, kind)
})

test('the account, the window and the bubble take the words from the one rule', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const source = session.slice(session.indexOf('  translationSource(chatId: string, messageId: string): string {'), session.indexOf('  selectReply(chatId: string'))
  assert.equal((source.match(/translationText\(/g) ?? []).length, 2, 'the inquiry room and the chat')
  assert.doesNotMatch(source, /return (item|message)\.text/)
  // An inquiry room's item carries its caption as its text (channel-inquiries.ts inquiryMediaCaption), as its screen shows it.
  // Review 11-21 23:0x #2: the window's own mapping (inquiryChatMessage gives the caption as the item's text).
  assert.match(source, /const shown = item \? inquiryChatMessage\(item, room\.roomId\) : null/)
  const window = readFileSync('src/renderer/src/app/translations.ts', 'utf8')
  assert.doesNotMatch(window, /message\.text/, 'what was translated is kept by the words the rule names')
  const bubble = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(bubble, /translation\.source === translationText\(message\)/)
  assert.match(bubble, /media && blankCaption \? '' : translated \?\? caption/)
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  const auto = history.slice(history.indexOf('const translatableOnScreen'), history.indexOf('// B-menu-now'))
  assert.match(auto, /!entry\.own && menuTranslatable\(entry\.message, dialogRef\.current\?\.kind\)/, '«전체번역» takes captions too')
  assert.match(auto, /useTextsTurn\(translatableOnScreen\)/); assert.match(window, /messages\.flatMap\(message => \[message\.id, translationText\(message\)\]\)/)
})
