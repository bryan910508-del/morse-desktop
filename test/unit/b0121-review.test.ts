import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountNotifications, type NotificationActions } from '../../src/main/messaging/notifications'
import { AccountSession } from '../../src/main/accounts/session'
import { defaultPreferences, type MessagePosition } from '../../src/shared/model'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// 1-21 release review (review 11-30 10:2x, tree diff 9551dc29 → 027c0eaf, reports/desktop/2026-11-30-0121-release-review.md).
const bar = (): string => readFileSync('src/renderer/src/history/playback-bar.tsx', 'utf8')

// ① #71 dda3111d: the player keeps its own copy of a voice message (`blob`), let go only when it ends — a voice message
// or round video that takes the player over paused the one before and kept its copy for as long as the window lives.
test('① the copy of a voice message taken over by another is let go, as one that ends', () => {
  const source = bar()
  assert.match(source, /function release\(playback: Playback\): void \{/)
  assert.match(source, /if \(current && current\.element !== next\.element\) release\(current\)/)
  assert.match(source, /if \(!element \|\| current\?\.element !== element\) return\n  release\(current\)/)
})

// ② RoundVideo's cleanup ended `video.current` — a DOM ref React has set to null before a passive cleanup runs, so the
// round video stayed the player's after its bubble went, its bar (now in every chat of the account) on a detached video.
test('② a round video whose bubble goes leaves the player, by the element it gave the player', () => {
  const message = readFileSync('src/renderer/src/history/round-video.tsx', 'utf8')
  assert.match(message, /const played = useRef<HTMLVideoElement \| null>\(null\)/)
  assert.match(message, /played\.current\?\.pause\(\); endPlayback\(played\.current\)/)
  assert.match(message, /played\.current = element; startPlayback\(\{ accountUid, chatId, messageId: message\.id, kind: 'round', element, from: playbackFrom\(message, accountUid, roomName\(chatId\)\) \}\)/)
})

// ③ A one-time voice message plays from the room's slot (no copy is made), and before #71 its bubble closed that slot
// when it went; now nothing did — its bytes stayed served under its request until another open or the chat closing.
test('③ a one-time voice message closes the room\'s slot it played from when it ends or fails', () => {
  const source = bar()
  assert.match(source, /blob\?: string; room\?: string; from\?: PlaybackFrom \}/)
  assert.match(source, /if \(playback\.room\) void window\.morse\.closeMedia\(playback\.accountUid, playback\.room\)\.catch\(\(\) => \{\}\)/)
  assert.match(source, /startPlayback\(\{ accountUid, chatId, messageId: message\.id, kind: 'voice', element, blob, from: playbackFrom\(message, accountUid, roomName\(chatId\)\), \.\.\.\(kept \? \{\} : \{ room: requestId \}\) \}\)/)
  assert.match(source, /if \(!kept && !started\) void window\.morse\.closeMedia\(accountUid, requestId\)\.catch\(\(\) => \{\}\)/)
})

// ④ #71 auto-advance: the next voice message is opened by itself, and the room's one media slot (media-session.ts open →
// clear) is taken from a video playing in the viewer. tdesktop's viewer pauses the voice player when a video with sound
// plays (OverlayWidget::playbackPauseMusic, media_view_overlay_widget.cpp:6046-6054), so nothing ends to advance.
test('④ a video with sound playing in a viewer pauses the voice player', () => {
  assert.match(bar(), /export function pausePlayback\(\): void \{ current\?\.element\.pause\(\) \}/)
  for (const file of ['src/renderer/src/media/media-viewer.tsx', 'src/renderer/src/channels/channel-media-viewer.tsx']) {
    const viewer = readFileSync(file, 'utf8')
    assert.match(viewer, /onPlay=\{event => \{ if \(!event\.currentTarget\.muted\) pausePlayback\(\) \}\}/, file)
  }
})

// ⑤ The player stops on a lock or another account (watchAccount) only when the store changes while something plays; a
// voice message still loading when the app locked started after it, under the lock screen.
test('⑤ a voice message that finishes loading after a lock or an account change does not start', () => {
  const source = bar()
  assert.match(source, /const stillHere = \(accountUid: string\): boolean => \{ const snapshot = desktop\.value; return Boolean\(snapshot && !snapshot\.appLock\.locked && snapshot\.activeAccountUid === accountUid\) \}/)
  assert.match(source, /if \(loading !== key \|\| !stillHere\(accountUid\)\) \{ if \(blob\) URL\.revokeObjectURL\(blob\); if \(loading === key\) \{ loading = null; notify\(\) \} if \(!kept\) void window\.morse\.closeMedia\(accountUid, requestId\)\.catch\(\(\) => \{\}\); return \}/)
})

// ⑥ Backlog #56 b363f624 · 4216e264: «읽음» or a reply in one of a chat's notifications takes all of them away
// (clearFromHistory) but read the chat only to the one pressed — the later ones gone, their messages still unread.
// tdesktop reads the history to its end (notificationReplied → sendMessage → readInbox, apiwrap.cpp:3950); here the chat
// is read to the newest of the notifications taken away.
const at = (id: string): number => ({ m1: 1750000200, m2: 1750000210, m3: 1750000220 } as Record<string, number>)[id]!
const name = (id: string): string => `${documents}/chats/c1/messages/${id}`
const doc = (id: string): FirestoreDocument => ({ name: name(id), updateTime: { seconds: '2', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(at(id)), nanos: 0 } }, senderId: { stringValue: 'peer' }, type: { stringValue: 'text' }, text: { stringValue: `글 ${id}` },
    status: { stringValue: 'sent' } } } as unknown as FirestoreDocument)
const dialog = () => ({ summary: { id: 'c1', version: '1:0', kind: 'direct', title: '친구', participantUids: ['me', 'peer'],
  preview: '', unreadCount: 3, markedUnread: false, readPositions: { me: { at: 1750000100_000, id: 'zz' } }, readSync: { status: 'ready' },
  pinned: false, pinVersion: '', muted: false, archived: false, top: null }, cutoff: null, participantNames: { me: '나', peer: '친구' }, accountUid: 'me' }) as unknown as ReadDialog
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const position = (id: string): MessagePosition => ({ seconds: at(id), nanoseconds: 0, id })
function world() {
  const shown: Array<{ actions?: NotificationActions }> = [], read: unknown[] = [], replied: unknown[] = []
  const docs = new Map(['m1', 'm2', 'm3'].map(id => [name(id), doc(id)]))
  const reader = {
    query: async (_parent: string, query: { where: { fieldFilter: { value: { referenceValue: string } } } }) => { const row = docs.get(query.where.fieldFilter.value.referenceValue); return row ? [row] : [] },
    watch: () => () => {}
  } as unknown as FirestoreReader
  const dialogs = new Map([['c1', dialog()]])
  const notifications = new AccountNotifications('me', new AbortController().signal, () => ({ ready: true, reader, dialogs }), {
    preferences: () => ({ ...defaultPreferences, showNotificationPreview: true }), locked: () => false, foreground: () => false, appActive: () => false, canReply: () => true,
    show: (_content, _click, _dismiss, actions) => { shown.push({ actions }); return () => {} },
    open: () => {}, report: () => {}, withdrawn: () => {},
    reply: async (...args) => { replied.push(args) }, read: (...args) => { read.push(args) }
  }, async () => true)
  const deliver = async (...ids: string[]) => { for (const id of ids) { notifications.receive({ chatId: 'c1', id } as never); await sleep(500) } }
  return { shown, read, replied, notifications, deliver }
}

test('⑥-a «읽음» in the first of three notifications reads the chat to the newest of them', async () => {
  const w = world()
  try {
    await w.deliver('m1', 'm2', 'm3')
    assert.equal(w.shown.length, 3)
    w.shown[0]!.actions!.read!()
    assert.deepEqual(w.read, [['c1', position('m3')]])
  } finally { await w.notifications.close() }
})

test('⑥-b a reply in the first answers that message and reads the chat to the newest notified', async () => {
  const w = world()
  try {
    await w.deliver('m1', 'm2', 'm3')
    w.shown[0]!.actions!.reply!('네')
    const [chatId, target, words, readTo] = w.replied[0] as [string, { id: string }, string, MessagePosition]
    assert.deepEqual([chatId, target.id, words, readTo], ['c1', 'm1', '네', position('m3')])
  } finally { await w.notifications.close() }
  const proto = AccountSession.prototype as unknown as { notificationReply(this: unknown, chatId: string, message: { id: string; position: unknown }, text: string, readTo?: unknown): Promise<void> }
  const reads: unknown[] = []
  const owner = { closed: false, locked: false, profile: { uid: 'me' }, contacts: { snapshot: { blocked: [] } }, index: new Map([['c1', { summary: { kind: 'group', participantUids: ['me', 'you'] } }]]),
    delivery: { enqueueNoticeReply: async () => {} }, reads: { observePressed: async (...args: unknown[]) => { reads.push(args); return true } } }
  await proto.notificationReply.call(owner, 'c1', { id: 'm1', position: position('m1') }, '네', position('m3'))
  assert.deepEqual(reads, [['c1', position('m3')]], 'main reads to the position the notifications gave')
})

// ⑦ 55c5b8d2 (#74 ②) put the open group's other members, up to 48, in the 'chat' watch — the first surface, so a group of
// 40–48 others took the watches from the share box's one 1:1 (its «온라인시 보내기»), an open profile and the list's and the
// contacts' dots. Now a group's members come last (surface 'group') and are watched only when all of them fit what is left,
// the header counting only then (else «멤버 N명» alone, never a count of some). tdesktop counts the online among the
// members it holds, a group above chatSizeMax saying its members alone (history_view_top_bar_widget.cpp:1974-1997);
// Telegram-iOS asks the server (messages.getOnlines, ChatOnlineMembers.swift:14) — Morse's server count is the review's P3.
type Surfaces = Map<string, string[]>
const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => `${prefix}${index}`)
const targets = async (): Promise<(surfaces: Surfaces) => { target: string[]; groupCounted: boolean }> => {
  const module = await import('../../src/main/accounts/presence') as unknown as { watchTargets?: (surfaces: Surfaces) => { target: string[]; groupCounted: boolean } }
  assert.equal(typeof module.watchTargets, 'function', 'watchTargets')
  return module.watchTargets!
}

// 2-18 (#74 ③, contracts/group-presence-next.md §5): the lists keep 48 places of their own, so the group's members take the
// open side's places left after the share box's 1:1, the open 1:1, a profile and the member rows.
test('⑦-a a group\'s members come after the open side\'s one-person watches, all of them or none; the lists keep theirs', async () => {
  const of = await targets()
  const fits = of(new Map([['share', ['s']], ['profile', ['p']], ['dialogs', ids('d', 10)], ['group', ids('g', 40)]]))
  assert.deepEqual(fits, { target: ['s', 'p', ...ids('g', 40), ...ids('d', 10)], groupCounted: true })
  const shared = of(new Map([['share', ['s']], ['dialogs', ['d0', 'g1']], ['group', ids('g', 30)]]))
  assert.deepEqual(shared, { target: ['s', ...ids('g', 30), 'd0'], groupCounted: true })
  assert.deepEqual(of(new Map([['share', ['s']], ['dialogs', ['d0']], ['group', ids('g', 48)]])), { target: ['s', 'd0'], groupCounted: false })
  assert.deepEqual(of(new Map([['group', ids('g', 48)]])), { target: ids('g', 48), groupCounted: true })
})

test('⑦-b the open chat\'s 1:1 peer is a one-person watch; a group\'s members are the group surface', () => {
  const proto = AccountSession.prototype as unknown as { showChatPresence?(this: unknown, chatId: string): void; directPeers(this: unknown, chatIds: string[]): string[] }
  assert.equal(typeof proto.showChatPresence, 'function', 'showChatPresence')
  const calls: unknown[] = []
  const owner = { profile: { uid: 'me' }, presence: { setPeers: (surface: string, uids: string[]) => { calls.push([surface, uids]) }, setGroupCount: () => {} },
    index: new Map([['g', { summary: { id: 'g', kind: 'group', participantUids: ['me', 'a', 'b'] } }], ['d', { summary: { id: 'd', kind: 'direct', participantUids: ['me', 'x'] } }]]),
    directPeers: proto.directPeers, followContentReads: () => {} }
  proto.showChatPresence!.call(owner, 'g')
  proto.showChatPresence!.call(owner, 'd')
  assert.deepEqual(calls, [['chat', []], ['group', ['a', 'b']], ['chat', ['x']], ['group', []]])
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(this\.selected && this\.presence\) this\.showChatPresence\(this\.selected\.dialog\.summary\.id\)/)
  assert.match(session, /this\.presence\?\.setPeers\('chat', \[\]\); this\.presence\?\.setPeers\('group', \[\]\)/)
})

test('⑦-c the header counts a group only when main watches all of it', () => {
  const hook = readFileSync('src/renderer/src/app/presence.ts', 'utf8')
  assert.match(hook, /useDesktop\(snapshot => snapshot\?\.groupOnlineCounted \? groupOnlineCount\(peers, snapshot\.presence\) : 0\)/)
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /groupOnlineCounted: appLocked \|\| !active \? false : active\.presence\.groupOnlineCounted\(\)/)
})

// The watches stayed while locked or after another account became the active one: the list rebuild put the open chat's
// people back in (session.ts rebuild), and each one asked writes a viewer entry on the server.
test('⑦-d a lock or another account lets go of every watch, and none is taken until it is shown again', async () => {
  const module = await import('../../src/main/accounts/presence') as unknown as { AccountPresence: { prototype: object } }
  const stopped: string[] = []
  let changed = 0
  const presence = Object.assign(Object.create(module.AccountPresence.prototype), {
    uid: 'me', closed: false, watching: true, groupCounted: false, groupCount: { setFront: () => {}, close: () => {} }, changed: () => { changed++ },
    surfaces: new Map([['chat', ['a']], ['dialogs', ['b']]]), watched: new Map([['a', () => stopped.push('a')], ['b', () => stopped.push('b')]]),
    values: new Map([['a', { s: 'online' }], ['b', { s: 'present', t: 5 }]]), resolving: new Set(), held: { forget: () => {}, start: () => {} }, ordered: new Set(), stopOrder: null,
    db: () => { throw new Error('asked for a watch while not shown') }
  }) as { setWatching?(on: boolean): void; setPeers(surface: string, uids: string[]): void; watched: Map<string, unknown>; values: Map<string, unknown> }
  assert.equal(typeof presence.setWatching, 'function', 'setWatching')
  presence.setWatching!(false)
  assert.deepEqual(stopped.sort(), ['a', 'b'])
  assert.equal(presence.watched.size, 0)
  assert.deepEqual([...presence.values.keys()], ['b'], 'an «online» nobody refreshes is not kept')
  assert.ok(changed > 0)
  presence.setPeers('group', ['c', 'd'])
  assert.equal(presence.watched.size, 0)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /session\.presence\.setWatching\(!screenLocked && session\.profile\.uid === activeUid\)/)
})
