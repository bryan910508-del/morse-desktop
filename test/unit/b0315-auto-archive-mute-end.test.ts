import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Bundle 0315 security pass P3 (reports/desktop/2026-12-03-0315-bundle-security.md; #172): when a timed mute of an
// auto-archived chat ended, the watch applied {muted} alone and the session took the missing mark as «not auto-archived»
// — the «보관 풀기 · 차단» bar went back to the ordinary one. The mark goes with that patch too (tdesktop keeps
// PeerBarSetting::AutoArchived until the person acts, history_view_contact_status.cpp:809-810).
test('M-1 the mute ending keeps the server\'s auto-archive mark', () => {
  const watch = readFileSync('src/main/accounts/dialog-preference-watch.ts', 'utf8')
  assert.match(watch, /this\.apply\(preference\.chatId, \{ muted: preference\.muted, \.\.\.\(preference\.silent \? \{ silent: true \} : \{\}\), \.\.\.\(autoArchivedPreference\(preference\) \? \{ autoArchived: true \} : \{\}\) \}\)/)
})
