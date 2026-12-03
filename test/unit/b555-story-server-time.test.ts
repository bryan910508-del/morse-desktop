import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { serverClock } from '../../src/main/network/server-clock'
import { storyEnded, storyTimeLeft } from '../../src/main/network/story-clock'
import { OwnStories } from '../../src/main/accounts/own-stories'
import { observeStoryHiddenChange } from '../../src/main/accounts/story-hidden-change-observation'
import { observeStoryPublication } from '../../src/main/accounts/story-publication-observation'
import { StoryPublication } from '../../src/main/accounts/story-publication'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { OwnStoryDetail } from '../../src/shared/own-stories'
import type { StoryHiddenChangeRequest } from '../../src/shared/story-hidden-change'

// B555 (review 11-10, reports/desktop/2026-11-10-b555-story-time-plan.md): a story's end is the server's time, so the own
// stories list, its expiry timer, the hidden audience and the publication check ask the server's time as this computer can
// tell it (serverNow), as tdesktop's Story::expired asks base::unixtime::now() (data_story.cpp:302-303). Before this they
// asked this computer's clock. A difference of zero behaves as before.
const hour = 3_600_000, uid = 'ownerA'
// The server's time this far from this computer's, by a token issued at that time (server-clock.ts issued).
function serverAhead(ms: number): void {
  const now = Date.now()
  serverClock.issued(Math.floor((now + ms) / 1000), now)
  assert.ok(Math.abs(serverClock.offset() - ms) < 1500, `offset ${serverClock.offset()} for ${ms}`)
}
const at = (ms: number) => ({ seconds: Math.floor(ms / 1000), nanoseconds: 0 })
const wire = (ms: number) => ({ timestampValue: { seconds: Math.floor(ms / 1000), nanos: 0 } })
// Two stories by this computer's clock: one an hour from its end, one an hour past it.
function stories(now: number): { live: OwnStoryDetail; past: OwnStoryDetail } {
  const item = (id: string, end: number): OwnStoryDetail => ({ audio: 'none', hasThumbnail: true, id, version: '1:0', privacy: 'contacts', caption: '', preview: '',
    created: at(end - 24 * hour), expires: at(end), mediaType: 'image' })
  return { live: item('live', now + hour), past: item('past', now - hour) }
}
function ownStories(): OwnStories {
  const auth = { signal: new AbortController().signal } as never
  return new OwnStories(uid, auth, () => true, () => {})
}
// The server ahead by two hours, level, and behind by two hours — what each case shows of the two stories.
const cases: { name: string; ahead: number; shown: string[] }[] = [
  { name: 'server ahead 2 h', ahead: 2 * hour, shown: [] },
  { name: 'level', ahead: 0, shown: ['live'] },
  { name: 'server behind 2 h', ahead: -2 * hour, shown: ['past', 'live'] },
]

test('B555: a story ends by the server\'s time; how long it has left is counted on it too', () => {
  try {
    for (const { name, ahead, shown } of cases) {
      serverAhead(ahead)
      const { live, past } = stories(Date.now())
      assert.equal(storyEnded(live.expires), !shown.includes('live'), name)
      assert.equal(storyEnded(past.expires), !shown.includes('past'), name)
      assert.ok(Math.abs(storyTimeLeft(live.expires) - (hour - ahead)) < 3000, `${name}: time left`)
    }
  } finally { serverAhead(0) }
})

test('B555: the own stories list shows what the server\'s time has not ended', () => {
  try {
    for (const { name, ahead, shown } of cases) {
      serverAhead(ahead)
      const list = ownStories(), { live, past } = stories(Date.now())
      ;(list as unknown as { items: Map<string, OwnStoryDetail> }).items = new Map([[live.id, live], [past.id, past]])
      assert.deepEqual(list.snapshot.rows.map(row => row.id), shown, name)
    }
  } finally { serverAhead(0) }
})

test('B555: the own stories expiry timer drops what has ended and wakes when the next story ends, by the server\'s time', () => {
  const realSetTimeout = globalThis.setTimeout
  try {
    for (const { name, ahead, shown } of cases) {
      serverAhead(ahead)
      const list = ownStories(), { live, past } = stories(Date.now()), inner = list as unknown as { items: Map<string, OwnStoryDetail>; owner: unknown; expire(): void; timer: unknown }
      inner.items = new Map([[live.id, live], [past.id, past]]); inner.owner = {}
      const delays: number[] = []
      globalThis.setTimeout = ((_: () => void, delay: number) => { delays.push(delay); return 0 }) as unknown as typeof setTimeout
      inner.expire()
      globalThis.setTimeout = realSetTimeout
      assert.deepEqual([...inner.items.keys()].sort(), [...shown].sort(), `${name}: kept`)
      if (!shown.length) assert.deepEqual(delays, [], `${name}: nothing left to wait for`)
      else {
        // The first story to end: the past one while the server is two hours behind, else the live one.
        const next = shown.includes('past') ? -hour : hour, expected = next - ahead + 1
        assert.equal(delays.length, 1, name); assert.ok(Math.abs(delays[0]! - expected) < 3000, `${name}: wakes after ${delays[0]} ms, expected about ${expected}`)
      }
    }
  } finally { globalThis.setTimeout = realSetTimeout; serverAhead(0) }
})

function storyDocument(end: number, extra: Record<string, unknown> = {}): FirestoreDocument {
  return { name: `${documents}/users/${uid}/stories/st1`, updateTime: { seconds: 100, nanos: 0 },
    fields: { authorId: { stringValue: uid }, createdAt: wire(end - 24 * hour), expiresAt: wire(end), mediaType: { stringValue: 'image' }, ...extra } } as unknown as FirestoreDocument
}

test('B555: the hidden audience check calls a story expired by the server\'s time', () => {
  try {
    for (const { name, ahead, shown } of cases) {
      serverAhead(ahead)
      const now = Date.now()
      const request = { ownerId: uid, storyId: 'st1', privacy: 'contacts', version: '100:0', original: [], desired: ['peerB'] } as unknown as StoryHiddenChangeRequest
      for (const [id, end] of [['live', now + hour], ['past', now - hour]] as const) {
        const outcome = observeStoryHiddenChange(request, storyDocument(end)).outcome
        assert.equal(outcome === 'expired', !shown.includes(id), `${name}: ${id} → ${outcome}`)
      }
    }
  } finally { serverAhead(0) }
})

test('B555: the publication check calls a story expired by the server\'s time, and keeps a lookup only while it is younger than 30 s on this computer', () => {
  try {
    for (const { name, ahead, shown } of cases) {
      serverAhead(ahead)
      const now = Date.now()
      for (const [id, end] of [['live', now + hour], ['past', now - hour]] as const) {
        const pending = { id: 'st1', ownerId: uid, privacy: 'contacts', caption: '', hiddenFrom: [], state: 'submitted', time: { createdAt: end - 24 * hour, expiresAt: end } } as never
        const observation = observeStoryPublication(pending, storyDocument(end))
        assert.equal(observation.outcome === 'expired', !shown.includes(id), `${name}: ${id} → ${observation.outcome}`)
        assert.ok(Math.abs(observation.observedAt - Date.now()) < 1000, `${name}: the lookup is dated on this computer`)
        // The kept lookup of a publication record: shown while its story has not ended by the server's time.
        const auth = { signal: new AbortController().signal } as never
        const publication = new StoryPublication(uid, auth, () => {}, () => {}, (async () => null) as never, () => {})
        const inner = publication as unknown as { value: Record<string, unknown>; observation: unknown }
        inner.value = { ...inner.value, status: 'ready', busy: false, pending: { ...(pending as object), uploads: null } }
        inner.observation = { outcome: 'matching', observedAt: Date.now(), expiresAt: end, message: '' }
        assert.equal(publication.snapshot.observation !== null, shown.includes(id), `${name}: ${id} kept lookup`)
        inner.observation = { outcome: 'matching', observedAt: Date.now() - 31_000, expiresAt: now + 10 * hour, message: '' }
        assert.equal(publication.snapshot.observation, null, `${name}: a lookup 31 s old on this computer is dropped whatever the server's time`)
      }
    }
  } finally { serverAhead(0) }
})

test('B555: no own-story comparison with a story\'s end reads this computer\'s clock; lookup ages still do', () => {
  const files = ['accounts/own-stories', 'accounts/own-story-audio', 'accounts/own-story-photo', 'accounts/own-story-video', 'accounts/story-hidden-audience',
    'accounts/story-hidden-change', 'accounts/story-hidden-change-observation', 'accounts/story-publication', 'accounts/story-publication-observation',
    'accounts/story-video-observation', 'accounts/story-removal-observation', 'accounts/story-caption-save-observation', 'network/story-hidden-change-write',
    'network/story-privacy-move-write']
  for (const file of files) {
    const source = readFileSync(`src/main/${file}.ts`, 'utf8').replaceAll('expiresAt: null', '')
    for (const line of source.split('\n')) assert.ok(!/expire.*Date\.now\(\)|Date\.now\(\).*expire/i.test(line), `${file}: ${line.trim().slice(0, 120)}`)
    assert.match(source, /storyEnded|storyTimeLeft|serverNow/, file)
  }
  // The age of a lookup is this computer's clock on both sides.
  assert.match(readFileSync('src/main/accounts/story-publication.ts', 'utf8'), /const now = Date\.now\(\), current = this\.observation\n {4}const observation = canCheck && current && now - current\.observedAt < 30000/)
  // The words no longer say «this device's clock».
  for (const file of ['story-hidden-audience', 'story-view-records', 'story-removal-observation', 'story-hidden-change-observation', 'story-caption-save-observation'])
    assert.doesNotMatch(readFileSync(`src/main/accounts/${file}.ts`, 'utf8'), /이 기기 시각/, file)
})
