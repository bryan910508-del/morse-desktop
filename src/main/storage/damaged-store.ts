import { readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

// #716: an account's store that cannot be opened as a database any more kept that account from sending for good, signed out
// and in again too. It is put beside under another name and a new one is started, as tdesktop clears a cache it cannot open
// (Settings::clearOnWrongKey). Only what SQLite says of the file itself counts: a store of a later version, a full disk or a
// file held by another program is not damage, and stays where it is.
export function storeDamaged(error: unknown): boolean {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  return typeof code === 'string' && /^SQLITE_(NOTADB|CORRUPT)/.test(code)
}
// Review 12-24: a bad page past the header and the schema is met only by the command that reads it. The worker also holds the picture
// and media caches, whose damage is theirs alone, so the store itself is asked whether it is whole.
export function commandMetDamage(error: unknown, store: { pragma(source: string, options: { simple: true }): unknown }): boolean {
  if (!storeDamaged(error)) return false
  try { return store.pragma('quick_check(1)', { simple: true }) !== 'ok' } catch (reason) { return storeDamaged(reason) }
}
const parts = ['', '-wal', '-shm'], aside = /^delivery-damaged-(\d{1,16})\.sqlite(?:-wal|-shm)?$/, keptAside = 2
async function asideFiles(directory: string): Promise<{ name: string; at: number }[]> {
  return (await readdir(directory).catch(() => [] as string[])).flatMap(name => { const match = aside.exec(name); return match ? [{ name, at: Number(match[1]) }] : [] })
}
// The log and the index go with the file: beside a new store they would be taken for its own.
export async function setStoreAside(directory: string, now = Date.now()): Promise<void> {
  for (const part of [...parts].reverse()) {
    try { await rename(join(directory, `delivery.sqlite${part}`), join(directory, `delivery-damaged-${now}.sqlite${part}`)) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  }
  const files = await asideFiles(directory), kept = [...new Set(files.map(file => file.at))].sort((a, b) => b - a).slice(0, keptAside)
  for (const file of files) if (!kept.includes(file.at)) await rm(join(directory, file.name), { force: true }).catch(() => {})
}
// Signed out: what was put beside goes with the rest of the account.
export async function forgetStoresAside(directory: string): Promise<void> {
  for (const file of await asideFiles(directory)) await rm(join(directory, file.name), { force: true })
}
