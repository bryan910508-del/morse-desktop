import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { defaultQuickReaction, doubleClickIntent, quickReactionValue } from '../../src/shared/reaction-settings'
import { quickFirstStrip } from '../../src/renderer/src/history/recent-reactions'
import { defaultPreferences } from '../../src/shared/model'
import { preferencePatch } from '../../src/shared/validation'

// D12 (review 12-03 12:1x, contracts/quick-reaction.md — decided: quick reaction shared by the account, 👍 when none;
// Desktop's double click answers by default): tdesktop DoubleClickQuickAction { Reply (default), React, None }
// (history/view/history_view_quick_action.h) and the account's favorite reaction (messages.setDefaultReaction, synced
// across devices) — here users/{uid}/private/chatSettings.quickReaction, which the owner writes (no server change).
test('Q-1 the quick reaction as stored: 1–32 characters, else none chosen (#925: then the one left last, ❤️ first)', () => {
  assert.equal(defaultQuickReaction, '❤️')
  assert.equal(quickReactionValue('❤️'), '❤️')
  assert.equal(quickReactionValue(undefined), null)
  assert.equal(quickReactionValue(''), null)
  assert.equal(quickReactionValue('x'.repeat(33)), null)
  assert.equal(quickReactionValue(7), null)
})

test('Q-2 the double click: reply by default; react only where a reaction can go, else nothing', () => {
  assert.equal(defaultPreferences.doubleClickAction, 'reply')
  assert.deepEqual(preferencePatch({ doubleClickAction: 'react' }), { doubleClickAction: 'react' })
  assert.throws(() => preferencePatch({ doubleClickAction: 'forward' }))
  assert.equal(doubleClickIntent('reply', false), 'reply')
  assert.equal(doubleClickIntent('react', true), 'react')
  assert.equal(doubleClickIntent('react', false), 'none')
  assert.equal(doubleClickIntent('none', true), 'none')
})

test('Q-3 the reaction strip starts with the quick reaction, once', () => {
  const strip = quickFirstStrip('🔥', ['😂', '🔥', '👍'])
  assert.equal(strip[0], '🔥')
  assert.equal(strip.filter(emoji => emoji === '🔥').length, 1)
  assert.equal(strip[1], '😂')
})

test('Q-4 wired: one field written, read with the default, the IPC, the double click and the settings rows', () => {
  const rpc = readFileSync('src/main/network/firestore-rpc.ts', 'utf8')
  assert.match(rpc, /fields: emoji === null \? \{\} : \{ quickReaction: \{ stringValue: emoji \} \} \},\n\s+updateMask: \{ fieldPaths: \['quickReaction'\] \}/)
  const tools = readFileSync('src/main/api/account-tools.ts', 'utf8')
  assert.match(tools, /quickReactionValue\(doc\?\.fields\?\.quickReaction\?\.stringValue\)/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('set-quick-reaction', \(uid, emoji\) => \{\n\s+if \(screenLocked\)/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /doubleClickIntent\(doubleClickAction\.current, canMutate\(message, dialogRef\.current\)\)/)
  assert.match(widget, /quickFirstStrip\(currentQuickReaction\(accountUid\), readRecentReactions\(accountUid\)\)/)
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /name="double-click"/)
  assert.match(settings, /label=\{tr\('빠른 반응'\)\}/)
})
