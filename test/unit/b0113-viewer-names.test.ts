import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { StoryViewRecords } from '../../src/main/accounts/story-view-records'
import { LeftNames } from '../../src/main/accounts/left-names'
import type { FirestoreReader, ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { StoryViewRecordsResult } from '../../src/shared/story-view-records'

// 12-25, what a person sees: a story shown to everyone is mostly seen by people who are no contacts, and «조회한 사람» called every one of them «연락처에 없는 사용자».
// Both phones read their public names (iOS StoryViewersSheet.hydrateRemoteIdentities, Android StoryViewerHost.openViewers → resolvePeerNames).
const me = 'Ab3dEf6hIj9kLm2nOp5qRs8tUv1w', story = `${documents}/users/${me}/publicStories/s1`
const iso = (ms: number) => ({ seconds: String(Math.floor(ms / 1000)), nanos: 0 })
const storyDoc = { name: story, updateTime: { seconds: '1793926800', nanos: 5 }, fields: { authorId: { stringValue: me }, createdAt: { timestampValue: iso(Date.now() - 60_000) }, expiresAt: { timestampValue: iso(Date.now() + 3_600_000) }, mediaType: { stringValue: 'image' }, imageURL: { stringValue: 'x' } } } as unknown as FirestoreDocument
const request = { id: '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b', requestId: 'req1', storyId: 's1', privacy: 'everyone' as const, version: '1793926800:5' }
const view = (uid: string, ago: number) => ({ name: `${story}/views/${uid}`, fields: { viewedAt: { timestampValue: iso(Date.now() - ago) } } } as unknown as FirestoreDocument)
const profile = (fields: Record<string, unknown>) => ({ name: 'p', fields } as unknown as FirestoreDocument)
const tick = () => new Promise(resolve => setImmediate(resolve))

test('the people who saw a story are named, a contact by the name kept here and anyone else by their own; the open list is drawn again when a name has come', async () => {
  const lists: WatchEvents[] = [], changes: StoryViewRecordsResult[] = [], asked: string[] = []
  const reader = { getDocument: async () => storyDoc, watch: (_: unknown, __: unknown, events: WatchEvents) => { lists.push(events); return () => {} }, close: () => {} } as unknown as FirestoreReader
  const people: Record<string, FirestoreDocument | null> = { a: profile({ displayName: { stringValue: 'Anna' } }), gone: profile({ accountDeleted: { booleanValue: true } }), none: null }
  const names: LeftNames = new LeftNames({ read: async uid => { asked.push(uid); return people[uid] ?? null }, store: async () => [] as never, changed: () => records.named() }, 8)
  const records: StoryViewRecords = new StoryViewRecords(me, { signal: new AbortController().signal } as unknown as ReadCredentials, () => {}, result => { changes.push(result) }, () => reader, () => {},
    { name: uid => uid === 'friend' ? 'Friend' : names.name(uid), leave: () => names.rest() })
  const reading = records.read(request); await tick(); await tick(); lists[0]!.snapshot(new Map()); await reading
  assert.deepEqual(asked, [], 'nobody is asked for before the list is open')
  records.viewers(request.id, true)
  lists[1]!.snapshot(new Map(['a', 'friend', 'gone', 'none'].map((uid, at) => [`${story}/views/${uid}`, view(uid, 1000 * (at + 1))])))
  assert.deepEqual(changes.at(-1)!.current!.rows.map(row => [row.uid, row.name]), [['a', ''], ['friend', 'Friend'], ['gone', ''], ['none', '']], 'the list does not wait for the names')
  await new Promise(resolve => setTimeout(resolve, 80))
  assert.deepEqual(changes.at(-1)!.current!.rows.map(row => [row.uid, row.name]), [['a', 'Anna'], ['friend', 'Friend'], ['gone', '탈퇴한 계정'], ['none', '']])
  assert.deepEqual(asked, ['a', 'gone', 'none'], 'each is read once, and no contact')
  const before = changes.length; records.viewers(request.id, false); records.named()
  assert.equal(changes.length, before, 'a name that comes after the list was closed draws nothing'); names.close()
})

test('a list left early asks for nobody more', async () => {
  const asked: string[] = [], names = new LeftNames({ read: async uid => { asked.push(uid); await tick(); return null }, store: async () => [] as never, changed: () => {} }, 2)
  for (const uid of ['a', 'b', 'c', 'd']) names.name(uid)
  names.rest(); for (let turn = 0; turn < 6; turn++) await tick()
  assert.deepEqual(asked, ['a', 'b']); names.close()
})

test('one that could not be read with no line is not asked for once the list is closed; opened again, it is asked for at once', async () => {
  let line = false; const asked: string[] = [], names = new LeftNames({ read: async uid => { asked.push(uid); await tick(); if (!line) throw new Error('No line'); return profile({ displayName: { stringValue: 'Anna' } }) }, store: async () => [] as never, changed: () => {} }, 1)
  const turns = async () => { for (let turn = 0; turn < 6; turn++) await tick() }
  names.name('a'); await turns(); names.name('b'); names.rest(); await turns(); line = true; names.retryNow(); await turns()
  assert.deepEqual(asked, ['a', 'b'], 'neither the one refused before the list was closed nor the one refused after')
  names.name('a'); await turns(); assert.deepEqual([asked, names.known('a')], [['a', 'b', 'a'], 'Anna']); names.close()
})

test('the window draws that name, and the session gives it without keeping who saw a story on this device', () => {
  const read = (path: string) => readFileSync(`src/${path}`, 'utf8'), viewer = read('renderer/src/stories/own-story-viewer.tsx'), session = read('main/accounts/session.ts')
  assert.match(viewer, /const known = names\.get\(row\.uid\) \|\| row\.name \|\| '', name = known \|\| tr\('연락처에 없는 사용자'\)/)
  assert.match(viewer, /controller\.openPersonInfo\(row\.uid, known\)/)
  assert.match(session, /private readonly viewerNames = new LeftNames\(\{[\s\S]{0,420}?store: async \(\) => \[\] as never,/)
  assert.match(session, /\{ name: uid => this\.contacts\.personName\(uid\) \|\| this\.viewerNames\.name\(uid\), leave: \(\) => this\.viewerNames\.rest\(\) \}/)
  assert.match(session, /this\.leftNames\.retryNow\(\); this\.viewerNames\.retryNow\(\)/)
  assert.match(session, /this\.leftNames\.close\(\); this\.viewerNames\.close\(\)/)
})
