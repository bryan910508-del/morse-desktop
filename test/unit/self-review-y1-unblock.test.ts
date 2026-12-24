import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ContactsSession } from '../../src/main/accounts/contacts'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { blockedPeerOf } from '../../src/shared/account-tools'

// Self-review 11-20 18:4x (Y1 · «차단 해제» · drop, f69c8bb..85405d2), CONFIRMED:
//  #1 the list was read once per screen: not read yet (or a failed read) refused nothing — a schedule went into the queue;
//  #2 a block or unblock on another device did not reach an open chat or box;
//  #4 an unblock whose reload failed left «차단 해제» in place.
// tdesktop keeps a user's isBlocked from the server's updates (updatePeerBlocked) — so here main listens to
// users/{me}/blocked, as it listens to the account's contacts, and the field, the drop and the share box read that.
const me = 'me1'
const doc = (name: string): FirestoreDocument =>
  ({ name, updateTime: { seconds: '1', nanos: 0 }, createTime: { seconds: '1', nanos: 0 }, fields: {} } as unknown as FirestoreDocument)
const rows = (...docs: FirestoreDocument[]): Map<string, FirestoreDocument> => new Map(docs.map(item => [item.name, item]))
const blockedRow = (uid: string): FirestoreDocument => doc(`${documents}/users/${me}/blocked/${uid}`)

function session() {
  const targets: { collection: string; events: WatchEvents; stopped: boolean }[] = []
  const reader = {
    watch(target: { query?: { structuredQuery?: { from?: { collectionId: string }[] } }; documents?: unknown }, _signal: AbortSignal, events: WatchEvents) {
      const entry = { collection: target.query?.structuredQuery?.from?.[0]?.collectionId ?? 'documents', events, stopped: false }
      targets.push(entry)
      return () => { entry.stopped = true }
    },
    close() {}
  } as unknown as FirestoreReader
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) }
  let changes = 0
  const contacts = new ContactsSession(me, auth, () => { changes++ }, (async () => []) as never, () => {}, () => reader)
  contacts.connection(true)
  return { contacts, targets, changes: () => changes }
}

test('#2 · #4: main listens to the people this account blocked; every change reaches the snapshot', () => {
  const { contacts, targets, changes } = session()
  const blocked = targets.find(target => target.collection === 'blocked')
  assert.ok(blocked, 'users/{me}/blocked is listened to')
  assert.equal(contacts.snapshot.blocked, null, 'not read yet: unknown, not «nobody»')
  const before = changes()
  blocked!.events.snapshot(rows(blockedRow('u2'), blockedRow('u1')))
  assert.deepEqual(contacts.snapshot.blocked, ['u1', 'u2'])
  assert.ok(changes() > before, 'the screen hears it')
  blocked!.events.snapshot(rows(blockedRow('u1')))
  assert.deepEqual(contacts.snapshot.blocked, ['u1'], 'an unblock anywhere — this device or another — shows at once')
})

test('#1: what was read stays through a reconnect; a list never read stays unknown', () => {
  const { contacts, targets } = session()
  targets.find(target => target.collection === 'blocked')!.events.snapshot(rows(blockedRow('u1')))
  contacts.connection(false)
  assert.deepEqual(contacts.snapshot.blocked, ['u1'], 'a reconnect does not forget the list')
  contacts.connection(true)
  assert.deepEqual(contacts.snapshot.blocked, ['u1'])
})

test('the field\'s person: a uid from the listened list', () => {
  assert.equal(blockedPeerOf({ kind: 'direct', participantUids: [me, 'u1'] }, me, ['u1']), 'u1')
  assert.equal(blockedPeerOf({ kind: 'secret', participantUids: ['u1', me] }, me, ['u1']), 'u1')
  assert.equal(blockedPeerOf({ kind: 'direct', participantUids: [me, 'u2'] }, me, ['u1']), null)
  assert.equal(blockedPeerOf({ kind: 'group', participantUids: [me, 'u1'] }, me, ['u1']), null)
  assert.equal(blockedPeerOf({ kind: 'direct', participantUids: [me] }, me, ['u1']), null)
  assert.equal(blockedPeerOf({ kind: 'direct', participantUids: [me, 'u1'] }, me, null), null)
})

test('#1: the screens read the listened list; the share box waits for it before it writes, and reads it when pressed', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  const box = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8')
  const store = readFileSync('src/renderer/src/app/blocked-users.ts', 'utf8')
  assert.match(store, /export function useBlockedUids\(accountUid: string\)/)
  assert.match(store, /export function blockedUidsNow\(accountUid: string\)/)
  for (const [name, source] of [['compose', compose], ['history-widget', widget], ['share-box', box]] as const) {
    assert.doesNotMatch(source, /loadBlockedUsers|useBlockedUsers/, `${name} reads the listened list, not a read of its own`)
  }
  assert.match(compose, /blockedPeerOf\(dialog, accountUid, useBlockedUids\(accountUid\)(, pendingPeer)?\)/)
  // P1 (11-29, hook-order.test.ts): the history asks for the list on every render, then its chain uses it.
  assert.match(widget, /const blockedUids = useBlockedUids\(accountUid\)\n[^\n]*blockedPeerOf\(dialog, accountUid, blockedUids(, pending\?\.peerUid \?\? null)?\)/)
  // Not read yet: the box holds the write until the list is here, and says why when it does not come.
  assert.match(box, /await waitFor\(\(\) => blockedUidsNow\(accountUid\)/)
  assert.match(box, /tr\('차단 목록을 불러오지 못했습니다\.'\)/)
  const submit = box.slice(box.indexOf('async function submit('), box.indexOf('async function savedReady('))
  assert.ok(submit.includes('if (await refuseBlocked()) return'), 'submit waits for the check')
  assert.ok(submit.indexOf('if (await refuseBlocked()) return') < submit.indexOf('setForwardDraftDrop'), 'before any write')
  const schedule = box.slice(box.indexOf('async function scheduleSheet('), box.indexOf('const openSendMenu'))
  assert.ok(schedule.includes('if (await refuseBlocked()) return'), 'the schedule waits for the check')
  assert.ok(schedule.indexOf('if (await refuseBlocked()) return') < schedule.indexOf('scheduleForwardSheet'), 'before the queue')
})

// Review 11-20 18:5x (#8): tdesktop's isBlocked looks at the person, not the room (history_widget.cpp :6844) — so a 1:1
// not made yet (openContactChat, a group member's «메시지 보내기») with a person this account blocked shows «차단 해제»
// too, and its first message (the field, the drop) is not sent.
test('#8: a 1:1 not made yet is judged by the person it opens to', () => {
  assert.equal(blockedPeerOf(null, me, ['u1'], 'u1'), 'u1')
  assert.equal(blockedPeerOf(null, me, ['u1'], 'u2'), null)
  assert.equal(blockedPeerOf(null, me, ['u1'], null), null)
  assert.equal(blockedPeerOf(null, me, null, 'u1'), null, 'not read yet')
  assert.equal(blockedPeerOf({ kind: 'group', participantUids: [me, 'u1'] }, me, ['u1'], 'u1'), null, 'a room that exists decides')
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(compose, /const pendingPeer = useDesktop\(snapshot => snapshot\?\.pendingDirects\.find\(item => item\.chatId === chatId\)\?\.peerUid \?\? null\)/)
  assert.match(compose, /blockedPeerOf\(dialog, accountUid, useBlockedUids\(accountUid\), pendingPeer\)/)
  assert.match(widget, /const blockedUids = useBlockedUids\(accountUid\)\n[^\n]*blockedPeerOf\(dialog, accountUid, blockedUids, pending\?\.peerUid \?\? null\)/)
})
