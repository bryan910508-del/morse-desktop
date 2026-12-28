import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { ChatFlags } from '../../src/main/accounts/chat-flags'
import { DialogPreferenceSends, type PreferenceWrite } from '../../src/main/accounts/dialog-preference-sends'
import { DialogPreferenceWatch } from '../../src/main/accounts/dialog-preference-watch'
import { documents } from '../../src/main/network/firestore-values'
import { executeChatFlag, type ChatFlagCommand } from '../../src/main/storage/chat-flag-table'

// #1147 (12-28, the user: «보관 채팅 목록이 사라진 것 같다»): a chat put away here whose write did not reach the account was let out of the archive at the next start,
// by the account's older «not archived», with nothing said. The real classes and tables, tied as the session ties them; the app closed and opened over one store.
const settle = async (): Promise<void> => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)) }
const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8'), session = readFileSync('src/main/accounts/session.ts', 'utf8')
interface Doc { at: number; muted?: boolean; archived: boolean; op: string; id?: string }
async function computer() {
  // Loaded when it is there: on the code before this the choices had no table, and what is asked below fails on its answer, not on a missing file.
  const table = await import('../../src/main/storage/dialog-choice-table').catch(() => null)
  const db = new Database(':memory:'), line = { up: false }, wrote: (PreferenceWrite & { archived: boolean; muted: boolean })[] = [], now = { value: 1_800_000_000_000 }
  db.exec('CREATE TABLE chat_flags (chat_id TEXT PRIMARY KEY, muted INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, category TEXT, silent INTEGER NOT NULL DEFAULT 0, muted_until INTEGER NOT NULL DEFAULT 0)')
  if (table) db.exec(table.dialogChoiceTable)
  const start = () => {
    let sends: DialogPreferenceSends | null = null
    const flags = new ChatFlags((async (command: ChatFlagCommand) => executeChatFlag(db, command)) as never, () => {}, () => now.value, undefined, () => sends?.retryNow())
    const watch = new DialogPreferenceWatch('me', { signal: new AbortController().signal } as never, () => { throw new Error('not listening') }, (chatId, patch) => {
      const current = flags.current(chatId), mine = (patch as { kept?: readonly string[] }).kept ?? [], muted = mine.includes('muted') ? current.muted : patch.muted, archived = mine.includes('archived') ? undefined : patch.archived
      if (current.muted !== muted || (archived !== undefined && current.archived !== archived)) void flags.set(chatId, { muted, ...(archived === undefined ? {} : { archived }) })
    }, () => now.value, () => () => {}, undefined, (chatId, account) => sends!.overtaken(chatId, account))
    sends = new DialogPreferenceSends(() => (flags.known ?? true), async (chatId, write) => { const { archived, muted } = flags.current(chatId); wrote.push({ ...write, archived, muted }); if (!line.up) throw new Error('no line') }, watch, () => now.value,
      table && { read: async () => table.executeDialogChoice(db, { kind: 'dialog-choices-read' }) ?? [], put: async choice => table.executeDialogChoice(db, { kind: 'dialog-choice-put', ...choice }), drop: async chatId => table.executeDialogChoice(db, { kind: 'dialog-choice-drop', chatId }) }, () => now.value)
    const receive = async (...docs: Doc[]): Promise<void> => { (watch as unknown as { receive(rows: unknown[]): void }).receive(docs.map(doc => ({ name: `${documents}/users/me/settings/dialog_${doc.id ?? 'c1'}`, updateTime: { seconds: String(Math.floor(doc.at / 1000)), nanos: doc.at % 1000 * 1e6 },
      fields: { kind: { stringValue: 'dialogPreference' }, chatId: { stringValue: doc.id ?? 'c1' }, isMuted: { booleanValue: doc.muted === true }, isArchived: { booleanValue: doc.archived }, operationId: { stringValue: doc.op } } }))); await settle() }
    const choose = async (patch: { archived?: boolean; muted?: boolean }): Promise<void> => { const was = flags.current('c1'), before = { archived: was.archived ? 1 : 0, muted: was.muted ? 0x7fffffff : 0, sound: 0 }
      await flags.set('c1', patch); sends!.send('c1', Object.keys(patch) as never, { before } as never); await settle() }
    const opened = async (): Promise<void> => { await sends!.load?.(); flags.load(); await settle() }
    return { flags, sends, watch, receive, choose, opened, close: () => { flags.close(); sends!.close(); watch.close() } }
  }
  return { db, line, wrote, now, start, held: () => table ? (db.prepare('SELECT chat_id FROM dialog_choices').all() as { chat_id: string }[]).map(row => row.chat_id) : [] }
}
const hour = 3_600_000

test('put away without a line, the app closed and opened: the account\'s older answer does not let it out, and the account is told', async () => {
  const mac = await computer(), old: Doc = { at: mac.now.value - hour, archived: false, op: 'phone' }
  let app = mac.start(); await app.opened(); await app.receive(old)
  await app.choose({ archived: true }); for (let i = 0; i < 9; i++) { app.sends.retryNow(); await settle() }
  app.close(); mac.now.value += hour; app = mac.start(); await app.opened(); await app.receive(old)
  assert.equal(app.flags.current('c1').archived, true, 'still in the archive')
  mac.line.up = true; mac.wrote.length = 0; app.sends.retryNow(); await settle()
  assert.deepEqual(mac.wrote.map(write => [write.changed, write.archived]), [[['archived'], true]]); assert.deepEqual(mac.held(), [], 'told, nothing is kept')
  // Its own document back, and then what another device chooses: followed as ever.
  await app.receive({ at: mac.now.value, archived: true, op: mac.wrote[0]!.operationId }); assert.equal(app.flags.current('c1').archived, true)
  await app.receive({ at: mac.now.value + 1000, archived: false, op: 'phone2' }); assert.equal(app.flags.current('c1').archived, false)
})

test('what another device chose after it is followed, and this one\'s is not told over it', async () => {
  // Out of the archive and into it again by the phone, whichever this device had last: the account had it in, this device took it out and back in.
  const mac = await computer(); let app = mac.start(); await app.opened(); await app.receive({ at: mac.now.value - hour, archived: true, op: 'phone0' }); await app.choose({ archived: false }); await app.choose({ archived: true }); app.close()
  mac.now.value += hour; app = mac.start(); await app.opened(); mac.wrote.length = 0; mac.line.up = true
  await app.receive({ at: mac.now.value - 1000, archived: false, muted: true, op: 'phone' }, { at: mac.now.value, archived: true, op: 'other', id: 'c2' })
  assert.equal(app.flags.current('c1').archived, false); assert.equal(app.flags.current('c1').muted, true); assert.equal(app.flags.current('c2').archived, true, 'a chat with nothing to tell follows the account')
  app.sends.retryNow(); await settle(); assert.equal(mac.wrote.length, 0); assert.deepEqual(mac.held(), [])
})

test('a mute goes the same way; what a phone chose beside it before is taken up once it is told', async () => {
  const mac = await computer(); let app = mac.start(); await app.opened(); await app.choose({ muted: true }); app.close()
  mac.now.value += hour; app = mac.start(); await app.opened()
  await app.receive({ at: mac.now.value - 2 * hour, archived: true, op: 'phone' }); assert.equal(app.flags.current('c1').muted, true)
  mac.line.up = true; mac.wrote.length = 0; app.sends.retryNow(); await settle()
  await app.receive({ at: mac.now.value, archived: true, muted: true, op: mac.wrote[0]!.operationId })
  assert.deepEqual([app.flags.current('c1').muted, app.flags.current('c1').archived], [true, true])
})

test('nothing is told before what this device holds is read; signed out, it goes with the rest; a secret chat never comes here', async () => {
  const mac = await computer(); let app = mac.start(); await app.opened(); await app.choose({ archived: true }); app.close()
  mac.line.up = true; mac.wrote.length = 0; app = mac.start(); await app.sends.load?.(); await settle(); assert.equal(mac.wrote.length, 0, 'the archive would be told as empty')
  app.flags.load(); await settle(); assert.deepEqual(mac.wrote.map(write => write.archived), [true])
  assert.equal(worker.split('DELETE FROM chat_flags').length - 1, 2); assert.equal(worker.split('DELETE FROM dialog_choices').length - 1, 2)
  assert.match(session, /if \(this\.secretChat\(chatId\)\) return\n\s*if \(!this\.closed && !this\.locked\) this\.dialogPreferenceSends\.send\(/)
})

test('the account is followed only once what is still to be told is known, and not before it was asked for', async () => {
  let asked = 0, known!: () => void
  const watch = new DialogPreferenceWatch('me', { signal: new AbortController().signal } as never, () => { asked++; throw new Error('no line') }, () => {})
  watch.after(new Promise<void>(resolve => { known = resolve })); watch.resume(); assert.equal(asked, 0); known(); await settle(); assert.equal(asked, 1)
  watch.after(Promise.reject(new Error('unreadable'))); await settle(); assert.equal(asked, 2, 'a store that cannot be read holds nothing back'); watch.pause(); watch.after(Promise.resolve()); await settle(); assert.equal(asked, 2); watch.close()
  assert.match(session, /this\.dialogPreferences\.after\(Promise\.resolve\(\)\.then\(\(\) => this\.dialogPreferenceSends\.load\(\)\)\)/)
  assert.match(session, /!this\.closed && !this\.locked && this\.chatFlags\.known, async \(chatId, write\)/)
  assert.match(session, /\(\) => this\.flagsChanged\(\), undefined, undefined, \(\) => this\.dialogPreferenceSends\.retryNow\(\)\)/); assert.match(session, /\(chatId, account\) => this\.dialogPreferenceSends\.overtaken\(chatId, account\)\)/)
})

test('#1161 a phone that only muted the chat wrote its whole document: the archive chosen here stays and is told, the mute is followed', async () => {
  const mac = await computer(); let app = mac.start(); await app.opened(); await app.choose({ archived: true }); app.close()
  mac.now.value += hour; app = mac.start(); await app.opened(); mac.wrote.length = 0
  const phone: Doc = { at: mac.now.value - 1000, archived: false, muted: true, op: 'phone' }
  await app.receive(phone); await app.receive(phone)
  assert.deepEqual([app.flags.current('c1').archived, app.flags.current('c1').muted], [true, true]); assert.deepEqual(mac.held(), ['c1'])
  // Closed once more before it is told: what the account had is still known.
  app.close(); app = mac.start(); await app.opened(); await app.receive(phone); assert.equal(app.flags.current('c1').archived, true)
  mac.line.up = true; mac.wrote.length = 0; app.sends.retryNow(); await settle()
  assert.deepEqual(mac.wrote.map(write => [write.changed, write.archived]), [[['archived'], true]]); assert.deepEqual(mac.held(), [])
  await app.receive({ at: mac.now.value, archived: true, muted: true, op: mac.wrote[0]!.operationId }); assert.deepEqual([app.flags.current('c1').archived, app.flags.current('c1').muted], [true, true])
})

test('#1161 of two choices the one another device chose too is followed, the other stays', async () => {
  const mac = await computer(), app = mac.start(); await app.opened(); await app.choose({ archived: true }); await app.choose({ muted: true })
  mac.now.value += hour; mac.wrote.length = 0
  await app.receive({ at: mac.now.value - 1000, archived: true, muted: false, op: 'phone' })
  mac.line.up = true; app.sends.retryNow(); await settle()
  assert.deepEqual(mac.wrote.map(write => write.changed), [['muted']]); assert.deepEqual([app.flags.current('c1').archived, app.flags.current('c1').muted], [true, true])
})

test('#1161 a mute for a while that the account had has ended since: that is not another device\'s choice; a row of the version before has no «before»', async () => {
  const { executeDialogChoice, dialogChoiceTable } = await import('../../src/main/storage/dialog-choice-table')
  const db = new Database(':memory:'); db.exec(dialogChoiceTable)
  executeDialogChoice(db, { kind: 'dialog-choice-put', chatId: 'c1', changed: ['archived', 'muted'], chosenAt: 5, before: { archived: 0, muted: 1_800_000_100 } })
  db.prepare("INSERT INTO dialog_choices VALUES('c2','archived,sound',6)").run()
  assert.deepEqual(executeDialogChoice(db, { kind: 'dialog-choices-read' }), [{ chatId: 'c1', changed: ['archived', 'muted'], chosenAt: 5, before: { archived: 0, muted: 1_800_000_100 } }, { chatId: 'c2', changed: ['archived', 'sound'], chosenAt: 6, before: {} }])
  const now = { value: 1_800_000_000_000 }, sends = new DialogPreferenceSends(() => false, async () => {}, { wrote() {}, unsent() {}, writeFailed() {} }, () => now.value)
  sends.send('c1', ['muted'], { muteUntil: 0x7fffffff, before: { muted: 1_800_000_100 } }); now.value += hour
  assert.deepEqual(sends.overtaken('c1', { archived: 0, muted: 0, sound: 0 }), ['muted']); assert.deepEqual(sends.overtaken('c1', { archived: 0, muted: 0x7fffffff, sound: 0 }), [])
  assert.match(session, /const before = this\.choiceBefore\(chatId\)\n\s+if \(Object\.keys\(flags\)\.length\) await this\.chatFlags\.set/)
  assert.match(session, /muted = mine\('muted'\) \? current\.muted : patch\.muted/)
})
