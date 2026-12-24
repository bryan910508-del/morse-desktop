import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Worker } from 'node:worker_threads'
import { AccountRegistry } from '../../src/main/accounts/registry'
import { SettingsStore } from '../../src/main/platform/settings'
import { DeliveryRepository, setLocalDataKey } from '../../src/main/storage/delivery-client'
import { openEncryptedDatabase } from '../../src/main/storage/encrypted-database'
import { defaultPreferences } from '../../src/shared/model'

// #716: a store that cannot be opened as a database kept its account from sending for good — signing out and in again met the
// same file, and one account's failure kept every other from opening in that run. A settings file in the same state kept the
// app from opening at all.
setLocalDataKey(() => 'a'.repeat(64))
const folder = () => mkdtemp(join(tmpdir(), 'morse-damaged-'))
// The delivery worker's own order: the file is opened as the module loads, and only then are commands answered.
const script = `
const { parentPort, workerData } = require('node:worker_threads'), { join } = require('node:path')
if (workerData.fails) throw Object.assign(new Error('x'), { code: workerData.fails })
const db = new (require('better-sqlite3-multiple-ciphers'))(join(workerData.directory, 'delivery.sqlite'))
db.exec('CREATE TABLE IF NOT EXISTS t (a)')
parentPort.on('message', ({ id, command }) => { if (command.kind === 'close') db.close(); parentPort.postMessage({ id, ok: true, value: command.kind }) })
`
type Ready = DeliveryRepository & { ready(): Promise<void> }
const open: Ready[] = []
after(async () => { for (const store of open) await store.close(false).catch(() => {}) })
async function repository(directory: string, fails: (started: number) => string = () => '') {
  let started = 0, anew = 0
  const store = new (DeliveryRepository as unknown as new (...args: unknown[]) => Ready)(directory, 'u1', 's:1',
    (data: object) => new Worker(script, { eval: true, workerData: { ...data, fails: fails(++started) } }), [], () => { anew++ })
  open.push(store)
  return { store, started: () => started, anew: () => anew }
}
const aside = (directory: string) => readdirSync(directory).filter(name => name.startsWith('delivery-damaged-')).sort()

test('a store that is no database any more is put beside, and the account opens on a new one', async () => {
  const directory = await folder()
  await writeFile(join(directory, 'delivery.sqlite'), 'not a database at all, for more than a page header. '.repeat(100))
  const { store, started, anew } = await repository(directory)
  await store.ready()
  assert.deepEqual([started(), anew()], [2, 1])
  assert.equal(await store.call({ kind: 'drafts' }), 'drafts')
  const files = aside(directory)
  assert.equal(files.length, 1); assert.match(await readFile(join(directory, files[0]!), 'utf8'), /^not a database/)
  await store.close(false); assert.equal(aside(directory).length, 1, 'kept while the account is')
  const again = await repository(directory); await again.store.ready(); assert.equal(again.anew(), 0)
  await again.store.close(true); assert.deepEqual(aside(directory), [], 'gone with a sign-out')
})
test('only damage moves the store: any other failure leaves it, and a new store damaged too ends the tries', async () => {
  const { storeDamaged } = await import('../../src/main/storage/damaged-store')
  const directory = await folder(), file = join(directory, 'delivery.sqlite')
  await writeFile(file, 'x'.repeat(5000))
  assert.throws(() => openEncryptedDatabase(file, 'a'.repeat(64)), error => storeDamaged(error))
  for (const code of ['SQLITE_BUSY', 'SQLITE_FULL', 'SQLITE_CANTOPEN', 'SQLITE_IOERR_READ', 'SQLITE_READONLY']) assert.equal(storeDamaged(Object.assign(new Error('x'), { code })), false)
  assert.equal(storeDamaged(new Error('Unsupported delivery database version')), false); assert.equal(storeDamaged(null), false)
  const busy = await repository(directory, () => 'SQLITE_BUSY')
  await assert.rejects(busy.store.ready()); assert.equal(existsSync(file), true); assert.deepEqual(aside(directory), []); assert.equal(busy.anew(), 0)
  await busy.store.close(false).catch(() => {})
  const never = await repository(directory, () => 'SQLITE_NOTADB')
  await assert.rejects(never.store.ready()); assert.equal(never.store.usable, false); assert.equal(aside(directory).length, 1); assert.ok(never.started() <= 5)
  await never.store.close(false).catch(() => {})
})
test('two stores put beside are kept at most', async () => {
  const { setStoreAside } = await import('../../src/main/storage/damaged-store')
  const directory = await folder()
  for (const at of [1, 2, 3]) { for (const part of ['', '-wal']) await writeFile(join(directory, `delivery.sqlite${part}`), String(at)); await setStoreAside(directory, at) }
  assert.deepEqual(aside(directory), ['delivery-damaged-2.sqlite', 'delivery-damaged-2.sqlite-wal', 'delivery-damaged-3.sqlite', 'delivery-damaged-3.sqlite-wal'], 'the log goes with its file')
})
test('one account that could not be closed keeps no other from opening; signed out, its folder goes', async () => {
  const directory = await folder(), registry = new AccountRegistry(() => ({}) as never)
  const inner = registry as unknown as { sessions: Map<string, unknown>; folders: Map<string, string>; closeFailed: Set<string>; closing: Map<string, Promise<void>> }
  const put = async (uid: string) => { await mkdir(join(directory, uid)); await writeFile(join(directory, uid, 'delivery.sqlite'), 'x'); inner.sessions.set(uid, { close: async () => { throw new Error('damaged') } }); inner.folders?.set(uid, join(directory, uid)) }
  await put('out'); registry.close('out', true); await inner.closing.get('out')
  assert.equal(existsSync(join(directory, 'out')), false)
  await registry.flush()
  await put('kept'); registry.close('kept'); await inner.closing.get('kept')
  assert.equal(existsSync(join(directory, 'kept', 'delivery.sqlite')), true, 'only disconnected: nothing is taken away')
  assert.deepEqual([...inner.closeFailed], ['kept'])
  await assert.rejects(registry.flush())
  assert.match(readFileSync('src/main/accounts/registry.ts', 'utf8'), /if \(this\.closeFailed\.has\(profile\.uid\)\) throw/)
})
test('a settings file that cannot be read opens with the first settings and stays beside; a bad window or photo is that alone', async () => {
  const at = async (contents: string) => { const directory = await folder(); await writeFile(join(directory, 'preferences.json'), contents); const store = new SettingsStore(directory); await store.load(); return { directory, store } }
  const broken = await at('{"version":1,"prefer')
  assert.deepEqual(broken.store.preferences, { ...defaultPreferences, chatTheme: 'classic' })
  assert.equal(await readFile(join(broken.directory, 'preferences-unreadable.json'), 'utf8'), '{"version":1,"prefer')
  await broken.store.update({ messageFontSize: 17 }); const again = new SettingsStore(broken.directory); await again.load(); assert.equal(again.preferences.messageFontSize, 17)
  const window = await at(JSON.stringify({ version: 1, preferences: { messageFontSize: 17 }, window: { x: 1, y: 'two', width: 3, height: 4 } }))
  assert.equal(window.store.window, undefined); assert.equal(window.store.preferences.messageFontSize, 17)
  const maximized = await at(JSON.stringify({ version: 1, preferences: {}, window: { x: 1, y: 2, width: 3, height: 4, maximized: 'yes' } }))
  assert.deepEqual(maximized.store.window, { x: 1, y: 2, width: 3, height: 4 })
  const photo = await at(JSON.stringify({ version: 1, preferences: { messageFontSize: 17, chatBackground: { preset: 'photo', photoId: '0b9b7c7e-7f0e-4c0e-9a52-8a5a0f6d2f11', dim: 0, blur: false } }, backgroundPhoto: { id: 'x', data: '!' } }))
  assert.deepEqual(photo.store.preferences.chatBackground, defaultPreferences.chatBackground); assert.equal(photo.store.preferences.messageFontSize, 17)
})

test('a bad page that only a later command meets puts the store beside too; a cache\'s own damage does not', async () => {
  // The real worker, as the app builds it.
  const file = join(await folder(), 'delivery-worker.cjs')
  execFileSync(process.execPath, ['-e', `require('esbuild').buildSync({ entryPoints: ['src/main/storage/delivery-worker.ts'], bundle: true, platform: 'node', format: 'cjs', outfile: process.argv[1], external: ['better-sqlite3-multiple-ciphers'], banner: { js: 'module.paths.push(' + JSON.stringify(require('node:path').resolve('node_modules')) + ');' } })`, file])
  const directory = await folder(), real = (anew: () => void) => { const store = new (DeliveryRepository as unknown as new (...args: unknown[]) => Ready)(directory, 'u1', 's:1', (data: object) => new Worker(file, { workerData: data }), [], anew); open.push(store); return store }
  let first = real(() => {}); await first.ready(); await first.call({ kind: 'save-draft', chatId: 'c1', text: '쓰던 글' }); await first.close(false)
  const store = join(directory, 'delivery.sqlite'), db = openEncryptedDatabase(store, 'a'.repeat(64)), page = db.pragma('page_size', { simple: true }) as number
  const root = (db.prepare("SELECT rootpage FROM sqlite_master WHERE name='pending_directs'").get() as { rootpage: number }).rootpage; db.close()
  const bytes = await readFile(store); bytes.fill(0x5a, (root - 1) * page + 40, root * page - 40); await writeFile(store, bytes)
  let anew = 0; first = real(() => { anew++ }); await first.ready(); assert.equal(anew, 0, 'nothing at the start reads that page')
  assert.deepEqual(await (first as unknown as { read(command: object): Promise<unknown> }).read({ kind: 'direct-list' }), []); assert.equal(anew, 1); assert.equal(aside(directory).length, 1)
  await first.call({ kind: 'save-draft', chatId: 'c1', text: '새 글' }); await first.close(false)
  const { commandMetDamage } = await import('../../src/main/storage/damaged-store'), whole = openEncryptedDatabase(join(await folder(), 'x.sqlite'), 'a'.repeat(64)), corrupt = Object.assign(new Error('x'), { code: 'SQLITE_CORRUPT' })
  assert.equal(commandMetDamage(corrupt, whole), false); assert.equal(commandMetDamage(corrupt, { pragma: () => { throw corrupt } }), true); assert.equal(commandMetDamage(new Error('x'), { pragma: () => 'not ok' }), false); whole.close()
})
