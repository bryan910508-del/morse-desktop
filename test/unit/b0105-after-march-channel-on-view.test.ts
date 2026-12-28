// Carried from the line after March (tests of ee84dc5f2).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// N4 (gaps-82 N4): a new post's notification showed while its channel screen was open and read — «보는 중» was only the
// discussion chat being selected. tdesktop skips the notification of the history on screen (history.cpp:1701-1705). Now a post
// card of a discussion chat is «보는 중» too while that chat's channel screen is open (its posts handle) and the window reads.
test('D86b-N4 no post notification for the channel screen on view', () => {
  assert.match(readFileSync('src/main/accounts/channel-posts.ts', 'utf8'), /get openChannelId\(\): string \| null \{ return this\.value\?\.channelId \?\? null \}/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /channelOnView: \(chatId: string\) => events\.canRead\(\) && this\.channelScreenOf\(chatId\)/)
  assert.match(readFileSync('src/main/messaging/notifications.ts', 'utf8'), /if \(suppressForeground && \(this\.host\.foreground\(chatId\) \|\| \(channelPost && this\.host\.channelOnView\?\.\(chatId\) === true\)\)\) return 'foreground'/)
  assert.match(session, /private channelScreenOf\(chatId: string\): boolean \{\n\s+const summary = this\.index\.get\(chatId\)\?\.summary\n\s+return Boolean\(summary\?\.discussion && summary\.channelId && this\.channels\.posts\.openChannelId === summary\.channelId\)/)
})
