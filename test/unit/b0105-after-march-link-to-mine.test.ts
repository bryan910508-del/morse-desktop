// Carried from the line after March (tests of f1fbc7773, 674c6aa6d).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-73 (reports/desktop/2026-12-16-p2-gaps-73.md): opening links to what this account already has (tdesktop
// api/api_chat_invite.cpp CheckChatInvite — chatInviteAlready shows the chat, :728-734; iOS AppRouter.swift:246-258).

// L2 a channel (or post) link to a channel in this account's list opens the channel screen at the post, not a preview;
// L3 a group link to a group this account is in opens the chat, not a box saying so.


// P2 gaps-73 (reports/desktop/2026-12-16-p2-gaps-73.md): opening links to what this account already has (tdesktop
// api/api_chat_invite.cpp CheckChatInvite — chatInviteAlready shows the chat, :728-734; iOS AppRouter.swift:246-258).

// L2 a channel (or post) link to a channel in this account's list opens the channel screen at the post, not a preview;
// L3 a group link to a group this account is in opens the chat, not a box saying so.

// P2 a contact's note row is «메모» — it is kept on the account for every device (shared/contact-details.ts; the edit box says so)
// — and pressing it opens the edit box, as tdesktop's notes row edits (info_profile_actions.cpp:838-873 · :890-895) and iOS's
// «메모» row taps into its editor (ProfileView.swift:1193 · :1206).

test('G73-L2 · L3 links to a channel or group already mine open it', () => {
  const box = readFileSync('src/renderer/src/channels/channel-discovery-box.tsx', 'utf8')
  assert.match(box, /const linkTarget = useMemo\(\(\) => \{ try \{ return initialLink \? publicChannelLinkTarget\(initialLink\) : null \} catch \{ return null \} \}, \[initialLink\]\)/)
  assert.match(box, /useEffect\(\(\) => \{ if \(linkListed && linkTarget\) \{ close\(\); controller\.openChannel\(linkTarget\.channelId, linkTarget\.postId\) \} \}, \[linkListed\]\)/)
  const group = readFileSync('src/renderer/src/boxes/group-invite-box.tsx', 'utf8')
  assert.match(group, /if \(value\.alreadyMember && value\.chatId\) \{ close\(\); controller\.openChat\(value\.chatId\); return \}/)
})
test('G73-P2 the note row says «메모» and opens the contact edit box', () => {
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(panel, /<InfoRow icon=\{<Pencil size=\{20\} \/>\} value=\{profile\.local\.note\} label=\{tr\('메모'\)\} onClick=\{inContacts && live\?\.local\.status === 'ready' \? editContact : undefined\} \/>/)
  assert.doesNotMatch(panel, /tr\('이 기기의 메모'\)/)
})
