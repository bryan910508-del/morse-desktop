// Carried from the line after March (tests of 207b489f7).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-85 L1: a link in someone's story caption opened in the browser at once, a look-alike domain too — the question a
// message's link asks first (links.ts suspiciousLink) was missing here. tdesktop opens a caption's link by the same handler
// and asks (ui_integration.cpp:330-332 → click_handler_types.cpp:453-484). Now the story asks the same question first.

// P2 gaps-85 L2: in a public channel's preview a post's link had no «링크 복사» on right click — the menu did not ask whether it was
// opened on a link, as the channel tab's does (channel-section.tsx; tdesktop AddCopyLinkAction, history_view_context_menu.cpp
// :1427-1442). Now it does, with the words the channel tab uses.

// P2 gaps-85 L3: a link in a note, pressed with ⌘/Ctrl held, still asked about a look-alike address; a message's link opens at once
// then (linked-text.tsx), as tdesktop's does (click_handler_types.cpp:438). Now a note's link passes the keys on as well.

test('G85-L3 a note link with ⌘/Ctrl held opens without the question', () => {
  const note = readFileSync('src/renderer/src/notes/note-read-view.tsx', 'utf8')
  assert.match(note, /void openLink\(accountUid, part\.link!, undefined, event\.metaKey \|\| event\.ctrlKey\)/)
})
