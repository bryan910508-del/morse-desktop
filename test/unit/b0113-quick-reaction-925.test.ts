import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, test } from 'node:test'
import { quickReactionInput, quickReactionOf, quickReactionValue } from '../../src/shared/reaction-settings'

// #925 (the user, 12-25 16:59; contracts/quick-reaction.md §7): «처음엔 하트로하고, 그다음 말풍선을 더블클릭하면 최근 사용 이모지로».
// Nothing chosen = the reaction this account left last on this device, ❤️ before the first; a chosen one is always that one.
const store = new Map<string, string>(), had = { window: globalThis.window, localStorage: globalThis.localStorage }
let kept: string | null = null, reads = 0, wrote: (string | null)[] = [], down = false
beforeEach(() => {
  store.clear(); kept = null; reads = 0; wrote = []; down = false
  const localStorage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value) }, removeItem: (key: string) => { store.delete(key) } }
  Object.assign(globalThis, { localStorage, window: { morse: {
    quickReaction: async () => { reads++; if (down) throw new Error('offline'); return kept },
    setQuickReaction: async (_uid: string, emoji: string | null) => { wrote.push(emoji); kept = emoji } } } })
})
afterEach(() => { Object.assign(globalThis, had) })
const load = (): Promise<typeof import('../../src/renderer/src/app/quick-reaction')> => import('../../src/renderer/src/app/quick-reaction')
let turn = 0
const account = (): string => `me-${++turn}`

test('QR-1 the stored value: a usable one is the choice, anything else is «not chosen»; removing it is a value the window may ask', () => {
  assert.equal(quickReactionValue('👍'), '👍')
  for (const raw of [undefined, null, '', ' 🔥', 'x'.repeat(33), 7]) assert.equal(quickReactionValue(raw), null)
  assert.equal(quickReactionInput(null), null); assert.throws(() => quickReactionInput(undefined)); assert.throws(() => quickReactionInput(''))
  assert.equal(quickReactionOf(null, null), '❤️'); assert.equal(quickReactionOf(null, '😂'), '😂'); assert.equal(quickReactionOf('👍', '😂'), '👍')
})

test('QR-2 the contract\'s vectors: none → ❤️, the strip\'s own record does not count, 😂 left → 😂, chosen 👍 → 👍, back to «recent» → 😂', async () => {
  const quick = await load(), uid = account(), other = account()
  store.set(`morse.recentReactions.${uid}`, JSON.stringify(['😢']))
  assert.equal(await quick.quickReactionNow(uid), '❤️', 'the first after the update is the heart')
  quick.rememberReaction(uid, '😂'); assert.equal(quick.currentQuickReaction(uid), '😂')
  assert.equal(store.get(`morse.quickReaction.recent.${uid}`), '😂')
  await quick.chooseQuickReaction(uid, '👍'); quick.rememberReaction(uid, '🔥'); assert.equal(quick.currentQuickReaction(uid), '👍'); assert.equal(quick.chosenQuickReaction(uid), '👍')
  await quick.chooseQuickReaction(uid, null); assert.equal(quick.currentQuickReaction(uid), '🔥'); assert.deepEqual(wrote, ['👍', null]); assert.equal(quick.chosenQuickReaction(uid), null)
  assert.equal(await quick.quickReactionNow(other), '❤️', 'another account has its own')
  quick.rememberReaction(uid, ' '); assert.equal(quick.currentQuickReaction(uid), '🔥', 'nothing that cannot be a reaction')
})

test('QR-3 the first double click waits for the account\'s choice, so the chosen one goes; unread, it is the last one', async () => {
  const quick = await load(), uid = account(), away = account()
  kept = '👍'; const first = quick.quickReactionNow(uid); assert.equal(await first, '👍'); assert.equal(await quick.quickReactionNow(uid), '👍'); assert.equal(reads, 1, 'read once')
  down = true; quick.rememberReaction(away, '😮'); assert.equal(await quick.quickReactionNow(away), '😮')
  down = false; kept = '🔥'; assert.equal(await quick.quickReactionNow(away), '🔥', 'and asked again the next time')
})

test('QR-3b the choice is kept on this device too (as Android): the next start, before the answer or offline, still gives it; what a phone changed wins once read', async () => {
  const quick = await load(), uid = account(), started = account(), away = account(), none = account(), settle = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
  const key = (of: string): string => `morse.quickReaction.chosen.${of}`
  await quick.chooseQuickReaction(uid, '👍'); assert.equal(store.get(key(uid)), '👍'); await quick.chooseQuickReaction(uid, null); assert.equal(store.get(key(uid)), '', 'none chosen is known too')
  // A start of the app: only what the device kept.
  store.set(key(away), '👍'); down = true; quick.rememberReaction(away, '😂'); assert.equal(quick.currentQuickReaction(away), '👍'); assert.equal(await quick.quickReactionNow(away), '👍')
  store.set(key(started), '👍'); down = false; kept = '🔥'; assert.equal(quick.currentQuickReaction(started), '👍'); await settle()
  assert.equal(quick.currentQuickReaction(started), '🔥'); assert.equal(store.get(key(started)), '🔥')
  store.set(key(none), '👍'); kept = null; quick.currentQuickReaction(none); await settle(); assert.equal(quick.currentQuickReaction(none), '❤️', 'taken away on a phone'); assert.equal(quick.chosenQuickReaction(none), null)
})

test('QR-4 an account that leaves this Desktop takes it along', async () => {
  const quick = await load(), uid = account()
  quick.rememberReaction(uid, '😂'); await quick.chooseQuickReaction(uid, '🔥'); kept = null; quick.forgetQuickReaction(uid)
  assert.deepEqual([...store.keys()].filter(key => key.includes(uid)), []); assert.equal(await quick.quickReactionNow(uid), '❤️')
  assert.match(readFileSync('src/renderer/src/app/account-window-values.ts', 'utf8'), /forgetQuickReaction\(accountUid\)/)
})

test('QR-5 wired: written where a reaction is added (a chat and an inquiry), not where it is taken off; the choice may be removed; the box\'s first row', () => {
  const read = (path: string): string => readFileSync(path, 'utf8')
  const overlay = read('src/renderer/src/history/message-overlay.ts'), inquiry = read('src/renderer/src/channels/channel-inquiry-panel.tsx')
  for (const [name, source] of [['chat', overlay], ['inquiry', inquiry]] as const) assert.match(source, /if \(selected\.size > 20\) \{[^\n]*\}\n\s*if \(adding\) rememberReaction\(accountUid, emoji\)/, name)
  assert.match(read('src/renderer/src/history/history-widget.tsx'), /else if \(intent === 'react'\) void quickReactionNow\(accountUid\)\.then\(emoji => react\(message, emoji\)\)/)
  assert.match(read('src/main/network/firestore-rpc.ts'), /fields: emoji === null \? \{\} : \{ quickReaction: \{ stringValue: emoji \} \} \},\n\s+updateMask: \{ fieldPaths: \['quickReaction'\] \}/)
  const settings = read('src/renderer/src/settings/settings-box.tsx')
  assert.match(settings, /<input type="radio" name="quick-reaction" checked=\{chosen === null\}[^\n]*onChange=\{\(\) => \{ void pick\(null\) \}\} \/><span>\{tr\('최근에 쓴 반응'\)\}/)
})
