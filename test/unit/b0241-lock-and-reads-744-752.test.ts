import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { EventReminders } from '../../src/main/accounts/event-reminders'
import { AccountToolsApi } from '../../src/main/api/account-tools'
import { TwoStepSettingsApi } from '../../src/main/api/two-step-settings'
import { AccountNotifications } from '../../src/main/messaging/notifications'
import { defaultReactionSettings, ReactionNotifications } from '../../src/main/messaging/reaction-notifications'
import { OutboxPump, type AccountAuthorization } from '../../src/main/messaging/outbox'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { executeReadReceipt } from '../../src/main/storage/read-receipt-table'
import type { StoredReadReceipt } from '../../src/main/storage/read-receipt-protocol'
import { setLanguage } from '../../src/shared/i18n'
import { defaultPreferences } from '../../src/shared/model'

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const session = readFileSync('src/main/accounts/session.ts', 'utf8'), main = readFileSync('src/main/index.ts', 'utf8')

// #744 (review 12-24): locking, unlocking, sleeping or waking the computer took back every notification shown — updateScreenProtection
// ran the preferences' own path, which pauses first. tdesktop takes one back only when its message is read, deleted or edited
// (notifications_manager.cpp:588-633); the lock changes what a notification says, not whether it stands (:1099-1103).
const doc = { name: `${documents}/chats/c1/messages/m1`, updateTime: { seconds: '2', nanos: 0 }, fields: { createdAt: { timestampValue: { seconds: '1750000000', nanos: 0 } },
  senderId: { stringValue: 'peer' }, type: { stringValue: 'text' }, text: { stringValue: 'hello' }, status: { stringValue: 'sent' } } } as unknown as FirestoreDocument
const dialog = (more: Record<string, unknown> = {}) => ({ summary: { id: 'c1', version: '1:0', kind: 'direct', title: 'peer', participantUids: ['me', 'peer'], preview: '', unreadCount: 1,
  markedUnread: false, readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null, ...more },
  cutoff: null, participantNames: { me: '나', peer: 'peer' }, accountUid: 'me' }) as unknown as ReadDialog
const world = () => {
  const state = { asleep: false, appLocked: false, shows: true, withdrawn: [] as string[] }
  const host = { preferences: () => ({ ...defaultPreferences, showNotificationPreview: true, ...(state.shows ? {} : { messageNotifications: false, showNotifications: false, desktopNotify: false }) }),
    locked: () => state.asleep, dropped: () => state.asleep, hidden: () => state.appLocked, foreground: () => false, appActive: () => false,
    show: () => () => {}, open: () => {}, report: () => {}, withdrawn: (reason: string) => { state.withdrawn.push(reason) } }
  return { state, host }
}
async function messageShown() {
  const { state, host } = world()
  const reader = { query: async () => [doc], watch: () => () => {} } as unknown as FirestoreReader
  const notifications = new AccountNotifications('me', new AbortController().signal, () => ({ ready: true, reader, dialogs: new Map([['c1', dialog()]]) }), host as never, async () => true)
  notifications.receive({ chatId: 'c1', id: 'm1' } as never)
  await sleep(600)
  return { state, notifications }
}

test('#744 the computer locked, asleep and awake again takes no message notification back; the app locked takes its words', async () => {
  const a = await messageShown()
  try {
    a.notifications.resume('lock' as never)
    a.state.asleep = true; a.notifications.resume('lock' as never)
    a.state.asleep = false; a.notifications.resume('lock' as never)
    assert.deepEqual(a.state.withdrawn, [], 'locked, asleep, awake: it stands')
    a.state.asleep = true; a.state.appLocked = true; a.notifications.resume('lock' as never)
    assert.deepEqual(a.state.withdrawn, ['resume:lock:hidden'], 'the app\'s own lock hides what it says, asleep too')
  } finally { await a.notifications.close() }
})

test('#744 a reaction\'s notification goes the same way', async () => {
  const { state, host } = world()
  const mine = { ...doc, fields: { ...(doc as unknown as { fields: object }).fields, senderId: { stringValue: 'me' },
    reactions: { mapValue: { fields: { '👍': { arrayValue: { values: [{ stringValue: 'peer' }] } } } } } } } as unknown as FirestoreDocument
  const reader = { query: async () => [mine], getDocument: async () => null, watch: () => () => {} } as unknown as FirestoreReader
  const rooms = new Map([['c1', dialog({ unseenReaction: { messageId: 'm1', emoji: '👍', reactionVersion: 1, actorUid: 'peer' } })]])
  const reactions = new ReactionNotifications('me', new AbortController().signal, () => ({ ready: true, reader, dialogs: rooms, reactions: { ...defaultReactionSettings, messages: 'everyone' } }) as never,
    host as never, async () => true)
  reactions.receive({ chatId: 'c1', messageId: 'm1', actorUid: 'peer', emoji: '👍', version: 1 })
  await sleep(30)
  state.asleep = true; reactions.resume('lock' as never); state.asleep = false; reactions.resume('lock' as never)
  assert.deepEqual(state.withdrawn, [])
  state.appLocked = true; reactions.resume('lock' as never)
  assert.deepEqual(state.withdrawn, ['reaction:resume:lock:hidden'])
  reactions.close()
})

test('#744 the lock asks for its own look, and a connection that goes away takes none back', () => {
  const protection = main.slice(main.indexOf('function updateScreenProtection'), main.indexOf('function recordUnlockRows'))
  assert.match(protection, /session\.notificationLockChanged\(\)/); assert.doesNotMatch(protection, /notificationPreferencesChanged/)
  assert.equal(session.split('this.notifications.pause()').length - 1, 2, 'only the list cleared and the preferences')
})

// #745: the send box stays open under the computer's lock and while the list listens again; what it shows must still be there.
test('#745 files picked in the send box outlive a paused connection and the computer\'s lock; the app\'s own lock takes them', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'b745-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'a.txt'); writeFileSync(file, 'words')
  const room = { id: 'c1', kind: 'group', participantUids: ['me'], composeAccess: true, canSend: true }
  const pump = new OutboxPump('me', '/nowhere', { signal: new AbortController().signal, storageScope: 'test', sender: { ready: true } } as never, new Promise<void>(() => {}),
    () => ({ ready: true, dialogs: new Map([['c1', room]]), reader: { query: async () => [] } }) as never, () => {}, () => {})
  const inner = pump as unknown as Record<string, unknown>
  inner.opening = Promise.resolve(); inner.initialized = true; inner.repository = { call: async () => [], close: async () => {} }
  t.after(() => pump.close(false))
  const draft = await pump.pickAttachment('c1', 'file', async () => [file])
  assert.ok(draft); assert.equal(pump.hasLeaveAttachment('c1'), true)
  pump.pause(); assert.equal(pump.hasLeaveAttachment('c1'), true, 'paused: still there')
  pump.discardAttachment(undefined, true); assert.equal(pump.hasLeaveAttachment('c1'), false)
  assert.match(session, /if \(byApp\) \{ this\.delivery\.discardAttachment\(undefined, true\); this\.channelInquiries\.dropAttachments\(\) \}\n\s+if \(this\.locked === locked\) return/)
  assert.equal(main.split('.setLocked(screenLocked, Boolean(appLock?.locked))').length - 1, 2)
  const inquiries = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.doesNotMatch(inquiries.slice(inquiries.indexOf('  setLocked('), inquiries.indexOf('  close(): void {', inquiries.indexOf('  setLocked('))), /attachments\.clear/)
})

// #746: the newest message read was deleted before the read reached the server: it refused that one, and the row then held back
// every message before it, so the count stayed.
test('#746 a refused read does not hold back the message before it; one read stays read', () => {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE read_receipts (chat_id TEXT PRIMARY KEY, observed TEXT NOT NULL, confirmed TEXT, pending INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '')`)
  const at = (seconds: number, id: string) => ({ seconds, nanoseconds: 0, id }), row = () => (executeReadReceipt(db, { kind: 'read-list' }) as StoredReadReceipt[])[0]!
  const gone = at(1700000009, 'm9'), before = at(1700000008, 'm8')
  executeReadReceipt(db, { kind: 'read-enqueue', chatId: 'c1', target: gone })
  executeReadReceipt(db, { kind: 'read-enqueue', chatId: 'c1', target: before })
  assert.equal(row().observed.id, 'm9', 'while it is on its way the newer one stands')
  executeReadReceipt(db, { kind: 'read-reject', chatId: 'c1', through: gone, reason: 'rejected' } as never)
  assert.equal(row().pending, false)
  executeReadReceipt(db, { kind: 'read-enqueue', chatId: 'c1', target: gone })
  assert.equal(row().pending, false, 'the refused one itself is not sent again')
  executeReadReceipt(db, { kind: 'read-enqueue', chatId: 'c1', target: before })
  assert.deepEqual([row().observed.id, row().pending, row().reason], ['m8', true, ''], 'the one before it is read')
  executeReadReceipt(db, { kind: 'read-confirm', chatId: 'c1', cursor: { at: 1700000008000, id: 'm8' } })
  executeReadReceipt(db, { kind: 'read-enqueue', chatId: 'c1', target: at(1700000007, 'm7') })
  assert.deepEqual([row().observed.id, row().pending], ['m8', false])
})

// #748: an event's message deleted from another device, or its room cleared or left, still rang here.
test('#748 a reminder whose message is gone does not ring; one that cannot be asked about does', async () => {
  const rung: string[] = [], removed: string[] = []
  const answers: Record<string, () => Promise<boolean>> = { gone: async () => true, there: async () => false, unknown: async () => { throw new Error('no connection') } }
  const reminders = new EventReminders((async (command: { kind: string; id?: string }) => { if (command.kind === 'event-reminder-remove') removed.push(command.id!); return command.kind === 'event-reminders' ? [] : undefined }) as never,
    { locked: () => false, gone: (reminder: { id: string }) => answers[reminder.id]!(), show: (content: { chatId: string }) => { rung.push(content.chatId); return () => {} }, open: () => {} } as never)
  for (const id of ['gone', 'there', 'unknown']) (reminders as unknown as { arm(value: object): void }).arm({ id, chatId: id, title: '회의', eventStart: Date.now() + 60_000, fireAt: Date.now() + 20 })
  await sleep(120)
  assert.deepEqual(rung.sort(), ['there', 'unknown']); assert.ok(removed.includes('gone'), 'and it is forgotten')
  reminders.close()
  assert.match(session, /gone: reminder => this\.eventGone\(reminder\.chatId, reminder\.id\)/)
  const body = session.slice(session.indexOf('private async eventGone('), session.indexOf('scheduleEventReminder(request'))
  for (const part of [/this\.status !== 'ready' \|\| !this\.chatsCurrent \|\| !reader\) return false/, /!dialog \|\| this\.hiddenMessages\.has/, /revokedForAll/, /if \(!doc\) return false/, /withinCutoff\(message\.position, dialog\.cutoff\)/]) assert.match(body, part)
})

// #751: the answer to a password change was lost: it said it failed, while the new password was already in force.
test('#751 a password change whose answer is lost is settled by asking for the new password once', async () => {
  setLanguage('ko')
  const lost = () => new MorseCallableFailure('unknown', 'UNAVAILABLE'), wrong = () => new MorseCallableFailure('answered', 'PERMISSION_DENIED', 'password-wrong')
  const run = async (check: () => void) => {
    const api = new TwoStepSettingsApi('uid', { storageScope: 'session-1:uid' } as never, () => {}, async () => ({})) as unknown as { api: Record<string, unknown>; state: unknown; update(request: object): Promise<Record<string, unknown>> }
    const { TwoStepFailure } = await import('../../src/main/api/two-step')
    const failure = (error: MorseCallableFailure) => new (TwoStepFailure as unknown as new (reason: string, retry?: number, uncertain?: boolean) => Error)(error.reason || 'unknown', 0, error.uncertain)
    const calls: string[] = []
    api.api = { change: async () => { calls.push('change'); throw failure(lost()) }, verify: async (password: string) => { calls.push(`verify ${password}`); try { check() } catch (error) { throw failure(error as MorseCallableFailure) } } }
    api.state = async () => ({ available: true, enabled: true, hint: 'h', resetAt: null })
    return { outcome: await api.update({ action: 'change', current: 'old-pass', password: 'new-pass', hint: 'h' }), calls }
  }
  const done = await run(() => {})
  assert.deepEqual([done.outcome.ok, done.calls], [true, ['change', 'verify new-pass']])
  const still = await run(() => { throw wrong() })
  assert.equal(still.outcome.ok, false); assert.notEqual(still.outcome.reason, 'password-maybe-changed'); assert.notEqual(still.outcome.reason, 'password-wrong')
  const unknown = await run(() => { throw lost() })
  assert.deepEqual([unknown.outcome.ok, unknown.outcome.reason, unknown.outcome.message], [false, 'password-maybe-changed', '비밀번호가 이미 바뀌었을 수 있어요. 새 비밀번호를 먼저 넣어 보세요.'])
})

// #752: a second export inside the server's hour said it could not be prepared.
test('#752 an export asked for again within the hour says so', async () => {
  setLanguage('ko')
  const ask = (error: Error) => { const api = new AccountToolsApi('me', {} as AccountAuthorization, () => true); (api as unknown as Record<string, unknown>).call = async () => { throw error }; return api.requestDataExport() }
  await assert.rejects(ask(new MorseCallableFailure('answered', 'RESOURCE_EXHAUSTED')), /최근에 요청했어요\. 1시간 후 다시 시도해 주세요\./)
  await assert.rejects(ask(new MorseCallableFailure('unknown', 'UNAVAILABLE')), /데이터를 준비하지 못했습니다/)
})

// Review 12-24: the app locked under the computer's lock found setLocked with nothing to do, and an inquiry's and an event's notice kept their words.
test('#744 the app locked while the computer already is takes an inquiry\'s and an event\'s words too', async () => {
  const { AccountSession } = await import('../../src/main/accounts/session'), told: string[] = [], one = (name: string) => ({ lockChanged: () => { told.push(name) } })
  AccountSession.prototype.notificationLockChanged.call({ notifications: { resume: (why: string) => { told.push(why) } }, inquiryNotifications: one('inquiry'), channelNewPosts: one('channel'), eventReminders: one('event') } as never)
  assert.deepEqual(told, ['lock', 'inquiry', 'channel', 'event'])
})

// The lock hides the contacts' own names, so a group's notice read again under it had another sender — and was taken for an edit.
test('#744 a group\'s notice stands when its sender\'s name is another under the lock, and goes when its words are', async () => {
  const { state, host } = world(), group = (name: string) => ({ ...dialog({ kind: 'group', title: '모임' }), participantNames: { me: '나', peer: name } }) as unknown as ReadDialog
  let now = group('저장한 이름'), told: (rows: Map<string, FirestoreDocument>) => void = () => {}
  const reader = { query: async () => [doc], watch: (_target: unknown, _signal: unknown, events: { snapshot: typeof told }) => { told = events.snapshot; return () => {} } } as unknown as FirestoreReader
  const notifications = new AccountNotifications('me', new AbortController().signal, () => ({ ready: true, reader, dialogs: new Map([['c1', now]]) }), host as never, async () => true)
  try {
    notifications.receive({ chatId: 'c1', id: 'm1' } as never); await sleep(600)
    const with_ = (fields: object): Map<string, FirestoreDocument> => new Map([[doc.name, { ...doc, fields: { ...(doc as unknown as { fields: object }).fields, ...fields } } as unknown as FirestoreDocument]])
    now = group('방에 적힌 이름'); told(with_({ reactions: { mapValue: { fields: { '👍': { arrayValue: { values: [{ stringValue: 'other' }] } } } } } })); assert.deepEqual(state.withdrawn, [], 'a reaction under the lock')
    told(with_({ text: { stringValue: 'hello again' } })); assert.deepEqual(state.withdrawn, ['watch:edited'])
  } finally { await notifications.close() }
})

test('#745 the chat opened again after its list failed keeps what was picked for it; another one lets it go', async () => {
  const { AccountSession } = await import('../../src/main/accounts/session'), cleared: unknown[] = []
  const open = (id: string): void => { assert.throws(() => (AccountSession.prototype as unknown as { openHistory(dialog: unknown): void }).openHistory.call({ clearHistory: (...args: unknown[]) => { cleared.push(args[2]) }, showChatPresence() {}, reader: null,
    delivery: { hasLeaveAttachment: (chat: string) => chat === 'c1', settleMoves() {} } }, { summary: { id } })) }
  open('c1'); open('c2'); assert.deepEqual(cleared, [true, false])
})
