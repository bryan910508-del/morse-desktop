import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SendSuspension } from '../../src/main/messaging/send-suspension'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Release security pass 12-01 P3 (checklist 5, review 21:2x ③): SUSPENDED with no end known (users/{uid} unread, or no
// suspendedUntil) made the queue try again every 2 s for as long as it lasted — about 30 a minute, the very rate that
// suspends an account. The first wait stays tgnet's 2 s; refused again with no end known, the wait doubles, up to a minute;
// an end read, or six quiet minutes, start it over.
const userDoc = (fields: Record<string, unknown>) => ({ name: `${documents}/users/me`, fields } as unknown as FirestoreDocument)
const at = (ms: number) => ({ timestampValue: { seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1e6 } })

test('Q-1 refused again with no end known, the wait doubles to a minute; an end read or six quiet minutes start over', async () => {
  let now = 1_000_000, answer: () => Promise<FirestoreDocument | null> = async () => userDoc({})
  const suspension = new SendSuspension(async () => answer(), () => now)
  assert.deepEqual(Array.from({ length: 7 }, () => suspension.resumeDelay()), [2000, 4000, 8000, 16000, 32000, 60000, 60000])
  answer = async () => userDoc({ suspendedUntil: at(now + 120_000) })
  await suspension.refresh(new AbortController().signal)
  assert.equal(suspension.resumeDelay(), 121_000, 'an end known: to it')
  now += 200_000
  assert.equal(suspension.resumeDelay(), 2000, 'after an end: from 2 s again')
  assert.equal(suspension.resumeDelay(), 4000)
  now += 7 * 60_000
  assert.equal(suspension.resumeDelay(), 2000, 'six quiet minutes: from 2 s again')
})
