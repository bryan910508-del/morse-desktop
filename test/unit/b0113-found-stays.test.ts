import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelDiscovery } from '../../src/main/accounts/channel-discovery'
import { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// User 12-25 («사용자가 느끼기에 불편한게 없는지 한번더 확인해라»): the channels a search had found went away after a minute, with «검색 결과의 표시 시간이
// 지났습니다. 다시 검색해 …» in their place, also under a channel opened from them and closed again. Telegram's stay while the words do. A channel opened
// from the list is read and followed by itself (ChannelPublicPreview.begin), so a list an hour old shows nothing it should not.
const read = (path: string): string => readFileSync(`src/${path}`, 'utf8')
const channel = (id: string, name: string): FirestoreDocument => ({
  name: `${documents}/channels/${id}`, updateTime: { seconds: '1798192800', nanos: 0 },
  fields: { id: { stringValue: id }, name: { stringValue: name }, type: { stringValue: 'public' }, isPublic: { booleanValue: true }, createdAt: { timestampValue: { seconds: '1796119200', nanos: 0 } }, subscriberCount: { integerValue: '7' } }
})

test('what a channel search found stays, and opens, for as long as its words stand there', async t => {
  t.mock.method(FirestoreReader.prototype, 'discoverChannels', async (_query: unknown, kind: string) => kind === 'name' ? [channel('c1', '모스 소식')] : [])
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-25T12:00:00Z') })
  const discovery = new ChannelDiscovery({ signal: new AbortController().signal } as never, () => true, () => {})
  await discovery.search({ requestId: 'search-1', query: '모스' })
  const [row] = discovery.snapshot.rows
  assert.deepEqual([discovery.snapshot.status, row?.name], ['ready', '모스 소식'])
  t.mock.timers.tick(3600000)
  assert.equal(discovery.snapshot.status, 'ready')
  assert.deepEqual(discovery.snapshot.rows.map(found => found.id), ['c1'])
  assert.doesNotThrow(() => discovery.selection({ requestId: 'preview-1', searchRequestId: 'search-1', channelId: 'c1', version: row!.version }))
  // Another search, or none: what was found is gone with its words.
  assert.throws(() => discovery.selection({ requestId: 'preview-2', searchRequestId: 'search-0', channelId: 'c1', version: row!.version }))
  discovery.dismiss('search-1')
  assert.deepEqual([discovery.snapshot.status, discovery.snapshot.rows.length], ['idle', 0])
  discovery.close()
})

test('a search the dropped line left unanswered is asked again once the line is back: a channel, a Morse ID, the blocked list', () => {
  const home = read('renderer/src/channels/channel-home.tsx'), contacts = read('renderer/src/boxes/contacts-box.tsx'), security = read('renderer/src/settings/security-boxes.tsx')
  assert.match(home, /useLineBack\(search\?\.status === 'error', \(\) => setAgain\(value => value \+ 1\)\)/)
  assert.match(home, /\}, \[accountUid, text, again\]\)/)
  assert.match(contacts, /useLineBack\(search\?\.status === 'error', \(\) => setAgain\(value => value \+ 1\)\)/)
  assert.match(contacts, /\}, \[accountUid, id, again\]\)/)
  assert.match(security, /const read = \(live: \(\) => boolean\): void => \{ setError\(''\); void loadBlockedUsers\(accountUid\)/); assert.match(security, /useRead\(accountUid, !users, read\)/)
  // A category and the channels to find under it: the same as their «다시 시도».
  assert.match(home, /function Unread\(\{ again \}: \{ again\(\): void \}\) \{\n\s+useLineBack\(true, again\)/)
})

test('a channel search that failed says to try again, not to look at a list «below» that is not there', () => {
  const home = read('renderer/src/channels/channel-home.tsx')
  assert.match(home, /search\.nameResult === 'permission' \|\| search\.tagResult === 'permission' \? search\.message\s*:\s*tr\('검색하지 못했어요\. 잠시 후 다시 시도해 주세요\.'\)/)
})
