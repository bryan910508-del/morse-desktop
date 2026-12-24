import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Review 11-30 18:0x ③ (2-04 release review NIT): the pins hidden on this device (#100, morse.pinsHiddenHere.<uid>.<chat>)
// stayed after the account left this Desktop for good, though their keys name the account's chats — the reason the
// recent searches go (#81 ⓐ). tdesktop keeps hidden pins in Main::SessionSettings (_hiddenPinnedMessages,
// main_session_settings.cpp:66-67), which go with the session. They go now with the other per-account window values.

const store = new Map<string, string>()
;(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, String(value)) }, removeItem: key => { store.delete(key) },
  key: index => [...store.keys()][index] ?? null, get length() { return store.size }, clear: () => store.clear()
} as Storage

test('the account that leaves takes its hidden pins with it; another account keeps its own', async () => {
  const forget = readFileSync('src/renderer/src/app/account-window-values.ts', 'utf8')
  assert.match(forget, /import \{ forgetPinsHiddenHere \} from '\.\.\/history\/pins-hidden-here'/)
  assert.match(forget, /forgetPinsHiddenHere\(accountUid\)/)
  const module = await import('../../src/renderer/src/history/pins-hidden-here') as {
    hidePinHere(uid: string, chatId: string, id: string): void; pinsHiddenHere(uid: string, chatId: string): Set<string>; forgetPinsHiddenHere(uid: string): void }
  module.hidePinHere('A', 'c1', 'm1'); module.hidePinHere('A', 'c2', 'm2'); module.hidePinHere('AB', 'c1', 'm3')
  module.forgetPinsHiddenHere('A')
  assert.deepEqual([...module.pinsHiddenHere('A', 'c1')], [])
  assert.deepEqual([...module.pinsHiddenHere('A', 'c2')], [])
  assert.deepEqual([...module.pinsHiddenHere('AB', 'c1')], ['m3'])
  const bar = readFileSync('src/renderer/src/history/pinned-bar.tsx', 'utf8')
  assert.match(bar, /from '\.\/pins-hidden-here'/)
})
