import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// 0.241.54 release review #1 (reports/desktop/2026-11-21-release-review-0241-54.md): a chat or inquiry video streams only
// under the received-media cap, as a channel post's (channel-post-media.ts `ranged.total <= maxBytes`) and a story's
// (channel-stories.ts `ranged.total < max`) do. Over it, the whole download answers as in 0.241.53 — «첨부 크기가 Desktop의
// 200 MB 미만 제한을 벗어납니다» (download-media.ts `over: length >= maxBytes`) — instead of a stream whose finish() holds the
// whole object in main's memory at once (ranged-video.ts Buffer.concat(parts, this.total)).
test('a chat or inquiry video streams only under the 200 MB cap; over it the whole download refuses as before', () => {
  const session = readFileSync('src/main/media/media-session.ts', 'utf8')
  assert.match(session, /streams = await ranged\.start\(\) === 'stream' && ranged\.total < maxReceivedMediaBytes/)
  assert.match(session, /import \{[^}]*maxReceivedMediaBytes[^}]*\} from '\.\.\/\.\.\/shared\/media-limits'/)
  const download = readFileSync('src/main/media/download-media.ts', 'utf8')
  assert.match(download, /over: length => length >= maxBytes/)
})
