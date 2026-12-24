import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Rejoin review 12-23 (reports/review/2026-12-23-desktop-rejoin-review.md): where one side of the 1-21 rejoin did not know
// the other's new shape. Source pins — the account session is not built in the unit suite.
const session = readFileSync('src/main/accounts/session.ts', 'utf8')
const method = (name: string): string => { const at = session.indexOf(`  ${name}`); assert.ok(at >= 0, name); return session.slice(at, session.indexOf('\n  }\n', at)) }

test('F1 «삭제» on a photo read past the window: main reads it once more, as a forward of it, and deletes only that', () => {
  const mutate = method('async mutateMessage(chatId: string')
  assert.match(mutate, /\?\?\s+\(request\.kind === 'delete' \? await this\.pastWindowMessage\(chatId, request\.messageId, request\.version\) : null\)/)
  // After the read, the room must still be the open one; the history is taken then.
  assert.match(mutate, /if \(!message \|\| this\.closed \|\| this\.selected\?\.dialog\.summary\.id !== chatId\) throw/)
  const past = method('private async pastWindowMessage(')
  assert.match(past, /!await media\.hold\(messageId, version\)/)
  assert.match(past, /media\.forwardable\(messageId, version\)/)
  assert.match(past, /canApplyAction\(\{ kind: 'delete' \}, message, dialog\)/)
  assert.match(past, /this\.locked/)
})

test('F2 a photo the room\'s media list holds opens from it: the viewer does not read it again nor listen to it alone', () => {
  const open = method('async openMedia(chatId: string')
  assert.match(open, /!\(this\.roomMedia\?\.dialog\.summary\.id === chatId && this\.roomMedia\.mediaResource\(request\)\)/)
})

test('F3 the filled video lets go when the viewer goes to another message or post, not only another index', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8'), channel = readFileSync('src/renderer/src/channels/channel-media-viewer.tsx', 'utf8')
  assert.match(viewer, /useEffect\(\(\) => setVideoFilled\(false\), \[shown\.message\.id, index\]\)/)
  assert.match(channel, /useEffect\(\(\) => setVideoFilled\(false\), \[post\.id, index\]\)/)
  for (const file of [viewer, channel]) assert.doesNotMatch(file, /setVideoFilled\(false\), \[index\]\)/)
})

test('W1 the window leaving the account stops its videos read ahead and lets go of their hold', () => {
  assert.match(method('leaveWindow(): void'), /this\.videosAhead\.clear\(\); this\.videosAhead\.hold\(false\)/)
})

test('W2 the next channel video is read ahead from either storage bucket (#399 pathIn)', () => {
  const media = readFileSync('src/main/accounts/channel-post-media.ts', 'utf8')
  assert.match(media, /if \(!pathIn\(path\)\.startsWith\('channel_videos\/'\) \|\| this\.prefetching\?\.path === path/)
})
