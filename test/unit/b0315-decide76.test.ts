import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// Decide-76 K4 (review 05:5x): a contact card's kind in the list line read the contacts tab's name — «Contacts» · «Контакты» · «友だち».
// Telegram names the message «Contact» (lng_in_dlg_contact, lang.strings:4940); the kind has its own words now, after Telegram's
// official UI (en · ru · ja), Korean unchanged.
test('D76-K4 a contact card\'s kind is «Contact», not the contacts tab', () => {
  const preview = readFileSync('src/shared/chat-list-preview.ts', 'utf8')
  assert.match(preview, /contact: \(\) => tr\('연락처', \[\], 'kind'\)/)
  const words: Record<string, string> = { en: 'Contact', ru: 'Контакт', ja: '連絡先' }
  for (const [language, word] of Object.entries(words)) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, string>
    assert.equal(table['연락처\u0004kind'], word, language)
  }
})

// Decide-76 C5 (review 05:5x «A1 처럼»): a post with more than 100 comments showed none, only «댓글이 100개를 넘습니다». tdesktop
// pages a thread (data_replies_list.cpp:584-601), iOS shows its first 100 (ChannelService.swift:1406-1413). Now the first 100 by
// the server's order stay live and «더 보기» reads the next 80 after the last one — in the channel's pane and the public preview.
test('D76-C5 over 100 comments: the first 100 listed, «더 보기» reads on', async () => {
  const { ChannelComments } = await import('../../src/main/accounts/channel-comments')
  const parent = 'projects/talky-a38c3/databases/(default)/documents/channels/c1/posts/p1'
  const doc = (n: number) => { const id = `k${String(n).padStart(3, '0')}`; return { name: `${parent}/comments/${id}`, updateTime: { seconds: '1', nanos: 0 },
    fields: { channelId: { stringValue: 'c1' }, postId: { stringValue: 'p1' }, text: { stringValue: `글 ${n}` }, authorId: { stringValue: `a${n}` }, authorName: { stringValue: `사람 ${n}` },
      createdAt: { timestampValue: { seconds: String(1000 + n), nanos: 0 } } } } }
  let push: ((rows: Map<string, unknown>) => void) | null = null
  const asked: string[] = []
  const reader = {
    watch: (target: { query?: { structuredQuery?: { from?: { collectionId: string }[] } } }, _signal: unknown, handlers: { snapshot(rows: Map<string, unknown>): void }) => {
      if (target.query?.structuredQuery?.from?.[0]?.collectionId === 'comments') push = handlers.snapshot
      return () => {}
    },
    getDocument: async () => null,
    query: async (at: string, structured: { startAt: { values: { referenceValue: string }[] } }) => { asked.push(`${at}|${structured.startAt.values[0]!.referenceValue}`); return Array.from({ length: 30 }, (_, i) => doc(100 + i)) },
    close: () => {}
  }
  const comments = new ChannelComments('me', { signal: new AbortController().signal } as never, (() => ({ reader, post: {} })) as never, () => {})
  comments.open({ selectionId: 's1', requestId: 'r1', channelId: 'c1', postId: 'p1', revision: '1:0' })
  push!(new Map(Array.from({ length: 101 }, (_, i) => doc(i)).map(item => [item.name, item])))
  let shown = comments.snapshot!
  assert.equal(shown.status, 'ready')
  assert.equal(shown.items.length, 100)
  assert.equal(shown.more, true)
  await comments.more('s1')
  assert.deepEqual(asked, [`${parent}|${parent}/comments/k099`])
  shown = comments.snapshot!
  assert.equal(shown.items.length, 130)
  assert.equal(shown.more, false)
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /handle\('more-channel-comments', \(uid, selectionId\) => \{\n\s+if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제해 주세요\.'\)\)\n\s+return accounts\.requireActive\(identifier\(uid\)\)\.channels\.posts\.comments\.more\(identifier\(selectionId\)\)/)
  assert.match(index, /handle\('more-public-preview-comments', \(uid, selectionId\) => \{\n\s+if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제해 주세요\.'\)\)\n\s+return accounts\.requireActive\(identifier\(uid\)\)\.channelPublicPreview\.comments\.more\(identifier\(selectionId\)\)/)
  for (const file of ['src/main/accounts/channel-comments.ts', 'src/main/accounts/channel-public-comments.ts']) assert.doesNotMatch(readFileSync(file, 'utf8'), /댓글이 100개를 넘습니다/, file)
  const panel = readFileSync('src/renderer/src/channels/channel-comments-panel.tsx', 'utf8')
  assert.match(panel, /snapshot\?\.status === 'ready' && snapshot\.more && <div className="notes-more"><button className="button flat" disabled=\{paging\} onClick=\{\(\) => \{ void more\(\) \}\}>\{paging && <Spinner size=\{14\} \/>\}\{tr\('더 보기'\)\}<\/button><\/div>/)
})
