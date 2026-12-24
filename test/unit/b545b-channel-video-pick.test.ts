import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { rangedFileResponse } from '../../src/main/media/channel-media-response'
import { ChannelPostVideoInputs } from '../../src/main/platform/channel-post-video-inputs'

// #545 S2: one pick for a channel post's photos and videos (iOS's one picker, `.any(of: [.images, .videos])`, ten in
// all, in the order picked). A photo comes back as its bytes, as before; a video stays where it is on disk — it may be
// far larger than what is sent — and the write line plays it through the app's own address, read from the file a
// range at a time, to make the 720p minute that goes up (S3). A picked video is this account's for half an hour.
const folder = mkdtempSync(join(tmpdir(), 'b545b-'))
after(() => rmSync(folder, { recursive: true, force: true }))
const file = join(folder, 'clip.mp4'), content = Buffer.from(Array.from({ length: 5000 }, (_, index) => index % 251))
writeFileSync(file, content)
const body = async (response: Response) => Buffer.from(await response.arrayBuffer())

test('#545 a file is served a range at a time, never read whole', async () => {
  const whole = await rangedFileResponse(file, 'video/mp4', new Request('morse://app/x'), () => {})
  assert.equal(whole.status, 200); assert.equal(whole.headers.get('Content-Length'), '5000'); assert.deepEqual(await body(whole), content)
  const part = await rangedFileResponse(file, 'video/mp4', new Request('morse://app/x', { headers: { Range: 'bytes=100-199' } }), () => {})
  assert.equal(part.status, 206); assert.equal(part.headers.get('Content-Range'), 'bytes 100-199/5000'); assert.deepEqual(await body(part), content.subarray(100, 200))
  const tail = await rangedFileResponse(file, 'video/mp4', new Request('morse://app/x', { headers: { Range: 'bytes=-10' } }), () => {})
  assert.deepEqual(await body(tail), content.subarray(4990))
  assert.equal((await rangedFileResponse(file, 'video/mp4', new Request('morse://app/x', { headers: { Range: 'bytes=6000-' } }), () => {})).status, 416)
  assert.equal((await rangedFileResponse(file, 'video/mp4', new Request('morse://app/x', { method: 'POST' }), () => {})).status, 405)
})

test('#545 a picked video is this account\'s: played by a token of its own, for half an hour, until let go', async () => {
  const inputs = new ChannelPostVideoInputs()
  const owner = { key: 'account-a', validate: () => {} }, other = { key: 'account-b', validate: () => {} }
  const picked = await inputs.add(owner, file)
  assert.equal(picked.size, 5000); assert.equal(picked.name, 'clip.mp4'); assert.ok(picked.expiresAt > Date.now() + 29 * 60 * 1000)
  const url = inputs.preview(owner, picked.id)
  assert.match(url, /^morse:\/\/app\/__channel-post-video\/[0-9a-f-]{36}$/)
  const token = url.slice('morse://app/__channel-post-video/'.length)
  const served = await inputs.response(token, new Request(url, { headers: { Range: 'bytes=0-9' } }))
  assert.equal(served.status, 206); assert.deepEqual(await body(served), content.subarray(0, 10))
  assert.throws(() => inputs.preview(other, picked.id), 'another account never plays it')
  assert.equal((await inputs.response('not-a-token', new Request(url))).status, 404)
  inputs.release(owner, picked.id)
  assert.equal((await inputs.response(token, new Request(url))).status, 404, 'let go: gone')
})

test('#545 the pick: photos and videos in one dialog, ten in all; a video\'s address under the app', () => {
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /handle\('pick-channel-post-media', async \(uid, remaining\) => \{/)
  assert.match(index, /filters: \[\{ name: tr\('사진·영상'\), extensions: \['jpg', 'jpeg', 'png', 'mp4', 'mov', 'm4v'\] \}\]/)
  assert.match(index, /url\.pathname\.startsWith\('\/__channel-post-video\/'\)/)
  assert.match(index, /handle\('release-channel-post-video', \(uid, id\) =>/)
  const model = readFileSync('src/shared/model.ts', 'utf8')
  assert.match(model, /pickChannelPostMedia\(accountUid: string, remaining: number\): Promise<import\('\.\/channel-post-photo'\)\.PickedPostMedia\[\]>/)
})
