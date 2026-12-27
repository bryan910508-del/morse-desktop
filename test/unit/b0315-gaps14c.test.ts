import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as kept from '../../src/renderer/src/app/info-kept'

// P2 gaps-14 ★4 (reports/desktop/2026-12-06-p2-gaps-14.md, overnight «더») @42f8a36d4: the info panel the person keeps open opens with each
// chat while the window has three columns — tdesktop's thirdSectionInfoEnabled, set when info is shown in three columns and cleared
// when it is closed there (mainwidget.cpp:3008-3009 · :3044-3047), read as a chat opens (:2704), saved with the settings
// (core_settings.cpp:408). Kept on this device; a narrow window neither opens it nor changes the choice.
const memory = () => { const items = new Map<string, string>(); return { items, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => { items.set(k, v) } } }

test('G14C-1 the choice changes only by the person\'s own open or close in three columns', () => {
  const next = (kept as unknown as Record<string, unknown>).nextInfoWanted as ((wanted: boolean, from: string | null, to: string | null, threeColumns: boolean) => boolean) | undefined
  assert.equal(typeof next, 'function', 'info-kept.ts nextInfoWanted')
  assert.equal(next!(false, null, 'info', true), true, 'opened in three columns')
  assert.equal(next!(false, null, 'info', false), false, 'opened over a narrow window: not kept')
  assert.equal(next!(true, 'info', null, true), false, 'closed in three columns')
  assert.equal(next!(true, 'info', null, false), true, 'closed in a narrow window: the choice stays')
  assert.equal(next!(true, 'info', 'search', true), true, 'search over it: the choice stays')
  assert.equal(next!(true, 'search', null, true), true, 'closing the search: the choice stays')
  const read = (kept as unknown as Record<string, unknown>).readInfoWanted as (storage: unknown) => boolean
  const write = (kept as unknown as Record<string, unknown>).writeInfoWanted as (storage: unknown, value: boolean) => void
  const storage = memory()
  assert.equal(read(storage), false); write(storage, true); assert.equal(read(storage), true); write(storage, false); assert.equal(read(storage), false)
  const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  assert.equal(read(broken), false); assert.doesNotThrow(() => write(broken, true))
})

test('G14C-2 a chat opens with info while the window has three columns; the window says when it has', () => {
  const ui = readFileSync('src/renderer/src/app/ui.ts', 'utf8')
  assert.match(ui, /right: state\.right === 'info' \|\| \(infoWanted && threeColumns\) \? 'info' : null/)
  assert.match(ui, /setRight\(right: RightPanel\): void \{ keepInfo\(nextInfoWanted\(infoWanted, state\.right, right, threeColumns\)\); set\(\{ right \}\) \}/)
  assert.match(ui, /export function setThreeColumns\(value: boolean\): void \{ threeColumns = value \}/)
  const window = readFileSync('src/renderer/src/window/main-window.tsx', 'utf8')
  assert.match(window, /useEffect\(\(\) => \{ setThreeColumns\(!oneColumn && thirdSpace >= thirdMin\) \}, \[oneColumn, thirdSpace\]\)/)
})
