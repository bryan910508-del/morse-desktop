import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// Decide-73 (review 12-16 04:5x; reports/desktop/2026-12-16-p2-gaps-72.md R2): «모두에게 삭제» in the creator's leave choice deletes the
// group for everyone only once asked — tdesktop's «Delete group» asks lng_sure_delete_group (edit_peer_info_box.cpp:3066-3082), iOS's
// «그룹 삭제» asks group.deleteGroupConfirm (GroupProfileView.swift:290-294). The words are iOS's (ko · en · ru); ja after Telegram's UI.
test('D73-R2 deleting a group for everyone is asked first, in all four languages', () => {
  const box = readFileSync('src/renderer/src/dialogs/chat-delete-box.tsx', 'utf8')
  const leave = box.slice(box.indexOf('export function showGroupLeaveChoice'), box.indexOf('export async function runChatDelete'))
  assert.match(leave, /if \(forEveryone && !await confirmBox\(\{ title: tr\('그룹 삭제'\), text: tr\('모든 멤버에게서 이 그룹이 삭제됩니다\. 계속할까요\?'\), confirm: tr\('그룹 삭제'\), danger: true \}\)\) return\n\s+onChoose\(forEveryone\)/)
  const words: Record<string, [string, string]> = {
    en: ['Delete group', 'This group will be deleted for all members. Continue?'],
    ru: ['Удалить группу', 'Группа будет удалена для всех участников. Продолжить?'],
    ja: ['グループを削除', 'このグループはすべてのメンバーから削除されます。続行しますか？']
  }
  for (const [language, [title, text]] of Object.entries(words)) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, string>
    assert.equal(table['그룹 삭제'], title, language)
    assert.equal(table['모든 멤버에게서 이 그룹이 삭제됩니다. 계속할까요?'], text, language)
  }
})

// A1 (gaps-72): a channel with more than 100 subscribers listed none, so its owner could not make anyone an admin (the appointment
// takes its person from this list, channels.ts). tdesktop pages through the whole list (ParticipantsBoxController loadMoreRows); iOS
// reads the first 100 (ChannelService.swift:745). Now the first 100 by the server's own order (document name) stay live, and «더 보기»
// reads the next 80 after the last one (FirestoreReader.query answers at most 80).
test('D73-A1 over 100 subscribers: the first 100 listed, «더 보기» reads on from the last one', async () => {
  const { ChannelSubscribersReader } = await import('../../src/main/accounts/channel-subscribers')
  const parent = 'projects/talky-a38c3/databases/(default)/documents/channels/c1'
  const doc = (n: number) => { const uid = `u${String(n).padStart(3, '0')}`; return { name: `${parent}/subscribers/${uid}`, fields: { displayName: { stringValue: `사람 ${n}` } } } }
  let push: ((rows: Map<string, unknown>) => void) | null = null
  const asked: unknown[] = []
  const reader = {
    watch: (_query: unknown, _signal: unknown, handlers: { snapshot(rows: Map<string, unknown>): void }) => { push = handlers.snapshot; return () => {} },
    query: async (at: string, structured: { startAt: { values: { referenceValue: string }[] } }) => {
      asked.push([at, structured.startAt.values[0]!.referenceValue])
      return Array.from({ length: 30 }, (_, i) => doc(100 + i))
    }
  }
  const source = ((channelId: string) => ({ doc: { name: `channels/${channelId}`, fields: { ownerId: { stringValue: 'owner' } } }, reader })) as never
  const list = new ChannelSubscribersReader('owner', { signal: new AbortController().signal } as never, source, () => {})
  list.open({ requestId: 'r1', channelId: 'c1' })
  push!(new Map(Array.from({ length: 101 }, (_, i) => doc(i)).map(item => [item.name, item])))
  let shown = list.snapshot!
  assert.equal(shown.status, 'ready')
  assert.equal(shown.rows.length, 100)
  assert.equal(shown.more, true)
  assert.ok(!shown.rows.some(row => row.uid === 'u100'), 'the 101st waits for «더 보기»')
  await list.more('r1')
  assert.deepEqual(asked, [[parent, `${parent}/subscribers/u099`]])
  shown = list.snapshot!
  assert.equal(shown.rows.length, 130)
  assert.equal(shown.more, false, 'a short page ends the list')
  const source2 = readFileSync('src/main/accounts/channel-subscribers.ts', 'utf8')
  assert.doesNotMatch(source2, /일부만 전체 목록처럼 표시하지 않습니다/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('more-channel-subscribers', \(uid, requestId\) => \{\n\s+if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제해 주세요\.'\)\)\n\s+return accounts\.requireActive\(identifier\(uid\)\)\.channels\.subscribers\.more\(identifier\(requestId\)\)/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /moreChannelSubscribers: \(uid, requestId\) => ipcRenderer\.invoke\('morse:more-channel-subscribers', uid, requestId\)/)
  const box = readFileSync('src/renderer/src/channels/channel-members-box.tsx', 'utf8')
  assert.match(box, /kind === 'subscribers' && subscribers\?\.status === 'ready' && subscribers\.more && <div className="notes-more"><button className="button flat" disabled=\{paging\} onClick=\{\(\) => \{ void more\(\) \}\}>\{paging && <Spinner size=\{14\} \/>\}\{tr\('더 보기'\)\}<\/button><\/div>/)
})
