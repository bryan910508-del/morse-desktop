// Carried from the line after March (tests of 62bcb56a6).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-83 D2: several messages deleted for everyone each said their own failure — a toast per message. iOS hands them over at
// once and says it once (ChatRoomView.swift:1709-1724); tdesktop sends one request. As the notice room already does here, several
// now fail quietly and one toast says so; one message keeps its own words.

// P2 gaps-83 B1: a reply to the story of a contact this account blocked went into the send queue and came back as a failed line
// in the 1:1; iOS makes no room with a blocked person and says so at once (StoryViewerView.swift:891-893 → AppState.swift:5154).
// Now the reply is refused before anything is written, with the words every other send to a blocked person uses (contract Y1).

// P2 gaps-83 B2: the stranger bar and the profile's block button read the blocked list once; blocked on another device, the
// field turned to «차단 해제» while the bar kept «차단 · 연락처 추가» and the profile the opposite word, and a failed read left
// the button off. tdesktop changes both on the server's update (api_updates.cpp:2250 · history_view_contact_status.cpp:74 ·
// window_peer_menu.cpp:963-968). Both now read the list main listens to, as the field does.

test('G83-B1 a story reply to a blocked person is refused before it is written', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /pending => \{\n\s+if \(!this\.contacts\.ready \|\| !this\.contacts\.has\(pending\.ownerId\)\) throw new Error\(tr\('현재 연락처를 확인해 주세요\.'\)\)\n(?:\s+\/\/[^\n]*\n)?\s+if \(blockedPeerOf\(null, this\.profile\.uid, this\.contacts\.snapshot\.blocked \?\? null, pending\.ownerId\)\) throw new Error\(tr\('차단한 사용자입니다\. 차단을 해제한 뒤 메시지를 보낼 수 있어요\.'\)\)\n\s+\},/)
})
test('G83-B2 the stranger bar and the profile follow the live blocked list', () => {
  const bar = readFileSync('src/renderer/src/history/peer-bar.tsx', 'utf8')
  assert.match(bar, /const blockedUids = useBlockedUids\(accountUid\)/)
  assert.match(bar, /blocked: blockedUids \? Boolean\(peerUid && blockedUids\.includes\(peerUid\)\) : null/)
  assert.doesNotMatch(bar, /useBlockedUsers|loadBlockedUsers/)
  const info = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(info, /const blockedUids = useBlockedUids\(accountUid\)/)
  assert.match(info, /const blocked = blockedUids\?\.includes\(uid\) \?\? false/)
  assert.match(info, /disabled: blockedUids === null/)
  assert.doesNotMatch(info, /useBlockedUsers|loadBlockedUsers/)
})
