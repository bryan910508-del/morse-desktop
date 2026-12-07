import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Release security pass 12-01 P3 (checklist 8/9, review 21:2x ③): until users/{uid}/settings/notify was read once, reaction
// notices used the defaults (who reacted and to what words shown) — a phone set to «보낸 사람 숨김» or «nobody» was not yet
// known, and the watch's error was dropped. Until the account's own choice is read, a notice says only that a reaction came
// (reactionNoticeText with shown false: «Morse / 새 반응»). The settings page keeps showing what it showed.
test('P-3 before the settings are read once, a reaction notice names no one and quotes nothing', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /private reactionSettingsRead = false/)
  assert.match(session, /reactions: this\.reactionSettingsRead \? this\.reactionSettings : \{ \.\.\.this\.reactionSettings, showSender: false \}/)
  assert.match(session, /snapshot: rows => \{ this\.reactionSettings = reactionSettingsOf\(rows\.get\(name\)\); this\.reactionSettingsRead = true \}/)
})
