import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { desktop } from '../../src/renderer/src/app/store'
import { serverTimeNow } from '../../src/renderer/src/app/server-time'
import { storyAgo } from '../../src/renderer/src/stories/story-viewer'

// B555 덧 (review 11-10): the window's «N분 전» on a story and «만료된 스토리에 대한 답장» on a reply compare a time the server
// gave with the server's time — main's serverClockOffset in the snapshot (B409-2) — as tdesktop compares them with
// base::unixtime::now() (media/stories/media_stories_header.cpp:204-212 · :383 · :968, data/data_story.cpp:302-303).
const hour = 3_600_000
function offset(ms: number | undefined): void { (desktop as unknown as { current: unknown }).current = ms === undefined ? null : { serverClockOffset: ms } }

test('B555 덧: the window\'s server time is this computer\'s clock plus main\'s difference; none yet is no difference', () => {
  try {
    offset(undefined); assert.ok(Math.abs(serverTimeNow() - Date.now()) < 50)
    for (const ms of [2 * hour, 0, -2 * hour]) { offset(ms); assert.ok(Math.abs(serverTimeNow() - (Date.now() + ms)) < 50, `${ms}`) }
    assert.equal(serverTimeNow(Number.NaN, 1000), 1000, 'a difference that is not a number counts as none')
  } finally { offset(undefined) }
})

test('B555 덧: «N분 전» counts from the server\'s time — the server ahead 2 h, level, behind 2 h', () => {
  try {
    const local = Date.now(), createdAt = local - 30 * 60000
    offset(2 * hour); assert.equal(storyAgo(createdAt), '2시간 전', 'a story the server dated 2 h 30 m ago')
    offset(0); assert.equal(storyAgo(createdAt), '30분 전', 'level: as before')
    offset(-2 * hour); assert.equal(storyAgo(createdAt), '방금', 'the server is behind this computer: the story is new to it')
    assert.equal(storyAgo(1_000_000, 1_000_000 + 5 * 60000), '5분 전', 'a given now is used as it is')
  } finally { offset(undefined) }
})

test('B555 덧: a reply\'s story quote says «만료된» by the server\'s time', () => {
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /source\.expiresAt !== null && source\.expiresAt < serverTimeNow\(\) \? tr\('만료된 스토리에 대한 답장'\)/)
  assert.doesNotMatch(message, /expiresAt < Date\.now\(\)/)
  assert.match(readFileSync('src/renderer/src/stories/story-viewer.tsx', 'utf8'), /export function storyAgo\(time: number, now: number = serverTimeNow\(\)\): string \{\n {2}const minutes = Math\.floor\(\(now - time\) \/ 60000\)/)
})
