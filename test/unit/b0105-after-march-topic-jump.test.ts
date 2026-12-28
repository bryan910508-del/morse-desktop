// Carried from the line after March (tests of 612c1ac06).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-78 F7: in a group with topics a system line (joined, left, renamed …) showed under every topic. iOS files it as any message
// — by its categoryId, the general topic without one — so it shows under the general topic and «모두» only
// (MorseChatDisplayedEntriesResolver.swift:680-681,700-713 isMessage(inTopic:)); tdesktop keeps a group's service lines in General.

// P2 gaps-78 F1: with one topic chosen, going to a message of another — a notice, a reply's quote, the corner's «새 반응», a search
// result — left the tab as it was, so the message was never drawn and nothing moved. tdesktop opens the message's topic
// (notifications_manager.cpp:1346,1403-1404 showTopic). Now the chat turns to the message's topic (to «모두» when that topic is
// gone) and goes on to the message there.

test('G78-F1 going to a message of another topic turns to that topic', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /if \(index >= 0\) \{ if \('distance' in target\) scrollToPlace\(index, target\.distance\); else virtual\.scrollToIndex\(index, \{ align: target\.align \}\) \}\n\s+else if \('align' in target && target\.align === 'center' && turnToTopicOf\(target\.key\)\) return\n\s+pendingScroll\.current = null/)
  assert.match(widget, /const turnToTopicOf = \(messageId: string\): boolean => \{\n\s+if \(!forum \|\| !forumSelected\) return false\n\s+const hidden = current\.current\.messages\.find\(message => message\.id === messageId\)\n\s+if \(!hidden \|\| inCategory\(hidden, forum, forumSelected\)\) return false\n\s+const topic = hidden\.categoryId \?\? forum\.generalId\n\s+topicTurn\.current\.ask\(messageId, \(\) => window\.morse\.setChatFlags\(accountUid, chatId, \{ category: forum\.categories\.some\(category => category\.id === topic\) \? topic : null \}\)/)
})
