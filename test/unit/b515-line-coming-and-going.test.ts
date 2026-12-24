import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { LineRounds, lineRoundDrops, lineRoundsMs, nextPhotoLoad, photoLoadAsks, photoLoadStart, photoLoadView, photoRetryDelay } from '../../src/renderer/src/history/photo-load'

// #515 (Phase1 12-21 22:23, review 23:1x): each return of the line gave a photo its five asks anew, so a line that kept coming and
// going had one address asked twenty-one times in a minute and a half.
function asks(minutes: number, backEverySeconds: number): number[] {
  const rounds = new LineRounds(), at: number[] = []; let state = photoLoadStart, retry: number | null = null
  for (let now = 0; now < minutes * 60_000; now += 100) {
    if (now && now % (backEverySeconds * 1000) === 0 && rounds.mayAsk(now)) { state = nextPhotoLoad(state, 'line-back'); retry = null }
    if (retry !== null && now >= retry) { retry = null; state = nextPhotoLoad(state, 'retry') }
    if (photoLoadAsks(state)) { at.push(now); state = nextPhotoLoad(state, 'line-dropped'); rounds.dropped(now); const wait = photoRetryDelay(state); retry = wait === null ? null : now + wait }
  }
  return at
}
test('#515 ③-1: a line that comes and goes is answered within a limit; after a while it is asked again', () => {
  const busy = asks(30, 10)
  for (const start of busy) assert.ok(busy.filter(at => at >= start && at < start + lineRoundsMs).length <= lineRoundDrops + 6, `from ${start}`)
  assert.ok(busy.some(at => at >= lineRoundsMs), 'not given up for good')
  assert.equal(asks(5, 10_000).length, 6, 'one outage: the first and its five, as before')
})

test('#515 ③-2: past the limit the arrow is there, and a press asks at once', () => {
  let state = photoLoadStart; const rounds = new LineRounds()
  for (let i = 0; i < 6; i++) { state = nextPhotoLoad(nextPhotoLoad(state, 'retry'), 'line-dropped'); rounds.dropped(i) }
  assert.equal(rounds.mayAsk(10), true, 'one round is not the limit'); for (let i = 6; i < lineRoundDrops; i++) rounds.dropped(i)
  assert.equal(rounds.mayAsk(100), false); assert.equal(photoLoadView(state, true, false, false).fetches, true)
  assert.equal(photoLoadAsks(nextPhotoLoad(state, 'pressed-download')), true); assert.equal(rounds.mayAsk(lineRoundsMs + lineRoundDrops), true)
})

test('#515 ③-3: the tile and the sticker ask by it', () => {
  const source = readFileSync('src/renderer/src/history/message.tsx', 'utf8'), hook = source.slice(source.indexOf('function useLineRetry('), source.indexOf('export function MediaTile('))
  assert.match(hook, /if \(load\.waiting\) rounds\.current\.dropped\(Date\.now\(\)\)/); assert.match(hook, /if \(lineReady && rounds\.current\.mayAsk\(Date\.now\(\)\)\) step\('line-back'\)/)
})
