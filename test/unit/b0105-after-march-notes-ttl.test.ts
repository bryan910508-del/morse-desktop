// Carried from the line after March (tests of 31ac0e7da).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { arrangeComments } from '../../src/renderer/src/channels/channel-comment-display'
import type { ChannelCommentItem } from '../../src/shared/channel-comments'

const panel = readFileSync('src/renderer/src/channels/channel-comments-panel.tsx', 'utf8')

// P2 gaps-74 C8: a reply whose comment is gone stood after everything else; iOS keeps it in its own place in time
// (ChannelCommentsView.swift:424-434 topLevelComments).

// P2 gaps-74 C4: the list never moved — a comment sent stayed out of sight below. tdesktop's finishSending shows the end
// (history_view_chat_section.cpp:3770-3775 showAtEnd); iOS scrolls to the last comment when the count changes
// (ChannelCommentsView.swift:270-273). A list read at its end follows new comments too.

// P2 gaps-74 T1 · T2: «전체번역» asked again only when a message's id or text length changed — a room turned to another language
// showed its originals until the next scroll (tdesktop retranslates what is shown, history_view_translate_bar.cpp:441-456 ·
// history_view_translate_tracker.cpp:116-121), and a received message edited to the same length kept its original (iOS drops the
// old answer when the text changes, ChatRoomTranslateLanguageHelpers.swift:217-232). The key now holds the room's language and
// a mark of the text itself.

// P2 gaps-74 A1: «내 메모» offered auto-delete; tdesktop refuses it for one's own chat (menu_ttl_validator.cpp:99-100 isSelf), iOS
// offers it on no own profile (ProfileView.swift:515,540). The memo room holds only its owner (iOS Chat memo_<uid>, [uid]).
// A2: an inquiry room's period saved without a word; tdesktop says what it is now every time (menu_ttl_validator.cpp:79-83).
// A3: the new-group step stopped at a month; tdesktop's group box opens the full period box up to 365 days
// (add_contact_box.cpp:636-652 → menu_ttl.cpp:168-185), and createMorseGroup takes 31536000.

test('G74-A1 A2 A3 auto-delete: not in one\'s own notes, said after an inquiry save, a year for a new group', async () => {
  const { canChangeAutoDelete } = await import('../../src/shared/chat-auto-delete')
  assert.equal(canChangeAutoDelete({ kind: 'direct', participantUids: ['me'], createdBy: 'me' } as never, 'me'), false)
  assert.equal(canChangeAutoDelete({ kind: 'direct', participantUids: ['me', 'you'], createdBy: 'you' } as never, 'me'), true)
  assert.equal(canChangeAutoDelete({ kind: 'group', participantUids: ['me'], createdBy: 'me' } as never, 'me'), true, 'a group the others have left is a group still')
  const box = readFileSync('src/renderer/src/boxes/auto-delete-box.tsx', 'utf8')
  assert.match(box, /window\.morse\.setInquiryAutoDelete\(accountUid, \{ \.\.\.request, seconds \}\)\)\n\s+\.then\(\(\) => autoDeleteToast\(seconds\), reason =>/)
  const { newGroupAutoDeleteChoices } = await import('../../src/shared/group-create')
  assert.deepEqual([...newGroupAutoDeleteChoices], [0, 86400, 604800, 2592000, 31536000])
})
