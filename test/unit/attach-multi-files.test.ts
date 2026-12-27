import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AttachmentStaging } from '../../src/main/media/attachment-staging'
import { sendGroups } from '../../src/shared/uploads'

// Review 11-20 23:1x (D1, ≈12-31): «파일» takes several files and so does a drop, as tdesktop's — chooseAttach opens
// FileDialog::GetOpenPaths (history_widget.cpp:6494-6499 @42f8a36d4) of Type::ReadFiles (getOpenFileNames,
// core/file_utilities.cpp:400-401; Windows ExistingFiles, platform/win/file_utilities_win.cpp:398-399), and a drop reads the
// mime urls into the same list (history_widget.cpp:710-715 · :8133, storage_media_prepare.cpp:279). No cap on how many:
// past an album the rest wait for the next (storage_media_prepare.cpp:404-410). Here each file goes as its own message, in
// the order picked, the words with the first and the reply with every one (backlog #219: tdesktop's one SendAction for every
// group, history_widget.cpp:8061 · :8080-8084).
async function files(names: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'morse-multi-'))
  const paths: string[] = []
  for (const [index, name] of names.entries()) { const path = join(dir, name); await writeFile(path, Buffer.from(`file ${index} ${name}`)); paths.push(path) }
  return { dir, paths }
}

test('«파일» picks several: one selection of files in their order, each its own message under its own id', async () => {
  const { dir, paths } = await files(['a.pdf', 'b.zip', 'c.txt', 'd.bin', 'e.doc', 'f.csv', 'g.md', 'h.log', 'i.key', 'j.xml', 'k.json', 'l.txt'])
  const staging = new AttachmentStaging()
  try {
    const draft = (await staging.pick('chat1', 'file', () => true, async () => paths))!
    assert.equal(draft.kind, 'file')
    assert.deepEqual(draft.items.map(item => item.name), ['a.pdf', 'b.zip', 'c.txt', 'd.bin', 'e.doc', 'f.csv', 'g.md', 'h.log', 'i.key', 'j.xml', 'k.json', 'l.txt'], 'twelve: no cap, the order kept')
    assert.ok(draft.items.every(item => item.kind === 'file'))
    assert.deepEqual(sendGroups(draft.items), draft.items.map(item => [item.id]), 'one message each')
    const ids = draft.items.map(item => staging.messageId(draft.id, [item.id]))
    assert.equal(new Set(ids).size, ids.length, 'each message its own id')
    assert.equal(staging.messageId(draft.id, [draft.items[0]!.id]), ids[0], 'asked again, the same message')
    staging.sent(draft.id, [draft.items[0]!.id])
    assert.ok(staging.holds(draft.id), 'the rest wait for their messages')
    for (const item of draft.items.slice(1)) staging.sent(draft.id, [item.id])
    assert.ok(!staging.holds(draft.id), 'let go with the last')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a drop takes several files too', async () => {
  const { dir, paths } = await files(['one.pdf', 'two.pdf', 'three.pdf'])
  const staging = new AttachmentStaging()
  try {
    const draft = (await staging.drop('chat1', paths, 'file', () => true))!
    assert.deepEqual(draft.items.map(item => item.name), ['one.pdf', 'two.pdf', 'three.pdf'])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('one file stays one message under the selection\'s own id, as before', async () => {
  const { dir, paths } = await files(['only.pdf'])
  const staging = new AttachmentStaging()
  try {
    const draft = (await staging.pick('chat1', 'file', () => true, async () => paths))!
    assert.equal(staging.messageId(draft.id, [draft.items[0]!.id]), draft.id)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('the chat\'s dialog and drop take several files; the box sends files in their order; an inquiry\'s stays one', () => {
  const index = readFileSync('src/main/index.ts', 'utf8')
  const pick = index.slice(index.indexOf("handle('pick-attachment'"), index.indexOf("handle('pick-attachment'") + 900)
  assert.match(pick, /properties: \['openFile', 'multiSelections'\]/)
  const inquiry = index.slice(index.indexOf('return inquiries(uid).pickAttachment('), index.indexOf('return inquiries(uid).pickAttachment(') + 500)
  assert.match(inquiry, /properties: \['openFile'\]/, 'an inquiry room\'s file stays one (not this change)')
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.doesNotMatch(widget, /mode === 'file' && files\.length > 1/)
  const box = readFileSync('src/renderer/src/boxes/send-files-box.tsx', 'utf8')
  assert.match(box, /groups = draft\.kind === 'media' \|\| draft\.kind === 'file' \? sendGroups\(going\)/)
})

// Review 11-21 00:1x (PLAUSIBLE «every picked file in memory»): tdesktop keeps a picked file as its path (PreparedFile.path,
// ui/chat/attach/attach_prepare.h) and reads only the media details of the first album's worth before the box
// (PrepareDetailsInParallel → ReadMediaInformation(path), storage_media_prepare.cpp:134-149 · :464-470; the rest are paths and
// sizes, filesToProcess :404-410); the bytes are read when the file's turn to go comes (FileLoadTask). So several files hold
// their paths, and each is read on its own turn — a file changed since it was picked is said, not sent.
test('several files hold their paths and read each on its turn; a file changed since the pick is refused then', async () => {
  const { dir, paths } = await files(['a.pdf', 'b.pdf', 'c.pdf'])
  const staging = new AttachmentStaging()
  try {
    const draft = (await staging.pick('chat1', 'file', () => true, async () => paths))!
    const [a, , c] = draft.items
    assert.throws(() => staging.prepare('me', 'chat1', draft.id, '', [a!.id], null, false, staging.messageId(draft.id, [a!.id])), /첨부를 준비하지 못했습니다/, 'nothing is held before its turn')
    await staging.load(draft.id, [a!.id])
    const { wire } = staging.prepare('me', 'chat1', draft.id, '', [a!.id], null, false, staging.messageId(draft.id, [a!.id]))
    assert.equal(wire.type, 'file')
    await writeFile(paths[2]!, Buffer.from('changed after the pick, longer than before'))
    await assert.rejects(staging.load(draft.id, [c!.id]), /변경/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('one file is read at its pick as before (an inquiry room\'s path stays the same)', async () => {
  const { dir, paths } = await files(['only.pdf'])
  const staging = new AttachmentStaging()
  try {
    const draft = (await staging.pick('chat1', 'file', () => true, async () => paths))!
    const { wire } = staging.prepare('me', 'chat1', draft.id, '', [draft.items[0]!.id])
    assert.equal(wire.type, 'file')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('the chat\'s send reads the message\'s files on its turn, before it prepares them', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  const pressed = outbox.slice(outbox.indexOf('private async enqueuePressed('), outbox.indexOf('  pause(): void {'))
  assert.ok(pressed.includes('await this.staging.load(id, itemIds)'))
  assert.ok(pressed.indexOf('await this.staging.load(id, itemIds)') < pressed.indexOf('this.staging.prepare('))
  assert.ok(pressed.indexOf("kind: 'attachment-known'") < pressed.indexOf('await this.staging.load(id, itemIds)'), 'a message already queued is not read again')
})
