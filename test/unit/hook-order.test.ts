import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

// P1 (Phase1 7da350aa, 11-29 00:4x): opening a 1:1 from the list, or a channel's discussion, dropped the whole window to
// «화면을 불러오지 못했습니다». HistoryWidget called useBlockedUids at the end of an && chain (0be3636d, history-widget.tsx
// `const canAttach = Boolean(dialog || pending) && !secret && outgoing.canCompose && !editing && !blockedPeerOf(…,
// useBlockedUids(accountUid), …)`), so when one of the conditions before it changed between two renders (the room
// arriving, the field becoming writable, an edit starting) React met a different hook at the same place — TypeError
// «reading 'length'» at areHookInputsEqual ← useDesktop ← useBlockedUids ← HistoryWidget, caught by the ErrorBoundary.
// Hooks are called at the same place every render (React's rules of hooks).

test('HistoryWidget asks for the blocked list on every render, before the chain that uses it', () => {
  const source = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.doesNotMatch(source, /&&[^;\n]*useBlockedUids\(/)
  assert.match(source, /const blockedUids = useBlockedUids\(accountUid\)\n/)
  assert.match(source, /!blockedPeerOf\(dialog, accountUid, blockedUids, pending\?\.peerUid \?\? null\)/)
})

test('no renderer file calls a hook after && or || or in a ?: branch on a line (it would run only some renders)', () => {
  const files: string[] = []
  const walk = (dir: string): void => { for (const name of readdirSync(dir)) { const path = join(dir, name); if (statSync(path).isDirectory()) walk(path); else if (/\.tsx?$/.test(name)) files.push(path) } }
  walk('src/renderer/src')
  const found: string[] = []
  for (const file of files) readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
    if (/^\s*\/\//.test(line)) return
    // A hook after && or || or ? (not ?? or ?.) in the same expression, with no arrow function opening between them (a callback's own body).
    const match = /(?:&&|\|\||(?<!\?)\?(?![?.]))((?:(?!=>)[^;])*?)(?<![.\w$])use[A-Z]\w*\(/.exec(line)
    // A hook right after «=» starts its own declarator (`, [error, setError] = useState('')`): it runs every render.
    if (match && !/=\s*$/.test(match[1]!)) found.push(`${file}:${index + 1}`)
  })
  assert.deepEqual(found, [])
})
