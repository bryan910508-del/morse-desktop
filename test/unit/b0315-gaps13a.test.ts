import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-13 ★1 (reports/desktop/2026-12-06-p2-gaps-13.md, overnight «더») @42f8a36d4: «typing» goes out only while the person types —
// tdesktop sends it on a text change from the keyboard (TextUpdateEvent::SendTyping), never while a message is edited (!_editMsgId),
// history_widget.cpp:2291-2306. Opening a chat with a draft (the field takes focus, ui.ts) told the other side someone was typing.
test('G13A-1 a key changes the field: typing for a few seconds; a draft opening or an edit: none', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /const \[keying, setKeying\] = useState\(false\), keyingTimer = useRef<ReturnType<typeof setTimeout> \| undefined>\(undefined\)/)
  assert.match(compose, /function change\(next: string\): void \{\n\s*if \(editing\) \{ setEditText\(next\); keepEdit\(editing, next\); return \}\n\s*setKeying\(true\); clearTimeout\(keyingTimer\.current\); keyingTimer\.current = setTimeout\(\(\) => setKeying\(false\), typingIdleMs\)/)
  assert.match(compose, /useTypingReport\(accountUid, chatId, focused && loaded && !editing && keying && value\.trim\(\) !== '', value\)/)
  assert.match(compose, /useEffect\(\(\) => \(\) => clearTimeout\(keyingTimer\.current\), \[\]\)/)
  assert.match(readFileSync('src/renderer/src/app/typing.ts', 'utf8'), /export const typingIdleMs = 6000/)
})
