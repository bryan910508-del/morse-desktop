import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { StickerPacks } from '../../src/main/accounts/sticker-packs'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type ReadCredentials } from '../../src/main/network/firestore-values'
import { putInPack } from '../../src/renderer/src/history/sticker-editor'
import type { StickerPack } from '../../src/shared/sticker-packs'

// #860 (marketing 12-24, screen texts 20): the pack is made first and the sticker put in after; when only the second failed, each press again made one more empty pack.
const bytes = new Uint8Array([1])
test('a sticker that did not go in goes into the pack already made; one put in an older pack says why itself', async () => {
  const calls: string[] = []; let down = true, count = 0
  ;(globalThis as unknown as { window: Record<string, unknown> }).window.morse = {
    createStickerPack: async (_uid: string, title: string) => { calls.push(`create ${title}`); return { id: `p${++count}`, ownerUid: 'me', title, items: [] } },
    addStickerToPack: async (_uid: string, id: string) => { calls.push(`add ${id}`); if (down) throw new Error('파일을 올리지 못했습니다.') } }
  const made: { current: StickerPack | null } = { current: null }
  await assert.rejects(putInPack('me', { kind: 'new', title: '새 팩' }, made, bytes, undefined), { message: '스티커팩은 만들었지만 스티커를 넣지 못했어요. 다시 시도해 주세요.' })
  assert.equal(made.current?.id, 'p1')
  await assert.rejects(putInPack('me', { kind: 'pack', pack: made.current! }, made, bytes, undefined), { message: '스티커팩은 만들었지만 스티커를 넣지 못했어요. 다시 시도해 주세요.' })
  down = false; assert.equal((await putInPack('me', { kind: 'pack', pack: made.current! }, made, bytes, undefined)).id, 'p1')
  assert.deepEqual(calls, ['create 새 팩', 'add p1', 'add p1', 'add p1'])
  down = true; await assert.rejects(putInPack('me', { kind: 'pack', pack: { id: 'old', ownerUid: 'me', title: '옛 팩', items: [] } as unknown as StickerPack }, { current: null }, bytes, undefined), { message: '파일을 올리지 못했습니다.' })
  assert.match(readFileSync('src/renderer/src/history/sticker-editor.tsx', 'utf8'), /made\.current \? \{ kind: 'pack', pack: made\.current \} : await chooseDestination\(accountUid\)/, 'pressed again, the editor does not ask where')
})

test('a pack whose answer never came is the one the same name finds; with a sticker in it already, a new one is made', async () => {
  const there = new Map<string, { title: string; items: number }>(), written: string[] = []; let answer = false, arrives = true
  const item = { mapValue: { fields: { id: { stringValue: 'a'.repeat(64) }, kind: { stringValue: 'png' }, path: { stringValue: '' }, emoji: { stringValue: '' }, bytes: { integerValue: '1' } } } }
  const reader = {
    async getDocument(name: string) {
      const id = name.split('/').at(-1)!, pack = there.get(id); if (!pack) return null
      item.mapValue.fields.path.stringValue = `sticker_sets/${id}/${'a'.repeat(64)}.png`
      return { name, updateTime: { seconds: '1', nanos: 0 }, fields: { ownerUid: { stringValue: 'me' }, title: { stringValue: pack.title }, count: { integerValue: String(pack.items) }, stickers: { arrayValue: { values: pack.items ? [item] : [] } } } }
    },
    async commitStickerPackWrites(writes: { update: { name: string; fields: { title: { stringValue: string } } } }[]) {
      const id = writes[0]!.update.name.replace(`${documents}/stickerSets/`, ''); written.push(id)
      if (arrives) { assert.ok(!there.has(id), 'written once'); there.set(id, { title: writes[0]!.update.fields.title.stringValue, items: 0 }) }
      if (!answer) throw new Error('lost')
    },
    async installStickerPack() {}
  } as unknown as FirestoreReader
  const packs = new StickerPacks('me', { signal: new AbortController().signal, authorize: async () => ({}) } as unknown as ReadCredentials, () => reader, () => {}, async () => Buffer.alloc(0))
  await assert.rejects(packs.createPack('가')); answer = true
  assert.equal((await packs.createPack('가')).id, written[0]); assert.equal(written.length, 1, 'found, not made again')
  assert.notEqual((await packs.createPack('가')).id, written[0], 'answered: the same name again is another pack'); assert.equal(there.size, 2)
  answer = false; arrives = false; await assert.rejects(packs.createPack('나')); answer = true; arrives = true
  assert.equal((await packs.createPack('나')).id, written[2]); assert.equal(written[3], written[2], 'it never arrived: the same id')
  answer = false; await assert.rejects(packs.createPack('다')); answer = true; there.get(written[4]!)!.items = 1
  assert.notEqual((await packs.createPack('다')).id, written[4], 'the one that arrived is in use')
})
