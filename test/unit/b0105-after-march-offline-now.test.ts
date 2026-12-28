// Carried from the line after March (tests of 5d600ef3).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// C1 (gaps-81 C1 · C9): with the system offline, «네트워크 대기 중» waited for a request to fail first (up to about 80 s) — the
// system's own word (systemNetwork.online) was not part of the link state, and lost / reached / returned redrew nothing. iOS
// shows waiting at once from the path monitor (AppState.swift:1012-1020), as tdesktop from its reachability. Now the link counts
// the system offline as no network, and the window is drawn again whenever either says something new.
test('D86b-C1 the system going offline shows «네트워크 대기 중» at once', async () => {
  const { Reachability, SystemNetwork } = await import('../../src/main/network/reachability')
  const reach = new Reachability(), told: string[] = []
  const stop = reach.watch(() => told.push(reach.down ? 'down' : 'up'))
  reach.lost(); reach.lost(); reach.reached('x'); reach.returned('y')
  assert.deepEqual(told, ['down', 'up'], 'only a change is told')
  stop()
  const net = new SystemNetwork(() => 1), heard: boolean[] = []
  net.watch(() => heard.push(net.online))
  net.set(false); net.set(false); net.set(true)
  assert.deepEqual(heard, [false, true])
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /get link\(\): LinkState \{ return linkState\(reachability\.down \|\| !systemNetwork\.online, this\.status, this\.chatsCurrent, this\.listEverCurrent\) \}/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /reachability\.watch\(\(\) => \{ if \(shutdown === 'running'\) void publish\(\) \}\); systemNetwork\.watch\(\(\) => \{ if \(shutdown === 'running'\) void publish\(\) \}\)/)
})
