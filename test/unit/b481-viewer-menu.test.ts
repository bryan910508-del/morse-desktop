import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #481 (12-21, reports/desktop/2026-12-21-481-media-viewer-menu.md): the user found no «Finder에서 보기» in the media viewer —
// Morse's viewer had no right-click menu at all. tdesktop's OverlayWidget::fillContextMenuActions
// (media_view_overlay_widget.cpp:2249) gives, for a chat's media, in this order: 메시지로 이동 (:2323-2327), Finder/폴더에서 보기 for
// a file on disk and never for a photo (:2358-2369), 복사 / 프레임 복사 (:2416-2424), 전달 (:2461-2467), 삭제 (:2541-2568),
// 다른 이름으로 저장… (:2569-2576). The words are the app's own (the files tab's «폴더에서 보기», e8fdbe04).
const load = () => import('../../src/renderer/src/media/viewer-menu') as Promise<{ viewerMenu(state: object): string[] }>
const base = { confirmed: true, presentation: 'video', ready: true, copyProtected: false, forwardable: true, removable: true, fileHere: false }

test('#481 a video\'s menu in tdesktop\'s order, with «폴더에서 보기» once it is here', async () => {
  const { viewerMenu } = await load()
  assert.deepEqual(viewerMenu(base), ['대화에서 보기', '폴더에서 보기', '프레임 복사', '전달', '삭제', '다른 이름으로 저장…'])
})

test('#481 a photo has no «폴더에서 보기» (tdesktop shows it for a document only); a copy-protected room has no copy, folder or save', async () => {
  const { viewerMenu } = await load()
  assert.deepEqual(viewerMenu({ ...base, presentation: 'image' }), ['대화에서 보기', '복사', '전달', '삭제', '다른 이름으로 저장…'])
  assert.deepEqual(viewerMenu({ ...base, copyProtected: true, forwardable: false }), ['대화에서 보기', '삭제'])
  assert.deepEqual(viewerMenu({ ...base, presentation: 'file', ready: false, fileHere: true }), ['대화에서 보기', '폴더에서 보기', '전달', '삭제', '다른 이름으로 저장…'])
  assert.deepEqual(viewerMenu({ ...base, ready: false, confirmed: false, removable: false, forwardable: false }), [])
})

test('#481 wired: the viewer opens it on a right-click, with the chat\'s own delete passed in from the room', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /onContextMenu=/)
  assert.match(viewer, /popupMenu\.open\(/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /showMediaViewer\([^\n]*\n\s+\{ removable: item => removableMessage\(item\), remove: item => \{ void removeMessages\(\[item\]\) \} \}\)/)
})
