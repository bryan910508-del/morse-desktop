import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mock, test } from 'node:test'
import { ChannelJoinApprovals } from '../../src/main/accounts/channel-join-approvals'
import { EventReminders } from '../../src/main/accounts/event-reminders'
import { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import * as protection from '../../src/shared/copy-protection'

// The review's privacy sweep of 12-23 (reports/review/2026-12-23-privacy-sweep.md), the small ones of Desktop: #568 (desktop9),
// #574 (desktop8 · desktop11); and #557, one play mark for every video of a channel.
const source = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8')
const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
interface Shown { title: string; body: string; closed: boolean }
function notices() {
  const shown: Shown[] = []
  return { shown, show: (content: { title: string; body: string }) => { const item = { title: content.title, body: content.body, closed: false }; shown.push(item); return () => { item.closed = true } } }
}

test('#568 an event\'s reminder says no more than the message previews may, and one that says more goes when the app locks', async () => {
  const { shown, show } = notices()
  let hidden = false
  const store = (async (command: { kind: string }) => command.kind === 'event-reminders' ? [] : undefined) as never
  const reminders = new EventReminders(store, { locked: () => false, dropped: () => false, hidden: () => hidden, show, open: () => {} })
  const realNow = Date.now, at = realNow() + 5000
  await reminders.add({ id: 'e1', chatId: 'c1', title: '병원 예약', eventStart: at, fireAt: at } as never)
  await reminders.add({ id: 'e2', chatId: 'c1', title: '치과', eventStart: at, fireAt: at } as never)
  Date.now = () => at; try { reminders.resume(); await new Promise(resolve => setTimeout(resolve, 20)) } finally { Date.now = realNow }
  assert.equal(shown.length, 2); assert.match(shown[0]!.body, /병원 예약/)
  reminders.lockChanged()
  assert.deepEqual(shown.map(item => item.closed), [false, false], 'nothing is hidden: they stay')
  hidden = true; reminders.lockChanged()
  assert.deepEqual(shown.map(item => item.closed), [true, true])
  const session = source('src/main/accounts/session.ts')
  // From the February line on the switches are read in one place, shared/notify-view.ts, and the reminder asks it.
  assert.match(session, /view: \(\) => notifyView\(this\.events\.notifications\.preferences\(\), Boolean\(this\.events\.notifications\.hidden\?\.\(\)\)\),/, 'the message previews\' switch, as every other notice')
  assert.match(session, /this\.eventReminders\?\.lockChanged\(\)/)
})

test('#568 a notice of an approved request that names the channel goes when the app locks', async () => {
  const { shown, show } = notices()
  let snapshot: (rows: Map<string, FirestoreDocument>) => void = () => {}
  mock.method(FirestoreReader.prototype, 'watch', (_target: unknown, _signal: unknown, events: { snapshot: typeof snapshot }) => { snapshot = events.snapshot; return () => {} })
  mock.method(FirestoreReader.prototype, 'getDocument', async () => ({ name: 'x', fields: { name: { stringValue: '비밀 채널' } } }))
  try {
    const approvals = new ChannelJoinApprovals('me', { signal: new AbortController().signal } as never, () => true, { locked: () => false, dropped: () => false, hidden: () => false, show, open: () => {},
      preferences: () => ({ notifications: true, flashOnNotification: false, notifyChannel: true, notifyPersonal: true, showNotificationPreview: true, notificationSound: true }) } as never)
    approvals.resume()
    const row = (id: string): [string, FirestoreDocument] => [`${documents}/users/me/subscriptions/${id}`, { name: `${documents}/users/me/subscriptions/${id}`, fields: {} } as unknown as FirestoreDocument]
    snapshot(new Map()); snapshot(new Map([row('ch1')])); await settle()
    assert.equal(shown.length, 1); assert.match(shown[0]!.body, /비밀 채널/)
    approvals.setLocked(true)
    assert.equal(shown[0]!.closed, true)
    approvals.close()
  } finally { mock.restoreAll() }
})

const disk = new Map<string, string>()
;(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (key: string) => disk.get(key) ?? null, setItem: (key: string, value: string) => { disk.set(key, value) }, removeItem: (key: string) => { disk.delete(key) }
}
test('#574 the notes row\'s line is not written on this computer\'s disk, and one an earlier version wrote goes', async () => {
  const { learnNotesPreview, notesRowState } = await import('../../src/renderer/src/dialogs/notes-row-state')
  learnNotesPreview('u1', { updated: { seconds: 1_790_000_000, nanoseconds: 0 } as never, line: '비밀번호 힌트' })
  assert.equal(notesRowState('u1').line, '비밀번호 힌트', 'the row still shows it')
  assert.deepEqual(JSON.parse(disk.get('morse.notesRow.u1')!), { at: 1_790_000_000_000 })
  disk.set('morse.notesRow.u2', JSON.stringify({ pinned: false, at: 5, line: '예전에 적은 것' }))
  assert.deepEqual(notesRowState('u2'), { pinned: false, pinnedAt: 0, at: 5, line: '' })
  assert.deepEqual(JSON.parse(disk.get('morse.notesRow.u2')!), { pinned: false, at: 5 })
})

test('#574 an account that leaves this computer takes what the window kept for it', async () => {
  const { forgetAccountWindowValues } = await import('../../src/renderer/src/app/account-window-values')
  const { notesRowState } = await import('../../src/renderer/src/dialogs/notes-row-state')
  const { inquiryRowState } = await import('../../src/renderer/src/dialogs/inquiry-row-state')
  const { recordReaction } = await import('../../src/renderer/src/history/recent-reactions')
  const { takeJoinApprovedLine } = await import('../../src/renderer/src/channels/join-approved-line')
  for (const uid of ['u3', 'u4']) {
    disk.set(`morse.notesRow.${uid}`, JSON.stringify({ pinned: false })); disk.set(`morse.inquiryRows.${uid}`, JSON.stringify({ 'subscriber:ch1_x': { muted: true } }))
    recordReaction(uid, '🔥', false); takeJoinApprovedLine(uid, 'ch1', true)
  }
  assert.equal(inquiryRowState('u3', 'subscriber:ch1_x').muted, true)
  forgetAccountWindowValues('u3')
  assert.deepEqual([...disk.keys()].filter(key => key.endsWith('.u3')), [])
  assert.deepEqual([notesRowState('u3').pinned, inquiryRowState('u3', 'subscriber:ch1_x').muted], [true, false], 'and what it held in memory')
  assert.equal([...disk.keys()].filter(key => key.endsWith('.u4')).length, 4, 'another account keeps its own')
})

test('#574 the channels tab is left out of screenshots while it shows a post of a channel that is not public', () => {
  const { channelFeedProtected } = protection
  const home = (posts: string[], listed = true) => ({ posts: posts.map(channelId => ({ channelId })), channels: ['open', 'closed', 'new'].map(id => ({ id, listed })) })
  const items = [{ id: 'open', type: 'public' }, { id: 'closed', type: 'private' }]
  assert.equal(channelFeedProtected(home(['open']), items), false)
  assert.equal(channelFeedProtected(home(['open', 'closed']), items), true)
  assert.equal(channelFeedProtected(home(['new']), items), true, 'one not known to be public')
  assert.equal(channelFeedProtected(home(['closed'], false), items), false, 'shown to everyone: a promoted post')
  assert.equal(channelFeedProtected(null, items), false)
  const hook = source('src/renderer/src/app/content-protection.ts')
  assert.match(hook, /section === 'channels' && !explore && channelFeedProtected\(snapshot\.channelHome, snapshot\.channels\?\.items\)/)
  assert.match(source('src/renderer/src/channels/channel-stories.tsx'), /useProtectedLayer\(copyProtected\)/, 'its story opened from the tab')
  assert.match(source('src/renderer/src/channels/channel-home.tsx'), /<article className="channel-home-post" data-copy-protected=\{copyProtected \|\| undefined\}/)
})

test('#557 a video has the one play mark in the feed\'s card, the channel\'s post and its tile', () => {
  for (const [file, mark] of [['channel-home.tsx', 'channel-home-post-video'], ['channel-section.tsx', 'channel-post-play'], ['channel-section.tsx', 'channel-tile-play'], ['feed-pages.tsx', 'channel-home-post-video']] as const)
    assert.match(source(`src/renderer/src/channels/${file}`), new RegExp(`className="${mark}"><Play size=\\{\\d+\\} fill="currentColor" /></span>`), `${file} ${mark}`)
})
