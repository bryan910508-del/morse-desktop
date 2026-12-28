// Carried from the line after March (tests of ac5b67ba).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// gaps-87 Y3: a quote of a poll said «투표» only; Telegram's reply names the poll by its question (reply.cpp:442-444 → the item's
// preview, «📊 question»), iOS quotes the question (MorseChatBubbleLayoutShared.swift:579). Now «투표 · question», as a file's quote.
test('D86c-Y3 a poll\'s quote carries its question', () => {
  assert.match(readFileSync('src/main/accounts/reply-context.ts', 'utf8'), /const detail = message\.kind === 'file' \? message\.attachments\?\.\[0\]\?\.name : message\.kind === 'poll' \? message\.poll\?\.question : message\.caption/)
})
