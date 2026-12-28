import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelHome } from '../../src/main/accounts/channel-home'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import { reached } from '../../src/renderer/src/channels/feed-more'
import type { ChannelSummary } from '../../src/shared/channels'

// #891 (contracts/891-channel-feed-more-posts.md): «I put up seven posts today — why does the channel tab show three?» Ten of each channel at first, ten more
// at a time as the tab is scrolled down, in the order they were made to the end; a refresh reads the first ten and leaves what was scrolled to.
const at = (seconds: number): WireObject => ({ timestampValue: { seconds: String(seconds), nanos: 0 } }), text = (value: string): WireObject => ({ stringValue: value })
const summary = (id: string, owned = false): ChannelSummary => ({
  id, name: id, owned, status: 'ready', version: null, publicSharing: null, hasAvatar: false, hasCover: false, avatar: null, cover: null, access: null, editableAccess: null,
  discussion: null, tags: null, description: '', subscriptionListed: !owned, type: 'public', subscriberCount: 1, postCount: 1, updated: { seconds: 1, nanoseconds: 0, id } }) as ChannelSummary
type Held = Record<string, { times: number[]; fails?: 'network' | 'permission' | null; noLast?: boolean }>
const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)) }
function tab(channels: Held, hidden: string[] = []) {
  const reads: string[] = [], items = Object.keys(channels).map(id => summary(id)), words: Record<string, string> = {}; let gate: Promise<void> | null = null, stamp = 0
  const post = (channel: string, seconds: number): FirestoreDocument => { const name = `${documents}/channels/${channel}/posts/${channel}${String(seconds).padStart(5, '0')}`; return {
    name, updateTime: { seconds: '1', nanos: 0 }, fields: { channelId: text(channel), authorId: text('x'), visibility: text('public'), text: text(words[`${channel}${seconds}`] ?? 'w'), createdAt: at(seconds) } } as unknown as FirestoreDocument }
  const reader = {
    async query(parent: string, query: WireObject) {
      const channel = parent.split('/').at(-1)!, held = channels[channel]
      if (!held) return []
      const cursor = (query.startAt as { values: WireObject[] } | undefined)?.values, limit = (query.limit as { value: number }).value
      reads.push(`${channel}${cursor ? '+' : ''}`); if (gate) await gate
      if (held.fails) throw new ReadFailure(held.fails)
      const below = cursor ? Number((cursor[0]!.timestampValue as { seconds: string }).seconds) : Infinity
      return [...held.times].sort((a, b) => b - a).filter(time => time < below).slice(0, limit).map(time => post(channel, time))
    },
    async getDocument(name: string) { const [channel, , id] = name.split('/').slice(-3) as [string, string, string], seconds = Number(id.slice(channel.length)); return channels[channel]?.times.includes(seconds) ? post(channel, seconds) : null },
    close() {}
  }
  const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('unused') } }
  const home = new ChannelHome('me', credentials, { items: () => items, status: () => 'ready', document: id => channels[id] ? { name: `${documents}/channels/${id}`,
    fields: channels[id]!.noLast ? {} : { lastPostAt: at(Math.max(0, ...channels[id]!.times)) } } as unknown as FirestoreDocument : null }, () => true, () => {}, null,
  { has: (channel, id) => hidden.includes(id), count: channel => hidden.filter(id => id.startsWith(channel)).length, ready: async () => {}, resume: () => {}, pause: () => {} }, () => reader as never)
  const times = (): number[] => home.snapshot!.posts.map(item => item.position.seconds), ids = (): string[] => home.snapshot!.posts.map(item => item.id.replace(/([a-z])0+/, '$1'))
  const down = async (): Promise<number[]> => { home.more(); await settle(); return times() }
  // By itself, a minute on (or a new post).
  const again = async (): Promise<void> => { items.forEach(item => { (item as { updated: unknown }).updated = { seconds: 100000 + ++stamp, nanoseconds: 0, id: item.id } }); home.listChanged(); await settle() }
  return { home, reads, items, words, times, ids, down, again, hold: (value: Promise<void> | null) => { gate = value }, open: async () => { home.open(); await settle() } }
}
const run = (from: number, to: number, step = 1): number[] => { const all: number[] = []; for (let time = from; time >= to; time -= step) all.push(time); return all }

test('seven posts of one channel are seven', async () => {
  const t = tab({ a: { times: run(7, 1) } }); await t.open()
  assert.deepEqual(t.times(), run(7, 1)); assert.equal(t.home.snapshot!.more, 'end'); t.home.closeAll()
})

test('twenty-five of one channel come ten at a time, to the last one', async () => {
  const t = tab({ a: { times: run(25, 1) } }); await t.open()
  assert.deepEqual(t.times(), run(25, 16)); assert.equal(t.home.snapshot!.more, 'ready')
  assert.deepEqual(await t.down(), run(25, 6)); assert.deepEqual(await t.down(), run(25, 1)); assert.equal(t.home.snapshot!.more, 'end')
  t.home.more(); await settle(); assert.deepEqual(t.reads, ['a', 'a+', 'a+'], 'nothing more is asked for at the end'); t.home.closeAll()
})

test('two channels stay in order to the end: no older post is drawn before what may still come in above it', async () => {
  const t = tab({ a: { times: run(100, 66) }, b: { times: run(99, 3, 4) } }); await t.open()
  const order = [...run(100, 66), ...run(99, 3, 4)].sort((a, b) => b - a)
  for (let i = 0; i < 12; i++) {
    const before = t.ids(); assert.deepEqual(t.times(), order.slice(0, before.length))
    await t.down(); assert.deepEqual(t.ids().slice(0, before.length), before, 'what was drawn stays where it was')
  }
  assert.equal(t.home.snapshot!.posts.length, order.length); assert.equal(t.home.snapshot!.more, 'end'); t.home.closeAll()
})

test('a refresh reads the first ten: a new one comes, a deleted one goes, new words are drawn, and what was scrolled to stays', async () => {
  const channels: Held = { a: { times: run(40, 1) } }, t = tab(channels); await t.open(); await t.down(); await t.down(); assert.deepEqual(t.times(), run(40, 11))
  channels.a!.times = [41, ...run(40, 1).filter(time => time !== 38)]; t.words.a39 = '고친 글'; t.reads.length = 0; await t.again()
  assert.deepEqual(t.times(), [41, 40, 39, ...run(37, 11)]); assert.deepEqual(t.reads, ['a']); assert.equal(t.home.snapshot!.posts[2]!.text, '고친 글')
  // More new ones than ten since: read on until they reach what is on screen.
  channels.a!.times = run(65, 1).filter(time => time !== 38); t.reads.length = 0; await t.again()
  assert.deepEqual(t.times(), run(65, 11).filter(time => time !== 38)); assert.deepEqual(t.reads, ['a', 'a+', 'a+']); assert.deepEqual(await t.down(), run(65, 1).filter(time => time !== 38))
  // Asked for by hand: only the first ten, the rest read again on the way down.
  channels.a!.times = run(65, 1).filter(time => time !== 20); t.home.refresh(); await settle(); assert.deepEqual(t.times(), run(65, 56)); t.home.closeAll()
})

test('a refresh while the next ones are on their way: none twice, none missing', async () => {
  const channels: Held = { a: { times: run(40, 1) }, b: { times: run(40, 1) } }, t = tab(channels); await t.open()
  let release!: () => void; t.hold(new Promise<void>(resolve => { release = resolve })); t.home.more(); assert.equal(t.home.snapshot!.more, 'loading')
  channels.a!.times = [50, ...channels.a!.times]; const refreshed = t.again(); t.hold(null); release(); await refreshed; await settle()
  for (let i = 0; i < 12 && t.home.snapshot!.more === 'ready'; i++) await t.down()
  assert.equal(t.ids().length, 81); assert.equal(new Set(t.ids()).size, 81); assert.deepEqual(t.times(), [...t.times()].sort((a, b) => b - a)); t.home.closeAll()
})

test('a page asked for before the list was read anew does not leave a hole', async () => {
  const t = tab({ a: { times: run(40, 1) } }); await t.open(); await t.down(); assert.deepEqual(t.times(), run(40, 21))
  let release!: () => void; t.hold(new Promise<void>(resolve => { release = resolve })); t.home.more(); t.hold(null)
  t.home.refresh(); await settle(); assert.deepEqual(t.times(), run(40, 31)); release(); await settle()
  const now = t.times(); assert.deepEqual(now, run(40, 41 - now.length)); for (let i = 0; i < 6 && t.home.snapshot!.more === 'ready'; i++) await t.down()
  assert.deepEqual(t.times(), run(40, 1)); t.home.closeAll()
})

test('hidden posts are left out and do not count; a list of them only still goes on', async () => {
  const t = tab({ a: { times: run(30, 1) } }, ['a00030', 'a00028']); await t.open(); assert.deepEqual(t.times(), [29, ...run(27, 19)]); t.home.closeAll()
  const all = tab({ a: { times: run(35, 1) } }, run(35, 6).map(time => `a${String(time).padStart(5, '0')}`)); await all.open()
  assert.deepEqual([all.times(), all.home.snapshot!.more], [[], 'ready']); assert.deepEqual(await all.down(), run(5, 1)); all.home.closeAll()
})

test('a channel whose last post is older than the first screen waits, and comes in its place', async () => {
  const held: Held = { a: { times: run(100, 91) }, b: { times: run(90, 81) }, c: { times: run(80, 71) }, d: { times: run(60, 51) }, e: { times: run(50, 41) }, f: { times: run(40, 31) }, g: { times: run(20, 1) }, h: { times: [95], noLast: true } }
  const t = tab(held); await t.open(); assert.ok(!t.reads.includes('g'), t.reads.join()); assert.ok(t.reads.includes('h'), 'one that does not say when is read')
  for (let i = 0; i < 12 && t.home.snapshot!.more === 'ready'; i++) await t.down()
  const all = Object.values(held).flatMap(item => item.times).sort((a, b) => b - a); assert.deepEqual(t.times(), all); t.home.closeAll()
})

test('one that cannot be read holds up none of the others; with none at all, «again» is offered and works', async () => {
  const channels: Held = { a: { times: run(100, 92), fails: 'network' }, b: { times: run(60, 41) } }, t = tab(channels); await t.open()
  assert.deepEqual(t.times(), run(60, 51)); assert.deepEqual(await t.down(), run(60, 41))
  // What the tab had of a channel stays when its reading fails; one that may no longer be read goes.
  channels.b!.fails = 'network'; await t.again(); assert.deepEqual(t.times(), run(60, 41)); channels.b!.fails = 'permission'; await t.again(); assert.deepEqual(t.times(), [])
  await t.down(); assert.equal(t.home.snapshot!.more, 'error'); channels.a!.fails = null; assert.deepEqual(await t.down(), run(100, 92)); assert.equal(t.home.snapshot!.more, 'end'); t.home.closeAll()
  // Refused further down: that channel ends there.
  const two: Held = { a: { times: run(100, 81) }, b: { times: run(60, 41) } }, u = tab(two); await u.open(); two.a!.fails = 'permission'; await u.down(); assert.deepEqual(u.times(), [...run(100, 91), ...run(60, 51)]); assert.deepEqual(await u.down(), [...run(100, 91), ...run(60, 41)]); u.home.closeAll()
})

// The iPhone's review of 12-24 (1.0.34), the same here: a page refused for a moment (the app's check not renewed yet) ended its channel until «새로 고침».
test('refused once further down, a channel goes on when the tab reads it again', async () => {
  const channels: Held = { a: { times: run(60, 1) } }, t = tab(channels); await t.open(); await t.down(); assert.deepEqual(t.times(), run(60, 41))
  channels.a!.fails = 'permission'; assert.deepEqual(await t.down(), run(60, 41)); assert.equal(t.home.snapshot!.more, 'end'); channels.a!.fails = null; await t.again()
  assert.deepEqual([t.times(), t.home.snapshot!.more], [run(60, 41), 'ready']); assert.deepEqual(await t.down(), run(60, 31))
  // One read to its real end stays there.
  for (let i = 0; i < 6 && t.home.snapshot!.more === 'ready'; i++) await t.down()
  assert.deepEqual(t.times(), run(60, 1)); t.reads.length = 0; await t.again(); assert.equal(t.home.snapshot!.more, 'end'); assert.deepEqual(t.reads, ['a']); t.home.closeAll()
})

test('a post far down that was changed is the one read just now, found by its channel and id, and stays so after a refresh', async () => {
  const t = tab({ a: { times: run(40, 1) } }); await t.open(); await t.down(); await t.down(); assert.deepEqual(t.times(), run(40, 11))
  t.words.a15 = '방금 읽은 글'; t.home.refreshPost('a', 'a00015'); await settle()
  const words = (): string => t.home.snapshot!.posts.find(item => item.id === 'a00015')!.text; assert.equal(words(), '방금 읽은 글')
  await t.again(); assert.equal(words(), '방금 읽은 글'); assert.deepEqual(t.times(), run(40, 11)); t.home.closeAll()
})

test('a channel left holds nothing back; a post opened that is gone leaves the tab', async () => {
  const channels: Held = { a: { times: run(100, 81) }, b: { times: run(60, 41) } }, t = tab(channels); await t.open(); assert.deepEqual(t.times(), run(100, 91))
  t.items.shift(); assert.deepEqual(t.times(), run(60, 51)); channels.b!.times = run(60, 41).filter(time => time !== 55)
  t.home.refreshPost('b', 'b00055'); await settle(); assert.deepEqual(t.times(), run(60, 51).filter(time => time !== 55)); t.home.closeAll()
})

test('the screen of all channels is named in the plural where a language has one', () => {
  for (const [file, line] of [['src/renderer/src/window/main-menu-items.tsx', /label: tr\('채널', \[\], 'folder'\), separatorBefore: true, onClick: \(\) => controller\.showChannels\(\)/],
    ['src/renderer/src/channels/channel-home.tsx', /className="channel-home-back" onClick=\{back\}><ArrowLeft size=\{16\} \/>\{tr\('채널', \[\], 'folder'\)\}/], ['src/renderer/src/channels/channels-widget.tsx', /aria-label=\{tr\('채널', \[\], 'folder'\)\}/]] as const) assert.match(readFileSync(file, 'utf8'), line)
  const word = (language: string): string => (JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, string>)['채널\u0004folder']!
  assert.deepEqual([word('en'), word('ru'), word('ja')], ['Channels', 'Каналы', 'チャンネル'])
})

test('the window: the third card from the end, on screen or passed, asks; the end shows a wait or «다시 시도»', () => {
  const box = (top: number, bottom: number | null) => ({ boundingClientRect: { top }, rootBounds: bottom === null ? null : { bottom } })
  assert.deepEqual([reached(box(500, 600)), reached(box(-900, 600)), reached(box(700, 600)), reached(box(0, 0)), reached(box(0, null))], [true, true, false, false, false])
  const hook = readFileSync('src/renderer/src/channels/feed-more.ts', 'utf8'), feed = readFileSync('src/renderer/src/channels/channel-home.tsx', 'utf8'), main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(hook, /cards\[cards\.length - cardsBeforeEnd\] \?\? element\.querySelector\('\[data-feed-end\]'\)/); assert.match(hook, /cardsBeforeEnd = 3/)
  assert.match(feed, /useFeedMore\(accountUid, feedPosts, home\.more, posts\.length\)/); assert.match(feed, /home\.more === 'error' &&[\s\S]{0,200}window\.morse\.moreChannelHome\(accountUid\)/)
  assert.match(feed, /openedChannelHomePost\(accountUid, post\.channelId, post\.id\)/); assert.match(main, /handle\('more-channel-home'[\s\S]{0,160}channelHome\.more\(\)/); assert.match(main, /channelHome\.refreshPost\(identifier\(channelId\), identifier\(postId\)\)/)
})
