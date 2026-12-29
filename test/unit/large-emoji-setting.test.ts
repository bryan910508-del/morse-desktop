import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'

// P2 gaps-5 (review 11-28 17:4x night 3): a message of emoji alone is always drawn large with no bubble. tdesktop keeps
// that behind «Use large emoji» in its chat settings (settings_chat.cpp:1452-1458), on by default (core_settings.h:1130);
// off, such a message is an ordinary text bubble (history_view_element.cpp:1749-1757 isolated emoji only while largeEmoji).

test('an app preference, on by default', () => {
  assert.equal(defaultPreferences.largeEmoji, true)
  assert.deepEqual(preferencePatch({ largeEmoji: false }), { largeEmoji: false })
  assert.throws(() => preferencePatch({ largeEmoji: 1 }))
})

test('the switch sits in chat settings; off, an emoji-only message is a text bubble', () => {
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /<Toggle label=\{tr\('큰 이모지'\)\} detail=\{tr\('이모지만 쓴 메시지를 크게 보여 줍니다'\)\} checked=\{preferences\.largeEmoji\} onChange=\{value => update\(\{ largeEmoji: value \}\)\} \/>/)
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /const largeEmoji = useDesktop\(snapshot => snapshot\?\.preferences\.largeEmoji \?\? true\)/)
  assert.match(message, /const emojiBody = plainText && !memo && !note && largeEmoji \? emojiOnlyBody\(message\.text\) : null/)
})
