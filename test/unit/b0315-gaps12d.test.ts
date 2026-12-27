import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-12 #12 (reports/desktop/2026-12-05-p2-gaps-12.md, overnight «더») @42f8a36d4: fingers over any info panel go back or close it
// (Info::ContentWidget swipe, info_content_widget.cpp:596-614) — the chat's and the person's do (B58), the channel's did not.
test('G12D-1 the channel info panel closes on the same swipe as the chat and person panels', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-info-panel.tsx', 'utf8')
  assert.match(panel, /import \{ SwipeBack, useSwipeBack \} from '\.\.\/history\/use-swipe'/)
  assert.match(panel, /const panel = useRef<HTMLElement>\(null\), swipe = useSwipeBack\(panel, \(\) => controller\.setRight\(null\)\)/)
  assert.match(readFileSync('src/renderer/src/history/use-swipe.tsx', 'utf8'), /export function useSwipeBack\([^\n]*\n\s*return useSwipe\(target, \{ enabled: \(\) => true, resolve: direction => direction === 'right-to-left' \? 'back' : null, finish: back \}\)/)
  assert.match(panel, /<section ref=\{panel\} className="side-panel" aria-label=\{tr\('채널 정보'\)\}>\n\s*<SwipeBack frames=\{swipe\} \/>/)
})
