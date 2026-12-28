// Carried from the line after March (tests of 7257fe729).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeForward } from '../../src/main/storage/forward-table'
import { executeForwardTexts } from '../../src/main/storage/forward-text-batch-table'
import { forwardJobsTable } from '../../src/main/storage/forward-job-protocol'

// Decide-86b (review 12-16 13:5x «함 (S · 새 글 0)»): the decided S lines, after decide-86's first seven.

// F4 (gaps-78 F4): a copy forwarded into a forum group carried no categoryId, so it always landed in the general topic. iOS
// sends it to the topic chosen in that group (MorseForwardPreparationCoordinator.swift:577-582 destinationCategory: the chosen
// topic if it still exists, else the general one). Now the outbox names each forum target's topic beside the request (not in
// it — a retry of the same forward stays the same request), the forward tables keep it on the job's target, and every copy
// made for that chat carries it.


// R2 (gaps-77 R2): one who reacted and then left the group showed as «멤버» even when a contact — the reactions' names were
// looked up among the room's current participants only. iOS goes me → contact → room → cache (MorseReactionParticipants.swift:
// 289-304). Now a name not among the participants is asked of the contacts (the dialog's knownName, set where the names are
// applied), before «멤버».

// F2 (gaps-78 F2): in a forum group the pinned bar showed the whole room's pins whatever topic was chosen; iOS's pins pass the
// room's own admission, the topic filter included (MorseChatPinnedMessagesModel.swift:23,61-64). Now a pin carries its message's
// topic and, while a topic is chosen, the bar (and its list) keeps that topic's pins — a pin still loading stays until it is read.

// F3 (gaps-78 F3): the chat's search found messages of every topic in a forum group; iOS searches the chosen topic only
// (ChatRoomView+Search.swift:14 topicFilterCategoryId). Now the search reads the topic chosen when it starts, and a message of
// another topic is not a result (the shared media lists stay the whole room's).

// S1 (gaps-79 S1): the story-reply card in a chat did nothing when pressed; Telegram and iOS open the story replied to
// (history_view_reply.cpp:553-559 · iOS ChatRoomView+MessageStream.swift:270-283 openStoryQuote → router.openStory(ownerId, type,
// storyId)). Now the card is a button: a person's story opens at that story (their first unread when it is gone), one's own in
// one's stories, a channel's in its stories — the channel when none are kept.

// X2 (gaps-79 X2): an old (v1) secret chat ended with «모두에게 삭제» (chats/{id}.secretSessionCancelledAt) stayed in Desktop's
// list; iOS leaves such a room out (AppState.swift:7744 · MorseSecretSessionCancel.firestoreMarksSessionCancelled — any value but
// null). Now the list leaves it out too, not counted as a room it could not read.

test('D86b-X2 a secret chat ended for both is not listed', async () => {
  const { readDialogs, documents, secretSessionCancelled } = await import('../../src/main/network/firestore-values')
  const room = (id: string, cancelled?: unknown) => ({ name: `${documents}/chats/${id}`, createTime: '2026-01-01T00:00:00Z', updateTime: '2026-01-01T00:00:00Z',
    fields: { type: { stringValue: 'secret' }, participantUids: { arrayValue: { values: [{ stringValue: 'me' }, { stringValue: 'p' }] } },
      ...(cancelled === undefined ? {} : { secretSessionCancelledAt: cancelled }) } })
  assert.equal(secretSessionCancelled(room('a', { timestampValue: '2026-01-02T00:00:00Z' }).fields as never), true)
  assert.equal(secretSessionCancelled(room('b', { nullValue: null }).fields as never), false)
  assert.equal(secretSessionCancelled(room('c').fields as never), false)
  const read = readDialogs([room('a', { timestampValue: '2026-01-02T00:00:00Z' })] as never, 'me')
  assert.deepEqual([read.dialogs.length, read.skipped], [0, 0])
})
