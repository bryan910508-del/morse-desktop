import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as panel from '../../src/renderer/src/history/entity-tab'

// P2 gaps-14 ★5 (reports/desktop/2026-12-06-p2-gaps-14.md, overnight «더») @42f8a36d4: the emoji and sticker panel opens on the tab last
// used (TabbedSelector keeps it in the session's settings and opens it again, tabbed_selector.cpp:419-420 · :1399-1401). Kept on this
// device; storage out of reach opens «이모지» as before.
const memory = () => { const items = new Map<string, string>(); return { items, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => { items.set(k, v) } } }

test('G14A-1 the last tab is kept and read; anything else reads as «emoji»', () => {
  const read = (panel as unknown as Record<string, unknown>).readEntityTab as ((storage: unknown) => string) | undefined
  const write = (panel as unknown as Record<string, unknown>).writeEntityTab as ((storage: unknown, tab: string) => void) | undefined
  assert.equal(typeof read, 'function', 'entity-tab.ts readEntityTab'); assert.equal(typeof write, 'function')
  const storage = memory()
  assert.equal(read!(storage), 'emoji')
  write!(storage, 'stickers'); assert.equal(read!(storage), 'stickers')
  write!(storage, 'emoji'); assert.equal(read!(storage), 'emoji')
  storage.items.set('morse.entityTab', 'gifs'); assert.equal(read!(storage), 'emoji', 'an unknown value')
  const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  assert.equal(read!(broken), 'emoji'); assert.doesNotThrow(() => write!(broken, 'stickers'))
})

test('G14A-2 the chat\'s panel opens on it and keeps the tab pressed', () => {
  const source = readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8')
  assert.match(source, /const \[tab, setTab\] = useState<EntityTab>\(\(\) => readEntityTab\(\)\)/)
  assert.match(source, /const choose = \(next: EntityTab\): void => \{ setTab\(next\); writeEntityTab\(undefined, next\) \}/)
  assert.match(source, /onClick=\{\(\) => choose\('emoji'\)\}/)
  assert.match(source, /onClick=\{\(\) => \{ choose\('stickers'\); search\.set\(''\) \}\}/)
})
