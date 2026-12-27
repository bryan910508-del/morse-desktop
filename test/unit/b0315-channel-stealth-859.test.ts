import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelStories, type ChannelStoryFeed } from '../../src/main/accounts/channel-stories'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'

// #859 (marketing 12-24, screen texts 3): «스토리 몰래 보기» kept no record of a contact's story, and always left one on a channel's.
const auth = { signal: new AbortController().signal } as unknown as ReadCredentials
function room(stealth: () => boolean) {
  const writes: string[] = [], feed = { feedStories: () => [], mark: () => undefined, noteRead: () => true, inFeed: () => true, storyDeleted() {} } as ChannelStoryFeed
  const stories = new ChannelStories('me', auth, () => true, () => {}, feed, () => null, async () => ({}), stealth)
  const row = (id: string, authorId = 'owner1') => ({ story: { id, authorId, viewed: authorId === 'me', reaction: null, createdAt: 1000 }, storyPath: `channels/ch1/stories/${id}` })
  Object.assign(stories, { reader: { commitStoryWrite: async (write: unknown) => { writes.push(JSON.stringify(write)) } }, lists: new Map([['ch1', { rows: [row('S1'), row('S2'), row('MINE', 'me')], readAt: Date.now() }]]) })
  return { stories, writes, views: () => writes.filter(each => each.includes('/views/')).length }
}

test('a channel story watched with «스토리 몰래 보기» on leaves no record; what is read moves on, on this account alone', async () => {
  let on = true; const one = room(() => on)
  await one.stories.markViewed('ch1', 'S1'); assert.equal(one.views(), 0); assert.equal(one.writes.length, 1, 'the read mark is this account\'s own')
  // Asked at each showing: turned off, the next one is recorded, once.
  on = false; await one.stories.markViewed('ch1', 'S2'); assert.equal(one.views(), 1); await one.stories.markViewed('ch1', 'S2'); assert.equal(one.views(), 1)
  await one.stories.markViewed('ch1', 'MINE'); assert.equal(one.views(), 1)
})

test('a reaction still says who sent it, and the setting says so', async () => {
  const one = room(() => true); await one.stories.react('ch1', 'S1', '🔥'); assert.equal(one.views(), 1)
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /channelId => this\.channelStoryRole\(channelId\), undefined, \(\) => events\.storyStealth\(\)\)/)
  assert.match(readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8'), /켜면 이 컴퓨터에서 스토리를 볼 때 열람 기록을 남기지 않습니다\. 반응을 보내면 스토리를 올린 사람이 내가 본 것을 알 수 있습니다\./)
})
