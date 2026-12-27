import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-12 ★3 (reports/desktop/2026-12-05-p2-gaps-12.md, overnight §Desktop 3) @42f8a36d4: the shared media list reads older items as
// its end comes into view (ListWidget::checkPreload on scroll, info_media_list_widget.cpp:1150-1154 → Provider::checkPreload,
// info_media_provider.cpp:213-245) — no button to press. Here a mark at the list's end asks more() while it shows; it is watched
// again after each page, so a short page that leaves it in view reads the next one too.
test('G12C-1 the end of the shared media list reads more when it shows; the button is gone', () => {
  const media = readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8')
  assert.doesNotMatch(media, /tr\('더 오래된 항목 보기'\)/)
  assert.match(media, /const end = useRef<HTMLDivElement>\(null\), reading = value\?\.status === 'ready' && value\.hasMore && !value\.limited/)
  assert.match(media, /const observer = new IntersectionObserver\(entries => \{ if \(entries\.some\(entry => entry\.isIntersecting\)\) void more\(\) \}\)/)
  assert.match(media, /\}, \[reading, value\?\.revision\]\)/)
  assert.match(media, /\{reading && <div ref=\{end\} className="shared-media-end" aria-hidden="true" \/>\}/)
})
