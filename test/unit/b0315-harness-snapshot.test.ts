import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// The renderer harness (test/harness, `vite --config test/harness/vite.config.ts`) is how a screen is looked at without an account
// or a server — the ja overflow pass of 12-04 used it. Its fake snapshot had fallen 40 fields behind the 3월 DesktopSnapshot, so
// the window opened on «画面を読み込めませんでした» (channel-operations.ts read snapshot.channelOperations.filter of undefined) and
// the stories row's storyBar answered undefined. Every field the type requires is in the fake snapshot, so the harness opens.
const model = readFileSync('src/shared/model.ts', 'utf8')
const mock = readFileSync('test/harness/mock-bridge.ts', 'utf8')

test('HR-1 the harness snapshot carries every field DesktopSnapshot requires, and storyBar answers', () => {
  const start = model.indexOf('export interface DesktopSnapshot'), end = model.indexOf('\n}\n', start)
  const required = [...model.slice(start, end).matchAll(/^\s+(?:readonly\s+)?(\w+):\s*[^\n]+$/gm)].map(match => match[1]!)
  assert.ok(required.length > 40, 'read the type')
  const snapshot = mock.slice(mock.indexOf('function snapshot(): unknown {'))
  const missing = required.filter(field => !new RegExp(`\\b${field}\\s*:`).test(snapshot))
  assert.deepEqual(missing, [])
  assert.match(mock, /storyBar: async \(\) => \(\{ entries: \[\], observedAt: 0, partial: false \}\)/)
})
