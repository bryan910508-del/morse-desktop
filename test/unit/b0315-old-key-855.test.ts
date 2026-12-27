import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { safeStorage } from 'electron'
import { LocalDataKey } from '../../src/main/platform/local-data-key'

// #855: «로컬 데이터 새로 시작» wrote the new key over the old one's file — the only thing that opens what had just gone to the Trash. A key a refused
// keychain could not read today is kept under another name.
const store = safeStorage as unknown as Record<string, unknown>
test('starting over keeps the old key\'s file beside the new one', async () => {
  const before = { ...store }, directory = await mkdtemp(join(tmpdir(), 'morse-key-855-')), file = join(directory, 'local-key.bin'), old = (): string[] => readdirSync(directory).filter(name => name.endsWith('.old')).sort()
  let allowed = true, sealed = true
  Object.assign(store, { isAsyncEncryptionAvailable: async () => sealed, encryptStringAsync: async (text: string) => Buffer.from(text, 'utf8'),
    decryptStringAsync: async (raw: Buffer) => { if (!allowed) throw new Error('refused'); return { result: raw.toString('utf8'), shouldReEncrypt: false } } })
  try {
    const first = new LocalDataKey(directory); assert.equal(await first.load(), 'ready'); const key = first.hex(), bytes = readFileSync(file)
    allowed = false; const refused = new LocalDataKey(directory); assert.equal(await refused.load(), 'unreadable')
    // Nowhere to seal a new key: the old one stays the key.
    sealed = false; await assert.rejects(refused.reset()); assert.deepEqual(readFileSync(file), bytes); sealed = true
    await refused.reset(); assert.notEqual(refused.hex(), key); assert.notDeepEqual(readFileSync(file), bytes)
    assert.ok(old().length >= 1); assert.ok(old().every(name => /^local-key-\d{8}T\d{6}(-\d)?\.old$/.test(name)), String(old())); for (const name of old()) assert.deepEqual(readFileSync(join(directory, name)), bytes)
    // Allowed again later: the kept file still opens to the old key.
    allowed = true; const again = await mkdtemp(join(tmpdir(), 'morse-key-855-')); writeFileSync(join(again, 'local-key.bin'), readFileSync(join(directory, old()[0]!)))
    const opened = new LocalDataKey(again); assert.equal(await opened.load(), 'ready'); assert.equal(opened.hex(), key); await rm(again, { recursive: true, force: true })
    // Twice within one second: neither takes the other's name.
    const count = old().length; await refused.reset(); await refused.reset(); assert.equal(old().length, count + 2)
    const empty = await mkdtemp(join(tmpdir(), 'morse-key-855-')), none = new LocalDataKey(empty); await none.reset(); assert.deepEqual(readdirSync(empty), ['local-key.bin']); assert.ok(existsSync(join(empty, 'local-key.bin'))); await rm(empty, { recursive: true, force: true })
  } finally { Object.assign(store, before); await rm(directory, { recursive: true, force: true }) }
})
