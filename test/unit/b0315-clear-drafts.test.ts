import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CloudDrafts, type CloudDraftSource } from '../../src/main/accounts/cloud-drafts'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Backlog #166 G16 Desktop (review 12-03 10:4x; plan reports/desktop/2026-12-03-plan-166-g16-clear-drafts.md): «모든 초안
// 지우기» — every chat's unsent text and reply target on this device, and the account's copies (users/{uid}/composerDrafts,
// B530) for its other devices, as Telegram's messages.clearAllDrafts (TA DataSettingsActivity.java:200). The cloud copies
// go the way one blank draft goes (a blank copy deletes the document), several at a time; one that cannot go now goes when
// the account listens again (retryNow). Story reply drafts are left (the review decided 10:4x).
const doc = (chatId: string, text: string): FirestoreDocument => ({ name: `${documents}/users/me/composerDrafts/${chatId}`, fields: { text: { stringValue: text } }, updateTime: '2026-12-03T01:00:00Z' } as unknown as FirestoreDocument)
function drafts(fail: Set<string> = new Set()) {
  const writes: [string, string][] = []
  let running = 0, most = 0
  let snapshot: ((rows: Iterable<FirestoreDocument>) => void) | null = null
  const source: CloudDraftSource = {
    watch: (_target, take) => { snapshot = take; return () => {} },
    write: async (chatId, text) => {
      running++; most = Math.max(most, running)
      await new Promise(resolve => setTimeout(resolve, 2))
      running--
      if (fail.has(chatId)) throw new Error('offline')
      writes.push([chatId, text]); return 1n as never
    },
    close: () => {}
  }
  const cloud = new CloudDrafts('me', () => source, () => {}, {
    state: async () => ({ text: '', synced: null, editedAt: null }), adopt: async () => {}, markSynced: async () => {}, unsynced: async () => [],
    open: () => false, show: () => {}, eligible: chatId => !chatId.startsWith('secret_'), clearedAt: async () => null
  }, () => 0, 1000)
  cloud.resume()
  return { cloud, writes, most: () => most, rows: (rows: FirestoreDocument[]) => snapshot!(rows) }
}

test('C-1 every copy the account holds and every chat cleared here goes blank, a few at a time', async () => {
  const d = drafts()
  d.rows(Array.from({ length: 20 }, (_, i) => doc(`c${i}`, `t${i}`)))
  // Rehearsal -3 security pass: the local clear is handed in (it keeps the time of the clear).
  const result = await d.cloud.clearAll(async () => ({ chats: ['local1', 'c3', 'secret_x'], clearedAt: 0 }))
  assert.deepEqual(result, { cleared: 21, left: 0 })
  assert.equal(d.writes.length, 21)
  assert.ok(d.writes.every(([, text]) => text === ''), 'a blank copy deletes the document')
  assert.ok(!d.writes.some(([chatId]) => chatId === 'secret_x'), 'a secret chat has no cloud copy')
  assert.ok(d.most() <= 8 && d.most() > 1, `several at a time, at most 8 (was ${d.most()})`)
})

test('C-2 one that cannot go now is counted left and goes when the account listens again', async () => {
  const fail = new Set(['c1'])
  const d = drafts(fail)
  d.rows([doc('c0', 'a'), doc('c1', 'b')])
  assert.deepEqual(await d.cloud.clearAll(async () => ({ chats: [], clearedAt: 0 })), { cleared: 1, left: 1 })
  fail.clear(); d.cloud.retryNow()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.ok(d.writes.some(([chatId, text]) => chatId === 'c1' && text === ''))
})

test('C-3 wired: one store command for this device, the session, the window\'s row behind a question; story replies kept', () => {
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.match(worker, /case 'drafts-clear': \{/)
  assert.match(worker, /DELETE FROM local_drafts; DELETE FROM reply_drafts;/)
  assert.doesNotMatch(worker.slice(worker.indexOf("case 'drafts-clear': {"), worker.indexOf("case 'drafts-clear': {") + 600), /story_reply/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /async clearAllDrafts\(\): Promise<\{ cleared: number; left: number \}>/)
  // Review 12-03 16:2x: the clear's mark goes with it.
  assert.match(session, /await this\.cloudDrafts\.clearAll\(mark => this\.delivery\.clearDrafts\(mark\)\)/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('clear-all-drafts', uid => \{\n\s+if \(screenLocked\)/)
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /confirmBox\(\{ title: tr\('쓰다 만 글 모두 지우기'\)/)
})
