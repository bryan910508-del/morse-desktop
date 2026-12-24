import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #511: the viewer's menu (#481) opened with a right-click only; tdesktop's viewer has a «…» for the same menu
// (_moreNav, media_view_overlay_widget.cpp:1821-1823 · :8949).
test('#511: the viewer has a «…» that opens the right-click menu under itself, by the mouse or the keyboard', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  const button = /<button className="media-viewer-button" aria-label=\{tr\('더 보기', \[\], 'menu'\)\}[^]*?<\/button>/.exec(viewer)?.[0] ?? ''
  assert.match(button, /aria-haspopup="menu"/); assert.match(button, /<EllipsisVertical size=\{20\} \/>/)
  assert.match(button, /onClick=\{event => showMenu\(pointFor\(null, event\.currentTarget\)\)\}/)
  assert.match(viewer, /onContextMenu=\{event => \{ event\.preventDefault\(\); showMenu\(pointFor\(event\)\) \}\}/, 'one menu for both')
  assert.equal(viewer.match(/popupMenu\.open\(/g)?.length, 1)
  assert.ok(viewer.indexOf(button) < viewer.indexOf("aria-label={tr('닫기')} onClick={close}"), 'before «닫기»')
})
