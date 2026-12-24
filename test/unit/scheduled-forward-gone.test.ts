import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { draftSourcesLeft } from '../../src/main/accounts/scheduled-forward'
import { forwardCopyWire } from '../../src/main/storage/forward-media-table'
import type { PreparedForwardMedia } from '../../src/main/storage/forward-media-protocol'

// Contract F-forward «검토 정함 18:2x»: the draft's originals all gone — the field empties and the text goes alone (tdesktop:
// finishForwarding forwards nothing after the text; Android MC :5914-5918), with the send's «원본이 사라짐» words. Some
// gone — the whole is refused (②), as nothing may be sent filtered.
test('F3: all gone, some gone, none gone', () => {
  assert.equal(draftSourcesLeft(3, 0), 'gone')
  assert.equal(draftSourcesLeft(3, 2), 'some')
  assert.equal(draftSourcesLeft(3, 3), 'all')
})

test('F3: all gone — the field empties, the text is written alone, and the composer hears «원본이 사라짐»', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const body = session.slice(session.indexOf('async scheduleForwardDraft('), session.indexOf('async cancelDeferred('))
  assert.match(body, /const left = draftSourcesLeft\(held\.sources\.length, sources\.length\)\n\s*if \(left === 'gone'\) \{\n\s*this\.forwardDrafts\.clear\(dialog\.id, held\.revision\)\n\s*const gone = tr\('원본이 변경되었거나 만료되었습니다\. 최신 메시지를 다시 선택해 주세요\.'\)\n\s*if \(!text\) throw new Error\(gone\)\n\s*await this\.writeDeferredText\(target, text\)\n\s*return \{ partial: gone \}\n\s*\}/)
  assert.match(body, /if \(left === 'some'\) throw new Error\(tr\('이 전달은 지금 보내기로만 할 수 있습니다\.'\)\)/)
})

// Server report 2026-11-19-scheduled-forward-apps-check.md §3 R1: the server compares thumbDatas with mediaKeys
// (albumThumbs, morse-message-authority.js:74-78); a copy with one photo carries no mediaKeys, so a thumbDatas of one is
// refused (policyRejected) — such an original (one mediaKeys, one thumbDatas) is another app's. A copy carries thumbDatas
// only beside its mediaKeys; thumbData stays.
const bucket = 'talky-a38c3.firebasestorage.app'
const photo = (urls: string[], thumbDatas: string[]): PreparedForwardMedia => ({ kind: 'image', metadata: { thumbData: 'AAAA', thumbDatas }, caption: '', isSilent: false, blind: false,
  parts: [], shared: { urls, targets: ['chat1'], name: 'p.jpg' } } as unknown as PreparedForwardMedia)
const request = { source: { chatId: 'src1', messageId: 'm1', version: '1:0' } }
test('R1: one photo goes without thumbDatas; an album keeps them beside its mediaKeys', () => {
  const one = forwardCopyWire('me', request, photo([`gs://${bucket}/chat_media/src1/a.jpg`], ['BBBB']), { chatId: 'chat1', messageId: 'c1' })!
  assert.equal(one.mediaKeys, undefined)
  assert.equal(one.thumbDatas, undefined)
  assert.equal(one.thumbData, 'AAAA')
  const two = forwardCopyWire('me', request, photo([`gs://${bucket}/chat_media/src1/a.jpg`, `gs://${bucket}/chat_media/src1/b.jpg`], ['BBBB', 'CCCC']), { chatId: 'chat1', messageId: 'c2' })!
  assert.deepEqual(two.mediaKeys?.length, 2)
  assert.deepEqual(two.thumbDatas, ['BBBB', 'CCCC'])
  // The copy that uploads again takes the same fields (copyFields), so its one photo goes without them as well.
  const table = readFileSync('src/main/storage/forward-media-table.ts', 'utf8')
  assert.equal((table.match(/= copyFields\(request, media, shared\)/g) ?? []).length, 2)
})
