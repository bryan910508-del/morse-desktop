import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelAdminsReader } from '../../src/main/accounts/channel-admins'
import { ChannelSubscribersReader } from '../../src/main/accounts/channel-subscribers'
import { ChannelJoinRequestsReader } from '../../src/main/accounts/channel-join-requests'

// SR14 #3 (reports/desktop/2026-11-27-sr14-3-surfaces.md §3, review 11-27 10:0x): after an account switch the window that
// opened the leaving account's surfaces is gone, and its closes come after main made the other account active, so 48 of
// the 49 close-* handlers refused them (index.ts) — the leaving account kept its watches open unseen. tdesktop takes the
// whole window layer away on a switch (window_controller.cpp:177 `base::take(_sessionController)` @42f8a36d4) while the
// account's Session stays. The leaving account now closes, in leaveWindow, what each of the window's closes would.

const index = readFileSync('src/main/index.ts', 'utf8')
const read = (name: string): string => readFileSync(`src/main/accounts/${name}`, 'utf8')
const body = (source: string, head: string): string => {
  const start = source.indexOf(head)
  assert.ok(start >= 0, `${head} is there`)
  let depth = 0
  for (let at = source.indexOf('{', start); at < source.length; at++) {
    if (source[at] === '{') depth++
    else if (source[at] === '}' && --depth === 0) return source.slice(start, at + 1)
  }
  throw new Error(`${head} has no end`)
}
const leave = body(read('session.ts'), '  leaveWindow(): void {')

// Each close the window sends, and what the leaving account's leaveWindow does in its place.
const closes: Record<string, RegExp> = {
  'close-inquiry-list': /this\.channelInquiries\.leaveWindow\(\)/,
  'close-inquiry-thread': /this\.channelInquiries\.leaveWindow\(\)/,
  'close-inquiry-search': /this\.channelInquiries\.leaveWindow\(\)/,
  'close-forward-draft-preview': /this\.forwardPreview\.close\(\)/,
  'close-own-story-audio': /this\.ownStories\.leaveWindow\(\)/,
  'close-own-story-video': /this\.ownStories\.leaveWindow\(\)/,
  'close-own-story-photo': /this\.ownStories\.leaveWindow\(\)/,
  'close-own-stories': /this\.ownStories\.leaveWindow\(\)/,
  'close-peer-stories': /this\.peerStories\.leaveWindow\(\)/,
  'close-peer-story-photo': /this\.peerStoryPhoto\.leaveWindow\(\)/,
  'close-peer-story-video': /this\.peerStoryVideo\.leaveWindow\(\)/,
  'close-peer-story-photo-audio': /this\.peerStoryPhotoAudio\.leaveWindow\(\)/,
  'close-space-notes': /this\.spaceNotes\.leaveWindow\(\)/,
  'close-note-edit-comparison': /this\.noteEditComparison\.leaveWindow\(\)/,
  'close-story-view-records': /this\.storyViewRecords\.leaveWindow\(\)/,
  'close-story-hidden-audience': /this\.storyHiddenAudience\.leaveWindow\(\)/,
  'close-channel-photo-clear': /this\.channels\.leaveWindow\(\)/,
  'close-channel-name': /this\.channels\.leaveWindow\(\)/,
  'close-channel-tags': /this\.channels\.leaveWindow\(\)/,
  'close-channel-introduction': /this\.channels\.leaveWindow\(\)/,
  'close-channel-admin-appointment': /this\.channels\.leaveWindow\(\)/,
  'close-channel-admin-removal': /this\.channels\.leaveWindow\(\)/,
  'close-channel-admin-permissions': /this\.channels\.leaveWindow\(\)/,
  'close-channel-admins': /this\.channels\.leaveWindow\(\)/,
  'close-channel-subscribers': /this\.channels\.leaveWindow\(\)/,
  'close-channel-join-requests': /this\.channels\.leaveWindow\(\)/,
  'close-channel-comments': /this\.channels\.leaveWindow\(\)/,
  'close-channel-post-media': /this\.channels\.leaveWindow\(\)/,
  'close-channel-posts': /this\.channels\.leaveWindow\(\)/,
  'close-public-preview-photos': /this\.channelPublicPreview\.leaveWindow\(\)/,
  'close-public-preview-membership': /this\.channelPublicPreview\.leaveWindow\(\)/,
  'close-public-preview-comments': /this\.channelPublicPreview\.leaveWindow\(\)/,
  'close-public-preview-media': /this\.channelPublicPreview\.leaveWindow\(\)/,
  'close-public-channel-preview': /this\.channelPublicPreview\.leaveWindow\(\)/,
  'close-personal-channel': /this\.personalChannels\.leaveWindow\(\)/,
  'close-owned-channels': /this\.personalChannels\.leaveWindow\(\)/,
  'close-channel-home': /this\.channelHome\.leaveWindow\(\)/,
  'close-channel-home-media': /this\.channelHome\.leaveWindow\(\)/,
  'close-channel-category': /this\.channelHome\.leaveWindow\(\)/,
  'close-sticker-pack': /this\.closeStickerPack\(\)/,
  'close-post-likers': /if \(this\.likers\) this\.closePostLikers\(this\.likers\.requestId\)/,
  'close-channel-discovery': /this\.channelDiscovery\.leaveWindow\(\)/,
  'close-contact-search': /this\.contactDiscovery\.leaveWindow\(\)/,
  'close-participants': /if \(this\.participantSelection\) this\.closeParticipants\(this\.participantSelection\.requestId\)/,
  'close-contact-profile': /this\.contacts\.leaveWindow\(\); this\.presence\.setPeers\('profile', \[\]\)/,
  'close-search': /if \(this\.selected\) this\.clearHistory\(\)/,
  'close-history': /if \(this\.selected\) this\.clearHistory\(\)/,
  // #387: the photo viewer's reading past the window goes with the room (clearHistory, below).
  'close-room-media': /if \(this\.selected\) this\.clearHistory\(\)/,
  'close-media': /this\.media\.clear\(\)/,
  'close-round-loop': /this\.roundLoops\.clear\(\)/,
  'close-channel-film': /this\.channelFilms\.clear\(\)/,
  'close-profile-photos': /this\.peerPhotos\.close\(\)/,
}
// Not a surface's close: the «친한 친구» list is read through it (closeFriendsApi.list).
// Not a surface: an action whose name starts so — P2 gaps-11 #3 «close-poll» ends a poll on the server (session.closePoll).
const notCloses = new Set(['close-friend-list', 'close-poll'])

test('every close the window sends has its place in the leaving account\'s leaveWindow', () => {
  const handled = [...index.matchAll(/handle\('(close-[a-z-]+)'/g)].map(match => match[1]).filter(name => !notCloses.has(name))
  assert.deepEqual([...new Set(handled)].sort(), Object.keys(closes).sort(), 'a new close-* handler needs its line here and in leaveWindow')
  for (const [name, done] of Object.entries(closes)) assert.match(leave, done, name)
})

test('each surface closes in its own leaveWindow what the window\'s close would', () => {
  const expect = (file: string, head: string, ...lines: RegExp[]): void => {
    const own = body(read(file), head)
    for (const line of lines) assert.match(own, line, `${file}: ${line}`)
  }
  expect('channel-inquiries.ts', '  leaveWindow(): void {', /this\.closeThread\(\)/, /this\.closeList\(\)/)
  expect('own-stories.ts', '  leaveWindow(): void {', /this\.pause\(\)/)
  expect('peer-stories.ts', '  leaveWindow(): void {', /this\.opened = null/)
  const media = read('peer-story-media.ts')
  assert.equal([...media.matchAll(/  leaveWindow\(\): void \{ if \(this\.selected\) this\.dismiss\(this\.selected\.request\.selectionId\) \}/g)].length, 3, 'photo · video · photo with sound')
  // Rejoin 12-23: #479's dismiss keeps the first page live when the tab is left, so the window leaving closes it outright.
  expect('space-notes.ts', '  leaveWindow(): void {', /this\.pause\(\)/)
  expect('space-note-edit-comparison.ts', '  leaveWindow(): void {', /this\.pause\(\)/)
  expect('story-view-records.ts', '  leaveWindow(): void {', /this\.pause\(\)/)
  expect('story-hidden-audience.ts', '  leaveWindow(): void {', /this\.pause\(\)/)
  expect('channels.ts', '  leaveWindow(): void {',
    /this\.closePhotoClear\(this\.photoClearSelection\.requestId\)/, /this\.closeName\(this\.nameSelection\.requestId\)/,
    /this\.closeTags\(this\.tagsSelection\.requestId\)/, /this\.closeIntroduction\(this\.introductionSelection\.requestId\)/,
    /this\.closeAdminAppointment\(this\.adminAppointmentSelection\.requestId\)/, /this\.closeAdminRemoval\(this\.adminRemovalSelection\.requestId\)/,
    /this\.closeAdminPermissions\(this\.adminPermissionSelection\.requestId\)/,
    /this\.admins\.leaveWindow\(\)/, /this\.subscribers\.leaveWindow\(\)/, /this\.joinRequests\.leaveWindow\(\)/, /this\.posts\.leaveWindow\(\)/)
  expect('channel-posts.ts', '  leaveWindow(): void {', /this\.comments\.leaveWindow\(\)/, /this\.media\.leaveWindow\(\)/, /if \(this\.value\) this\.dismiss\(this\.value\.requestId\)/)
  expect('channel-comments.ts', '  leaveWindow(): void {', /if \(this\.value\) this\.dismiss\(this\.value\.selectionId\)/)
  // #621: the viewer opened from the channels' feed.
  assert.match(read('channel-home.ts'), /  leaveWindow\(\): void \{[^\n]*this\.media\.leaveWindow\(\)[^\n]*this\.close\(\)/)
  expect('channel-post-media.ts', '  leaveWindow(): void {', /if \(this\.value\) this\.dismiss\(this\.value\.selectionId\)/)
  // The preview's own pause lets its photos, membership, comments and media go with it.
  expect('channel-public-preview.ts', '  leaveWindow(): void {', /this\.pause\(\)/)
  assert.match(body(read('channel-public-preview.ts'), '  pause(): void {'), /this\.clearPhotos\(\)[\s\S]*this\.membership\.clear\(\)[\s\S]*this\.media\.clear\(\); this\.comments\.clear\(\)/)
  expect('personal-channel.ts', '  leaveWindow(): void {', /this\.closeCard\(/, /if \(this\.owned\) this\.closeOwned\(this\.owned\.requestId\)/)
  expect('channel-home.ts', '  leaveWindow(): void {', /this\.closeCategory\(\)/, /this\.close\(\)/)
  expect('channel-discovery.ts', '  leaveWindow(): void {', /this\.pause\(\)/)
  expect('contact-discovery.ts', '  leaveWindow(): void {', /if \(this\.owner\) this\.closeSearch\(this\.owner\.id\)/)
  expect('contacts.ts', '  leaveWindow(): void {', /if \(this\.selection\) this\.closeProfile\(this\.selection\.requestId\)/)
})

// The channel owner's lists hold a live watch each; the account that leaves the window lets it go.
for (const [name, make] of [
  ['administrators', (source: never, changed: () => void) => new ChannelAdminsReader('owner', { signal: new AbortController().signal } as never, source, changed)],
  ['subscribers', (source: never, changed: () => void) => new ChannelSubscribersReader('owner', { signal: new AbortController().signal } as never, source, changed)],
  ['join requests', (source: never, changed: () => void) => new ChannelJoinRequestsReader('owner', { signal: new AbortController().signal } as never, source, changed)],
] as const) {
  test(`the ${name} list's watch ends when its account leaves the window`, () => {
    let watching = 0, stopped = 0, changes = 0
    const reader = { watch: () => { watching++; return () => { stopped++ } } }
    const source = ((channelId: string) => ({ doc: { name: `channels/${channelId}`, fields: { ownerId: { stringValue: 'owner' } } }, reader })) as never
    const list = make(source, () => { changes++ }) as { open(request: unknown): void; leaveWindow(): void; snapshot: unknown }
    list.open({ requestId: 'r1', channelId: 'c1' })
    assert.equal(watching, 1); assert.equal(stopped, 0)
    list.leaveWindow()
    assert.equal(stopped, 1, 'the watch ends')
    assert.equal(list.snapshot, null)
    const after = changes
    list.leaveWindow()
    assert.equal(stopped, 1, 'nothing open, nothing more to end'); assert.equal(changes, after)
  })
}

// The account that comes is told at once whether the window reads, instead of waiting for the window's next event
// (updatePresence calls readingActivityChanged only when idle changes, index.ts updatePresence).
test('a switch has every account look again at whether the window reads', () => {
  const handler = body(index, "  handle('switch-account', uid => {")
  // #554: the switch sets the account through windowToAccount (the one way, notifications too).
  assert.match(handler, /windowToAccount\(identifier\(uid\)\)[\s\S]*for \(const session of accounts\.all\) session\.readingActivityChanged\(\)/)
})

test('#387: the room going takes the photo viewer\'s reading past the window with it', () => {
  const session = read('session.ts')
  assert.match(body(session, '  private clearHistory('), /this\.dropRoomMedia\(\)/)
  assert.match(session, /private dropRoomMedia\(\): void \{ this\.roomMedia\?\.close\(\); this\.roomMedia = null \}/)
})
