import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { linkShownAt, shownLink } from '../../src/shared/link-shown'

// P2 gaps-20 #14 (reports/desktop/2026-12-06-p2-gaps-20.md) @42f8a36d4: right after the app starts «업데이트 중…» blinked for a moment
// (and a window drawn while not yet connected showed it at once). tdesktop shows a connecting state only once it has lasted a second
// (kConnectingStateDelay) and never in the first three seconds of the app (kIgnoreStartConnectingFor,
// window/window_connecting_widget.cpp:30-31 · :340-350). The moment it began is the app's, so a window opened later shows it at once.
test('G20D-1 a connecting state shows after a second of it, and not in the app\'s first three seconds', () => {
  assert.equal(linkShownAt(100), 3000, 'the start\'s three seconds')
  assert.equal(linkShownAt(5000), 6000, 'a second after it began')
  assert.equal(shownLink('connecting', 100, 2999), 'ready')
  assert.equal(shownLink('connecting', 100, 3000), 'connecting')
  assert.equal(shownLink('updating', 5000, 5999), 'ready')
  assert.equal(shownLink('updating', 5000, 6000), 'updating')
  assert.equal(shownLink('waiting-network', 5000, 6000), 'waiting-network')
  assert.equal(shownLink('ready', null, 9000), 'ready', 'connected is shown at once')
})

test('G20D-2 the hook reads one app-wide start of the state, from the app\'s own clock', () => {
  const hook = readFileSync('src/renderer/src/app/connection.ts', 'utf8')
  assert.match(hook, /const shown = shownLink\(link, notReadySince, performance\.now\(\)\)/)
  assert.match(hook, /desktop\.subscribe\(\(\) => \{/)
  assert.doesNotMatch(hook, /useState<LinkState>\(link\)/)
})
