import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ContactsSession } from '../../src/main/accounts/contacts'
import { publicProfilePath } from '../../src/main/accounts/peer-profiles'
import { registerUserpicCache, UserpicCache } from '../../src/main/accounts/userpic-cache'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { UserpicStore, type UserpicCommand } from '../../src/main/storage/userpic-cache-table'

// #908 (the user 12-24 on iPhone): the list showed a person's old name for a second or two at every start and account
// change — the copy written the day they were added, until their public profile answered. The picture already draws from
// the last answer kept on this device (B153 §4); so does the name now. The copy never comes in front of it.
const me = 'me1'
const doc = (name: string, fields: Record<string, unknown>): FirestoreDocument =>
  ({ name, updateTime: { seconds: '1', nanos: 0 }, createTime: { seconds: '1', nanos: 0 }, fields } as unknown as FirestoreDocument)
const text = (value: string) => ({ stringValue: value })
const rows = (...docs: FirestoreDocument[]): Map<string, FirestoreDocument> => new Map(docs.map(item => [item.name, item]))
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

async function start(kept: { uid: string; name: string }[], labels: { uid: string; nickname: string }[] = [], load = true) {
  const targets: { paths: string[]; events: WatchEvents; stopped: boolean }[] = []
  const reader = {
    watch(target: { documents?: { documents: string[] }; query?: { parent: string } }, _signal: AbortSignal, events: WatchEvents) {
      const entry = { paths: target.documents?.documents ?? [`query:${target.query?.parent}`], events, stopped: false }
      targets.push(entry)
      return () => { entry.stopped = true }
    },
    close() {}
  } as unknown as FirestoreReader
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) }
  const written: UserpicCommand[] = []
  const cache = new UserpicCache(async <T,>(command: UserpicCommand): Promise<T> => {
    if (command.kind === ('peer-name' as never)) written.push(command)
    return (command.kind === ('peer-names' as never) ? kept : command.kind === 'userpic-owners' || command.kind === 'photo-rules' ? [] : null) as T
  })
  registerUserpicCache(auth, cache)
  if (load) await cache.load()
  const store = async <T,>(command: { kind: string }): Promise<T> =>
    (command.kind === 'contact-labels' ? labels : command.kind === 'contact-details' ? { nickname: '', note: '', version: '' } : []) as T
  const contacts = new ContactsSession(me, auth, () => {}, store as never, () => {}, () => reader)
  contacts.connection(true)
  await tick()
  targets.find(target => target.paths[0] === `query:${documents}/users/${me}`)!.events
    .snapshot(rows(doc(`${documents}/users/${me}/contacts/u1`, { displayName: text('민지 사본') }), doc(`${documents}/users/${me}/contacts/u2`, { displayName: text('준호 사본') })))
  const answer = (uid: string, fields: Record<string, unknown> | null): void => {
    const target = targets.filter(item => !item.stopped).find(item => item.paths.includes(publicProfilePath(uid)))!
    target.events.snapshot(fields ? rows(doc(publicProfilePath(uid), fields)) : rows())
  }
  const refuse = (uid: string): void => {
    for (;;) {
      const target = targets.filter(item => !item.stopped).find(item => item.paths.includes(publicProfilePath(uid)))
      if (!target) return
      target.stopped = true; target.events.state('error', { code: 7 } as never)
    }
  }
  return { contacts, cache, written, answer, refuse, listed: (uid: string) => contacts.snapshot.items.find(item => item.uid === uid)?.displayName }
}

test('#908 until their profile answers, a person has the name last read here, never the copy of the day they were added', async () => {
  const { contacts, answer, listed } = await start([{ uid: 'u1', name: '민지 지금' }])
  assert.equal(listed('u1'), '민지 지금')
  assert.equal(contacts.personName('u1'), '민지 지금', 'the chat list asks here')
  assert.equal(listed('u2'), '준호 사본', 'nothing kept: the copy, as before')
  assert.equal(contacts.personName('u2'), '', 'nothing kept: the chat keeps its own copy')
  assert.equal(contacts.publicName('u1'), '', '#562: what is sent to others waits for the profile itself')
  answer('u1', { displayName: text('민지 새로') })
  assert.equal(listed('u1'), '민지 새로', 'the answer replaces it')
  assert.equal(contacts.personName('u1'), '민지 새로')
  assert.equal(contacts.publicName('u1'), '민지 새로')
})

test('#908 the name this account saved still comes first', async () => {
  const { contacts, listed } = await start([{ uid: 'u1', name: '민지 지금' }], [{ uid: 'u1', nickname: '우리 민지' }])
  await tick()
  assert.equal(listed('u1'), '우리 민지'); assert.equal(contacts.personName('u1'), '우리 민지')
})

test('#908 an answer is kept for the next start, once; one who left is not', async () => {
  const { contacts, written, answer } = await start([{ uid: 'u1', name: '민지 지금' }])
  answer('u1', { displayName: text('민지 지금') })
  assert.deepEqual(written, [], 'the same name is not written again')
  answer('u1', { displayName: text('민지 새로') })
  assert.deepEqual(written, [{ kind: 'peer-name', uid: 'u1', name: '민지 새로' }])
  answer('u1', { accountDeleted: { booleanValue: true } })
  assert.deepEqual(written.at(-1), { kind: 'peer-name', uid: 'u1', name: null })
  assert.equal(contacts.personName('u1'), '탈퇴한 계정')
})

test('#908 a refused read leaves the name last read, and the names read late are drawn when they come', async () => {
  const refused = await start([{ uid: 'u1', name: '민지 지금' }])
  refused.refuse('u1')
  assert.equal(refused.listed('u1'), '민지 지금')
  const late = await start([{ uid: 'u1', name: '민지 지금' }], [], false)
  assert.equal(late.listed('u1'), '민지 사본')
  const before = late.contacts.namesRevision
  await late.cache.load(); late.contacts.namesLoaded()
  assert.equal(late.listed('u1'), '민지 지금'); assert.ok(late.contacts.namesRevision > before, 'the chat list is named again')
})

test('#908 the names live in the account\'s sealed cache file, and leave with it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'morse-names-'))
  try {
    const store = new UserpicStore(join(dir, 'userpics.sqlite'), randomBytes(32).toString('hex'), () => 1)
    const run = (command: unknown): unknown => store.execute(command as UserpicCommand)
    run({ kind: 'peer-name', uid: 'a', name: '민지' }); run({ kind: 'peer-name', uid: 'b', name: '준호' }); run({ kind: 'peer-name', uid: 'a', name: '민지 새로' })
    assert.deepEqual(run({ kind: 'peer-names' }), [{ uid: 'a', name: '민지 새로' }, { uid: 'b', name: '준호' }])
    run({ kind: 'peer-name', uid: 'b', name: null })
    assert.deepEqual(run({ kind: 'peer-names' }), [{ uid: 'a', name: '민지 새로' }])
    for (const bad of [{ uid: '../x', name: 'n' }, { uid: 'a', name: '' }, { uid: 'a', name: 'n'.repeat(513) }, { uid: 'a', name: 3 }]) assert.throws(() => run({ kind: 'peer-name', ...bad }))
    run({ kind: 'userpic-clear' })
    assert.deepEqual(run({ kind: 'peer-names' }), [])
    store.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
  assert.match(readFileSync('src/main/storage/delivery-worker.ts', 'utf8'), /case 'peer-names': case 'peer-name':[^\n]*return userpics\.execute\(command\)/)
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /this\.userpics\.load\(\)\.then\(\(\) => \{ if \(!this\.closed\) \{[^\n]*this\.contacts\.namesLoaded\(\)/)
})
