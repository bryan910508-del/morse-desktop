import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-18 ★9 (reports/desktop/2026-12-06-p2-gaps-18.md) @42f8a36d4: a drop or a paste of many photos is taken whole — tdesktop
// keeps the first album's items and processes the rest after (storage_media_prepare.cpp:404-410). Morse's -56 (P2 gaps-11 #18) let main
// and the window take a hundred, but the preload still refused past ten: eleven photos dropped or pasted failed with
// «첨부 목록을 확인해 주세요.». The bridge's bound is main's.
test('G18A-1 the preload takes a drop and a paste up to main\'s hundred', () => {
  const preload = readFileSync('src/preload/index.ts', 'utf8'), main = readFileSync('src/main/index.ts', 'utf8')
  const drop = preload.slice(preload.indexOf('dropAttachments:'), preload.indexOf('pasteAttachments:'))
  const paste = preload.slice(preload.indexOf('pasteAttachments:'), preload.indexOf('pasteAttachments:') + 400)
  assert.match(drop, /files\.length > maxPhotoSelection\)/)
  assert.match(paste, /files\.length > maxPhotoSelection\)/)
  // A channel post's own drop takes a post's ten (#609).
  assert.doesNotMatch(preload.replace(/addChannelPostMedia: [\s\S]*?\n  \},\n/, ''), /length > maxAlbumPhotos/)
  assert.match(main, /paths\.length > maxPhotoSelection/)
  assert.match(main, /items\.length > maxPhotoSelection\)/)
})
