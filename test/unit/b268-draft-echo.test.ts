import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { CloudDrafts, type CloudDraftHost, type CloudDraftSource } from '../../src/main/accounts/cloud-drafts'
import { documents, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'

// #268 (contract B530-cloud-drafts §11 ⑧, 12-07): a draft still as it last matched the server is not this device's text —
// an open room follows a newer copy, leaving does not send it up, and a deletion clears it. Only text changed on this
// device wins over a copy (⑦). Harness as in b530-cloud-drafts.test.ts; its field takes a copy only while empty (the old
// compose.tsx rule), so these show what main does on its own.
const uid = 'u1'
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const settle = async () => { for (let i = 0; i < 5; i++) await sleep(0) }
const seconds = (at: number) => BigInt(at) * 1_000_000_000n
const doc = (chatId: string, text: string, at = 1): FirestoreDocument =>
  ({ name: `${documents}/users/${uid}/composerDrafts/${chatId}`, fields: { text: { stringValue: text } }, updateTime: { seconds: String(at), nanos: 0 } })

interface Write { chatId: string; text: string; resolve(at: bigint): void; reject(error: unknown): void }
// What this device keeps in local_drafts (text, synced, edited_at): shared by two harnesses, it is the app quit and
// started again.
interface Saved { locals: Map<string, string>; synced: Map<string, string>; edited: Map<string, number> }
const onDisk = (from: { locals?: Record<string, string>; synced?: Record<string, string>; edited?: Record<string, number> } = {}): Saved =>
  ({ locals: new Map(Object.entries(from.locals ?? {})), synced: new Map(Object.entries(from.synced ?? {})), edited: new Map(Object.entries(from.edited ?? {})) })
function harness(options: { auto?: boolean; delay?: number; secret?: string[]; open?: string[]; locals?: Record<string, string>; synced?: Record<string, string>; edited?: Record<string, number>; allowed?: () => void; store?: Saved } = {}) {
  const writes: Write[] = [], shown: [string, string, string | null][] = [], saved: [string, string][] = []
  const { locals, synced, edited } = options.store ?? onDisk({ locals: options.locals, synced: options.synced, edited: options.edited })
  let snapshot: ((rows: Iterable<FirestoreDocument>) => void) | null = null, watching = 0, opened = 0, closed = 0, clock = 100
  const targets: WireObject[] = []
  const source = (): CloudDraftSource => {
    opened++
    return {
      watch: (target, next) => { targets.push(target); watching++; snapshot = next; return () => { watching--; snapshot = null } },
      write: (chatId, text) => new Promise<bigint>((resolve, reject) => {
        const write = { chatId, text, resolve, reject }
        writes.push(write)
        if (options.auto !== false) resolve(seconds(++clock))
      }),
      close: () => { closed++ }
    }
  }
  const host: CloudDraftHost = {
    state: async chatId => ({ text: locals.get(chatId) ?? '', synced: synced.get(chatId) ?? null, editedAt: edited.get(chatId) ?? null }),
    adopt: async (chatId, text) => { saved.push([chatId, text]); locals.set(chatId, text); synced.set(chatId, text) },
    markSynced: async (chatId, text) => { synced.set(chatId, text) },
    unsynced: async () => [...locals].filter(([, text]) => text !== '').map(([chatId, text]) => ({ chatId, text, synced: synced.get(chatId) ?? null })),
    open: chatId => options.open?.includes(chatId) ?? false,
    // An open room's field takes a copy only while empty, and saves it as this device's draft (compose.tsx).
    show: (chatId, text, previous) => { shown.push([chatId, text, previous]); if (text && !locals.get(chatId)) locals.set(chatId, text) },
    eligible: chatId => !(options.secret ?? []).includes(chatId)
  }
  const drafts = new CloudDrafts(uid, source, options.allowed ?? (() => {}), host, () => Date.now(), options.delay ?? 30)
  return {
    drafts, writes, shown, saved, locals, synced, edited, targets,
    rows: (...docs: FirestoreDocument[]) => snapshot?.(docs),
    get watching() { return watching }, get opened() { return opened }, get closed() { return closed },
    texts: () => writes.map(write => `${write.chatId}:${write.text}`)
  }
}

// ① The phone typed «A», then «AB»: the open room's field (not empty after «A») did not show «AB», yet it was written down
// as matched. This device's draft must follow «AB» instead — it is still the copy it last matched.
test('R1 an open room\'s untouched draft follows a newer copy; a copy the field refused is not written down as matched', async () => {
  const h = harness({ open: ['c1'] }); h.drafts.resume()
  h.rows(doc('c1', '안녕하')); await settle()
  assert.equal(h.locals.get('c1'), '안녕하', 'the empty field took the first copy')
  h.rows(doc('c1', '안녕하세요 오늘', 2)); await settle()
  assert.equal(h.locals.get('c1'), '안녕하세요 오늘', 'the untouched draft follows the newer copy')
  assert.equal(h.synced.get('c1'), '안녕하세요 오늘')
  assert.deepEqual(h.texts(), [])
  // Text typed here keeps the field; the refused copy is not its last match.
  const t = harness({ open: ['c2'], locals: { c2: 'typed here' }, synced: { c2: 'before' } }); t.drafts.resume()
  t.rows(doc('c2', 'before')); await settle()
  t.rows(doc('c2', 'elsewhere', 2)); await settle()
  assert.equal(t.locals.get('c2'), 'typed here')
  assert.equal(t.synced.get('c2'), 'before', 'a copy the field did not show is not written down as matched')
  h.drafts.close(); t.drafts.close()
})

// ② The phone sends and deletes the copy: the half draft on this device must not go straight back up (cloud-drafts.ts:236).
test('R2 a deletion clears an untouched draft in an open room and sends nothing up', async () => {
  const h = harness({ open: ['c1'] }); h.drafts.resume()
  h.rows(doc('c1', '안녕하')); await settle()
  h.rows(doc('c1', '안녕하세요 오늘', 2)); await settle()
  h.rows(); await settle()
  assert.deepEqual(h.texts(), [], 'nothing goes back up after the other device sent')
  assert.equal(h.locals.get('c1') ?? '', '')
  h.drafts.close()
})

// ③ Leaving the room (or hiding the window) with a draft still as last matched sends nothing over the newer copy
// (cloud-drafts.ts:142; the b530 §11 ⑦ pin narrows to text changed here).
test('R3 leaving a room whose draft is as it last matched sends nothing up', async () => {
  const h = harness({ open: ['c1'], locals: { c1: 'b530 d8' }, synced: { c1: 'b530 d8' } }); h.drafts.resume()
  h.rows(doc('c1', 'b530 d8')); await settle()
  h.rows(doc('c1', '5308', 2)); await settle()
  h.drafts.push('c1'); await settle()
  assert.deepEqual(h.texts(), [], 'a draft this device did not change does not go up over the copy')
  assert.equal(h.locals.get('c1'), '5308')
  h.drafts.close()
})

// Kept: text changed on this device still goes up over a copy when the room is left, and outlives a deletion (⑦).
test('R4 text typed here still goes up over a copy, and a deletion does not clear it', async () => {
  const h = harness({ open: ['c1'], locals: { c1: 'typed here' }, synced: { c1: 'b530 d8' } }); h.drafts.resume()
  h.rows(doc('c1', 'b530 d8')); await settle()
  h.rows(doc('c1', '5308', 2)); await settle()
  h.drafts.push('c1'); await settle()
  assert.deepEqual(h.texts(), ['c1:typed here'])
  const d = harness({ open: ['c2'], locals: { c2: 'mine' }, synced: { c2: 'old' } }); d.drafts.resume()
  d.rows(doc('c2', 'old')); await settle()
  d.rows(); await settle()
  assert.equal(d.locals.get('c2'), 'mine')
  assert.deepEqual(d.texts(), ['c2:mine'])
  h.drafts.close(); d.drafts.close()
})

// ⑤ The field: a copy replaces text still as it last matched (current === previous), not only an empty field.
test('R5 the open field takes a newer copy over text it has not changed', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /if \(event\.text \? current\.trim\(\) !== '' && current !== event\.previous : event\.previous === null \|\| current !== event\.previous \|\| current === ''\) return/)
})
