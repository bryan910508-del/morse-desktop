// Carried from the line after March (tests of 73e049e73).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-78 F7: in a group with topics a system line (joined, left, renamed …) showed under every topic. iOS files it as any message
// — by its categoryId, the general topic without one — so it shows under the general topic and «모두» only
// (MorseChatDisplayedEntriesResolver.swift:680-681,700-713 isMessage(inTopic:)); tdesktop keeps a group's service lines in General.
test('G78-F7 a system line shows under its own topic, the general one without one', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /if \(forum && !inCategory\(raw, forum, forumSelected\)\) return null/)
  const values = readFileSync('src/main/network/firestore-values.ts', 'utf8')
  assert.match(values, /categoryId: encrypted \? undefined : stringField\(f, 'categoryId', 160\) \|\| undefined,/)
})
