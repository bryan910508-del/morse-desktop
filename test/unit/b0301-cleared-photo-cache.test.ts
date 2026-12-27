import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'
import type { MessagePosition } from '../../src/shared/model'
import { splitAtCutoff } from '../../src/main/media/deleted-photo-cache'

// Review 12-02 15:3x ③ (P3, the line after b0301-deleted-photo-cache): a history clear takes the cleared messages' pictures
// out of this device's cache too, as tdesktop's History::clearUpTill does — every item before the new first one is
// destroyed after notifyItemsAboutToBeDestroyed (history/history.cpp:4518-4540, photo cache scheduled — data_session.cpp
// :2406-2434), the one at the boundary has its photos scheduled (:4526). Here the open room is opened again when its boundary
// moves (session.ts rebuild); the rows the old window held at or before the new boundary (withinCutoff — the time
// only, as the server deletes createdAt <= boundary) are the cleared ones, the rest still point to what they show.
const doc = (id: string, seconds: number): FirestoreDocument => ({ name: `projects/p/databases/(default)/documents/chats/c/messages/${id}`, fields: { s: { integerValue: String(seconds) } } })
const position = (value: FirestoreDocument): MessagePosition => ({ seconds: Number((value.fields.s as { integerValue: string }).integerValue), nanoseconds: 0, id: value.name.slice(value.name.lastIndexOf('/') + 1) })
const names = (docs: FirestoreDocument[]): string[] => docs.map(value => value.name.slice(value.name.lastIndexOf('/') + 1))

test('H-1 the rows at or before the new boundary are cleared; the newer ones stay', () => {
  const rows = [doc('a', 1), doc('b', 2), doc('c', 3), doc('d', 4)]
  const split = splitAtCutoff(rows, { seconds: 2, nanoseconds: 0, id: 'zzz' }, position)
  assert.deepEqual(names(split.cleared), ['a', 'b'], 'at the boundary\'s time counts, whatever its id')
  assert.deepEqual(names(split.left), ['c', 'd'])
  assert.deepEqual(names(splitAtCutoff(rows, null, position).cleared), [], 'no boundary: nothing')
})

test('H-2 the room wires it: the old window\'s cleared rows go to the queue before the room opens again', () => {
  const reader = readFileSync('src/main/accounts/history-reader.ts', 'utf8')
  assert.match(reader, /clearedPhotos\(cutoff: MessagePosition \| null \| undefined\): \{ gone: GonePhotos\[\]; inUse: \(path: string\) => boolean \} \{/)
  assert.match(reader, /const \{ cleared, left \} = splitAtCutoff\(this\.rows\.values\(\), cutoff, doc => rawPosition\(doc, this\.dialog\.summary\.id\)\)/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /\{ this\.dropClearedPhotos\(selected, fresh\.cutoff\); this\.openHistory\(fresh\) \}/)
  assert.match(session, /const \{ gone, inUse \} = history\.clearedPhotos\(cutoff\)\n\s*this\.deletedPhotos\.schedule\(history\.dialog\.summary\.id, gone, inUse\)/)
})
