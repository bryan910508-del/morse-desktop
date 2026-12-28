import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as highlight from '../../src/shared/search-highlight'
import * as idle from '../../src/renderer/src/media/viewer-idle'

// P2 gaps-11 next three (reports/desktop/2026-12-05-p2-gaps-11.md #10 · #11 · #17, «정함(권장)») @42f8a36d4:
// #10 the viewer's bar and arrows fade once the mouse rests 1.1 s, not while a menu is open or a button held
//     (OverlayWidget::activateControls · hideControls, media_view_overlay_widget.cpp:3184-3218; media_view.style:279 1100).
// #11 a search result shows the words found (history_view_compose_search.cpp:152-168).
// #17 a queued message opened in the scheduled list shows its whole text and copies it (history_view_context_menu.cpp:1883).
test('G11B-1 the words found are marked in a result, any case, each word', () => {
  const parts = (highlight as unknown as Record<string, unknown>).highlightParts as ((text: string, query: string) => { text: string; match: boolean }[]) | undefined
  assert.equal(typeof parts, 'function', 'shared/search-highlight.ts highlightParts')
  assert.deepEqual(parts!('Hello World', 'world'), [{ text: 'Hello ', match: false }, { text: 'World', match: true }])
  assert.deepEqual(parts!('김밥 먹자 김밥', '김밥'), [{ text: '김밥', match: true }, { text: ' 먹자 ', match: false }, { text: '김밥', match: true }])
  assert.deepEqual(parts!('a.b', '  '), [{ text: 'a.b', match: false }])
  assert.deepEqual(parts!('price $5 (now)', '$5 (now'), [{ text: 'price ', match: false }, { text: '$5', match: true }, { text: ' ', match: false }, { text: '(now', match: true }, { text: ')', match: false }])
  const search = readFileSync('src/renderer/src/history/chat-search.tsx', 'utf8')
  assert.match(search, /\{highlightParts\(hit\.snippet, value\.query\)\.map\(\(part, at\) => part\.match \? <mark key=\{at\}>\{part\.text\}<\/mark> : part\.text\)\}/)
})

test('G11B-2 the viewer\'s controls rest after 1.1 s, not while a menu is open or a button held', () => {
  const mod = idle as unknown as Record<string, unknown>
  assert.equal(mod.controlsRestMs, 1100)
  const rests = mod.controlsMayRest as ((state: { menuOpen: boolean; pressed: boolean }) => boolean) | undefined
  assert.equal(typeof rests, 'function', 'media/viewer-idle.ts controlsMayRest')
  assert.equal(rests!({ menuOpen: false, pressed: false }), true)
  assert.equal(rests!({ menuOpen: true, pressed: false }), false)
  assert.equal(rests!({ menuOpen: false, pressed: true }), false)
  for (const file of ['src/renderer/src/media/media-viewer.tsx', 'src/renderer/src/channels/channel-media-viewer.tsx']) {
    const source = readFileSync(file, 'utf8')
    assert.match(source, /const resting = useControlsRest\(root, /, file)
    assert.match(source, /className=\{`media-viewer\$\{viewerWindow\.fullScreen \? ' full' : ''\}\$\{filled \? ' video-fill' : ''\}\$\{resting \? ' resting' : ''\}`\}/, file)
  }
  assert.match(readFileSync('src/renderer/src/styles/info.css', 'utf8'), /\.media-viewer\.resting \.media-viewer-top, \.media-viewer\.resting \.media-viewer-nav, \.media-viewer\.resting \.media-viewer-rotate \{ opacity: 0 \}/)
})

test('G11B-3 a queued message opened shows its whole text and copies it — not in a protected room', () => {
  const deferred = readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8')
  assert.match(deferred, /copyAllowed: \(\) => dialogById\(desktop\.value, chatId\)\?\.contentProtected !== true/)
  assert.match(deferred, /\{open && item\.text && !item\.media && !item\.voice && <p className="deferred-row-text selectable">\{deferredWords\(item\)\}<\/p>\}/)
  assert.match(deferred, /\{item\.text && !item\.media && !item\.voice && actions\.copyAllowed\?\.\(\) && <button type="button" className="button flat" disabled=\{busy\} onClick=\{\(\) => controller\.toast\(copyText\(deferredWords\(item\)\) \? tr\('텍스트를 복사했습니다\.'\) : tr\('복사하지 못했습니다\.'\)\)\}>\{tr\('텍스트 복사'\)\}<\/button>\}/)
})
