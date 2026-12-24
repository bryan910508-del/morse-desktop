import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AttachmentStaging } from '../../src/main/media/attachment-staging'
import { sendGroups, type AttachmentFile } from '../../src/shared/uploads'

// #653 (review 12-24): the words typed with a selection went with its first message, and when that was a file (an iPhone's HEIC, #478)
// they were in no message, no field and no draft. They go with the first that can carry them; files alone follow them.
type Step = { group: string[] | null; caption: string }
const steps = async (kinds: AttachmentFile['kind'][], text: string): Promise<Step[]> => {
  const uploads = await import('../../src/shared/uploads') as unknown as { sendSteps?(groups: string[][], items: AttachmentFile[], text: string): Step[] }
  const items = kinds.map((kind, index) => ({ id: `${kind[0]}${index}`, name: 'a', kind, size: 1 }))
  assert.ok(uploads.sendSteps, 'sendSteps'); return uploads.sendSteps(sendGroups(items), items, text)
}

test('#653 the words go with the first photo or video, wherever it stands', async () => {
  assert.deepEqual(await steps(['image', 'image'], '봐'), [{ group: ['i0', 'i1'], caption: '봐' }])
  assert.deepEqual(await steps(['file', 'image', 'video'], '봐'), [{ group: ['f0'], caption: '' }, { group: ['i1'], caption: '봐' }, { group: ['v2'], caption: '' }])
  assert.deepEqual(await steps(['file', 'video'], '봐'), [{ group: ['f0'], caption: '' }, { group: ['v1'], caption: '봐' }])
})

test('#653 files alone: the words are a message of their own before them; no words, none', async () => {
  assert.deepEqual(await steps(['file', 'file'], '봐'), [{ group: null, caption: '봐' }, { group: ['f0'], caption: '' }, { group: ['f1'], caption: '' }])
  for (const none of ['', '  \n']) assert.deepEqual((await steps(['file', 'file'], none)).map(step => step.group), [['f0'], ['f1']])
})

test('#653 a file with words is refused, not sent without them', () => {
  const staging = new AttachmentStaging(), draft = staging.receive('chat1', [{ name: 'a.heic', bytes: new Uint8Array(Buffer.from('000000186674797068656963', 'hex')) }], () => true)
  assert.equal(draft.items[0]!.kind, 'file')
  assert.throws(() => staging.prepare('me', 'chat1', draft.id, '봐', [draft.items[0]!.id]))
  assert.equal(staging.prepare('me', 'chat1', draft.id, '', [draft.items[0]!.id]).wire.type, 'file')
})

test('#653 the box: what did not go comes back with it, and the words alone are the chat\'s own message', () => {
  const box = readFileSync('src/renderer/src/boxes/send-files-box.tsx', 'utf8')
  assert.match(box, /steps = sendSteps\(groups, draft\.items, text\)/)
  assert.match(box, /caption: left\.map\(step => step\.caption\)\.join\(''\), itemIds: left\.flatMap\(step => step\.group \?\? \[\]\)/)
  // Pressed first: a chat changed while the words go in does not let the files go.
  assert.match(box, /sendWords: async \(text, options\) => \{\n\s+await window\.morse\.pressAttachment\(accountUid, chatId, draft\.id\)/)
})
