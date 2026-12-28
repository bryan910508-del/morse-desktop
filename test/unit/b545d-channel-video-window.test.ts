import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { postVideoStart, postVideoWindow } from '../../src/renderer/src/channels/channel-post-video'

// #545 S4 (review 12-22 22:1x «(가) 60 초 구간 끌어 고르기», one rule for the three apps): a video over a minute is sent
// as the minute its owner drags a window to — iOS's picker trim (videoMaximumDuration 60), Android's start/end edit
// (ChannelPostFiles.prepareVideo: end − start ≤ 60 000 ms). It waits on its page with scissors until the minute is used.
test('#545 a video over a minute (and a half second) needs its minute chosen; the window stays inside the video', () => {
  assert.equal(postVideoWindow(60.4), false); assert.equal(postVideoWindow(60.6), true)
  assert.equal(postVideoStart(-5, 100), 0); assert.equal(postVideoStart(12.34, 100), 12.3); assert.equal(postVideoStart(55, 100), 40)
  assert.equal(postVideoStart(3, 64), 3); assert.equal(postVideoStart(9, 64), 4)
})

test('#545 the minute sent is from the chosen start, a minute at most, its picture 0.1 s in', () => {
  const make = readFileSync('src/renderer/src/channels/channel-post-video.ts', 'utf8')
  assert.match(make, /const start = postVideoWindow\(duration\) \? postVideoStart\(from, duration\) : 0, end = Math\.min\(duration, start \+ maxPostVideoSeconds\), length = end - start/)
  assert.match(make, /const posterBlob = await frameAt\(video, Math\.min\(start \+ \.1, start \+ length \/ 2\), signal\)/)
  assert.match(make, /if \(video\.ended \|\| video\.currentTime >= end\) \{ video\.pause\(\); finish\(\) \}/)
  assert.match(make, /return \{ video: bytes, poster, posterURL: await pictureURL\(posterBlob\), duration: length,/)
  // The sound goes into what is sent: the element's sound into the recording's own track.
  assert.match(make, /stream = new MediaStream\(\[\.\.\.canvas\.captureStream\(30\)\.getVideoTracks\(\), \.\.\.sound\.stream\.getAudioTracks\(\)\]\)/)
})

test('#545 the composer: a long video waits for its minute, «게시» waits for it, «이 1분 쓰기» makes it', () => {
  const section = readFileSync('src/renderer/src/channels/channel-post-box.tsx', 'utf8')
  assert.match(section, /if \(postVideoWindow\(info\.duration\)\) \{\n\s+updateVideo\(id, each => \(\{ \.\.\.each, window: \{ duration: info\.duration, start: 0, chosen: false \} \}\)\)/)
  assert.match(section, /if \(!item \|\| item\.stop\.signal\.aborted \|\| item\.made \|\| \(item\.window && !item\.window\.chosen\)\) return/)
  assert.match(section, /updateVideo\(id, each => \(\{ \.\.\.each, progress: 0, window: \{ \.\.\.each\.window!, chosen: true \} \}\)\)\n\s+makeVideo\(id\)/)
  assert.match(section, /item\.stop\.signal, item\.window\?\.start \?\? 0\)/)
  // Taken out at any point — waiting, being made — it stops and its picked file is let go.
  assert.match(section, /item\.stop\.abort\(\)\n\s+if \(item\.source\) void window\.morse\.releaseChannelPostVideo\(accountUid, item\.source\)/)
  const step = readFileSync('src/renderer/src/channels/channel-post-media-step.tsx', 'utf8')
  assert.match(step, /role="slider" tabIndex=\{0\} aria-label=\{tr\('보낼 1분'\)\}/)
  assert.match(step, /if \(event\.key === 'ArrowLeft' \|\| event\.key === 'ArrowRight'\) \{ event\.preventDefault\(\); event\.stopPropagation\(\);/, 'its arrows move the minute, not the page')
  assert.match(step, /<button type="button" className="post-video-window-use" onClick=\{onUse\}>\{tr\('이 1분 쓰기'\)\}<\/button>/)
})

// Review 22:5x: the sent file ran 0.6 s longer than its minute. The recording began before the video did (the encoder
// started, then the player spun up), so it opened on a still, silent stretch. It now begins when the video plays.
test('#545 the recording begins when the video begins playing, not before', () => {
  const make = readFileSync('src/renderer/src/channels/channel-post-video.ts', 'utf8')
  assert.match(make, /video\.addEventListener\('playing', \(\) => \{ if \(recorder!\.state === 'inactive'\) recorder!\.start\(1000\) \}, \{ once: true \}\)\n\s+await context\.resume\(\); await video\.play\(\)/)
  assert.doesNotMatch(make, /recorder\.start\(1000\); await context\.resume\(\)/)
})
