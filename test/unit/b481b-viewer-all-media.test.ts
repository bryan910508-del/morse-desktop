import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #481 (the user 12-21 08:42; review 12-22 23:0x «다음 둘» ①): the one item of tdesktop's viewer menu Desktop still left out —
// «모든 사진 보기» / «모든 파일 보기», last, after «다른 이름으로 저장» (media_view_overlay_widget.cpp:2578-2582,
// computeOverviewType: the chat's shared media of the kind shown). It closes the viewer and opens that chat's shared media
// on that tab. Offered for a chat that has an info panel; «0:09에서 공유» stays out (no link to a moment here).
const load = () => import('../../src/renderer/src/media/viewer-menu') as Promise<{ viewerMenu(state: object): string[] }>
const base = { confirmed: true, presentation: 'video', ready: true, copyProtected: false, forwardable: true, removable: true, fileHere: false }

test('the last item opens all of the chat\'s photos or files, as tdesktop names them', async () => {
  const { viewerMenu } = await load()
  assert.equal(viewerMenu({ ...base, overview: true }).at(-1), '모든 사진 보기')
  assert.equal(viewerMenu({ ...base, presentation: 'image', overview: true }).at(-1), '모든 사진 보기')
  assert.equal(viewerMenu({ ...base, presentation: 'file', overview: true }).at(-1), '모든 파일 보기')
  assert.equal(viewerMenu({ ...base, copyProtected: true, overview: true }).at(-1), '모든 사진 보기', 'a protected chat still lists its media')
  assert.equal(viewerMenu({ ...base, overview: false }).includes('모든 사진 보기'), false, 'no info panel, no item')
  assert.equal(viewerMenu(base).includes('모든 사진 보기'), false)
})

test('it closes the viewer and opens the chat\'s shared media on that tab', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  const ui = readFileSync('src/renderer/src/app/ui.ts', 'utf8')
  assert.match(ui, /openSharedMedia\(chatId: string, filter: SharedMediaFilter\): void \{ set\(\{ right: 'info', sharedMediaAsk: \{ chatId, filter, n: \+\+sharedMediaAsks \} \}\) \}/)
  const info = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8'), /export function SharedMedia\(\{ accountUid, chatId, initialFilter = 'media' \}: \{ accountUid: string; chatId: string; initialFilter\?: SharedMediaFilter \}\) \{\n(?:\s+const copyProtected = [^\n]*\n)?\s+const \[filter, setFilter\] = useState<SharedMediaFilter>\(initialFilter\)/)
})

// Review 12-22 23:5x ⑧: before the viewer has its file (ready is null) a file's menu said «모든 사진 보기» and opened the
// media tab; and asking again for the tab already shown (after moving to «링크» inside it) changed nothing. The kind is the
// message's until the viewer knows it, and each ask opens the shared media anew on its tab.
test('a file not opened yet still offers «모든 파일 보기», and each ask opens its tab anew', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /const shownAs = presentation \?\? \(message\.kind === 'file' \? 'file' : null\)/)
  assert.match(viewer, /label: viewerMenuLabel\(item, shownAs\)/)
  assert.match(viewer, /all: \(\) => \{ close\(\); controller\.openSharedMedia\(chatId, shownAs === 'file' \? 'files' : 'media'\) \}/)
  const info = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(info, /<SharedMedia key=\{`\$\{mediaFilter\}:\$\{mediaAsk\}`\} accountUid=\{accountUid\} chatId=\{dialog\.id\} initialFilter=\{mediaFilter\} \/>/)
  assert.match(info, /if \(ask && ask\.chatId === chatId\) \{ setMedia\(true\); setMediaFilter\(ask\.filter\); setMediaAsk\(ask\.n\); controller\.takeSharedMediaAsk\(ask\.n\) \}/)
})
