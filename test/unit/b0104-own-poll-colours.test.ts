import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// One's own poll stands on the accent's blue in the classic look: its small words, the shares, the bars and «투표하기» are written in the weak text's grey and in
// the accent itself, so they were grey on blue and blue on blue. On that bubble they are white, as the time beside them is; a picture theme's bubble has its own.
test('one\'s own poll is readable on the blue bubble: white words and bars, another\'s and a picture theme\'s as before', () => {
  const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
  assert.match(css, /\.history-widget:not\(\[data-chat-picture\]\) \.history-message\.own \.attachment-card \{ --text-weak: rgb\(255 255 255 \/ \.78\); --accent: #fff; --good: #[0-9a-f]{6} \}/)
  // What is written in those three: nothing of a card names a colour of its own.
  for (const rule of ['.poll-card-kind {', '.poll-card-option-votes {', '.poll-card-total {', '.attachment-card-text small {']) assert.match(css.slice(css.indexOf(rule)).split('}')[0]!, /color: var\(--text-weak\)/, rule)
  // The share is written as the answer is; what stands on the card's white is the bubble's blue.
  assert.match(css, /\.poll-card-option-percent \{[^}]*color: inherit/); assert.match(css, /\.history-message\.own \.poll-card \{ --poll-ink: var\(--bubble-blue\) \}/)
  assert.match(css, /\.poll-card-bar-fill \{[^}]*background: var\(--accent\)/); assert.match(css, /\.poll-card-vote \{[^}]*color: var\(--accent\)/)
  // The same white as the time in that bubble.
  assert.match(css, /\.history-message\.own \.bubble-meta \{ color: rgb\(255 255 255 \/ \.78\) \}/)
})
