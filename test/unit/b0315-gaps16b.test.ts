import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-16 ★5 (reports/desktop/2026-12-06-p2-gaps-16.md, overnight) @42f8a36d4: a file going up says how much has gone, as one coming
// down does — «1.2 MB / 3.4 MB» (history_view_document.cpp:1665-1666 → history_view_file.cpp:83-84 FormatDownloadText). Without a
// known size it says «업로드 중» as before.
test('G16B-1 an uploading file row shows the bytes sent and the whole', () => {
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /local\?: \{ progress: number \| null; going: boolean; bytes\?: \{ loaded: number; total: number \}; (?:upload\?: LocalOutgoing\['progress'\]; )?cancel\?\(\): void \}/)
  assert.match(message, /local\.going \? local\.bytes \? `\$\{bytes\(local\.bytes\.loaded\)\} \/ \$\{bytes\(local\.bytes\.total\)\}` : (?:part\.size \? `[^`]*` : )?tr\('업로드 중'\)/)
  assert.match(message, /bytes: local\.progress && local\.progress\.total > 0 \? \{ loaded: Math\.min\(local\.progress\.loaded, local\.progress\.total\), total: local\.progress\.total \} : undefined/)
})
