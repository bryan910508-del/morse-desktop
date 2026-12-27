import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountSession } from '../../src/main/accounts/session'
import { VoiceCaptures } from '../../src/main/platform/voice-captures'
import { voiceKeepRequest } from '../../src/shared/voice-capture'
import { recording } from './aac-recording'

// #854 (review 12-24 17:29): the app's or the computer's lock threw away what was being recorded, and what had been finished and only waited to be heard.
const target = { id: '0bf88632-7166-4c75-9c45-da9fb406aefa', chatId: 'c1' }
const sound = recording(141)
function rig(drafts: boolean) {
  const log: string[] = [], state = { locked: false, room: true, account: true }
  const captures = new VoiceCaptures(() => { log.push('revoked') }, () => {}, () => {}, (_id, expiresAt) => { log.push(expiresAt === null ? 'locked' : 'back') })
  const owner = { validate() { if (state.locked || !state.room || !state.account) throw new Error('no') }, same() { if (!state.account) throw new Error('other') }, drafts }
  const record = (media: 'audio' | 'video' = 'audio'): void => { captures.reserve(owner, target, captures.generationToken(), media); captures.permissionReady(target); captures.activate(target) }
  const lock = (): void => { state.locked = true; captures.lock(); captures.prune() }, unlock = (): void => { state.locked = false; captures.unlock(); captures.prune() }
  return { captures, log, state, record, lock, unlock }
}
const whole = (duration = 3) => ({ duration }), hash = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

test('a chat\'s voice is handed to its kept voice under a lock, and is neither heard nor sent there', () => {
  for (const heard of [false, true]) {
    const one = rig(true); one.record(); let token = ''
    if (heard) token = one.captures.finish(target, sound).url.split('/').pop()!
    one.lock(); one.lock(); assert.deepEqual(one.log, ['locked'], 'once')
    if (heard) { assert.notEqual(one.captures.response(token, new Request('morse://app/x')).status, 200); assert.throws(() => one.captures.forSend(target, hash(sound))) }
    const kept = one.captures.keep(target, heard ? null : sound, whole()); assert.deepEqual([kept.sha256, kept.duration], [hash(sound), 3]); one.captures.clear(target.id); assert.deepEqual(one.log, ['locked', 'revoked'])
  }
})

test('what it was cut to is what is kept', () => {
  const one = rig(true); one.record(); one.captures.finish(target, sound); one.lock(); const kept = one.captures.keep(target, null, { duration: 3, from: 0, to: 1 })
  assert.ok(kept.bytes.byteLength < sound.byteLength && kept.duration < 1.2 && kept.duration >= .9, String(kept.duration)); assert.equal(kept.sha256, hash(kept.bytes)); one.captures.clear()
  for (const raw of [{ duration: .2 }, { duration: 61 }, { duration: 3, from: 1 }, { duration: 3, from: 0, to: Number.NaN }, { duration: 3, path: 'x' }, null]) assert.throws(() => voiceKeepRequest(raw))
  assert.deepEqual(voiceKeepRequest({ duration: 3, from: 0, to: 2 }), { duration: 3, from: 0, to: 2 })
})

test('an inquiry\'s waits through a lock, the app\'s own too (#869), till its room is open again', () => {
  const one = rig(false); one.record(); one.lock(); assert.equal(one.captures.isHeld(target), true); const preview = one.captures.finish(target, sound)
  assert.throws(() => one.captures.keep(target, null, whole()), 'no kept voice of its own'); one.captures.prune()
  one.state.room = false; one.unlock(); one.captures.prune(); assert.deepEqual(one.log, ['locked', 'back'], 'its room is still coming back')
  one.state.room = true; one.captures.prune(); assert.deepEqual(one.captures.forSend(target, preview.sha256), sound)
  one.state.room = false; one.captures.prune(); assert.deepEqual(one.log, ['locked', 'back', 'revoked'], 'and from then on as before')
  // Locked once more before its room was back: it waits again, and its time starts over with the next unlock.
  const again = rig(false); again.record(); const heard = again.captures.finish(target, sound); again.state.room = false; again.lock(); again.unlock(); again.lock(); again.unlock(); again.captures.prune()
  assert.deepEqual(again.log, ['locked', 'back', 'locked', 'back']); again.state.room = true; assert.deepEqual(again.captures.forSend(target, heard.sha256), sound)
  const video = rig(false); video.record('video'); video.lock(); video.captures.complete(target); assert.equal(video.captures.completed(target), true)
  // #869: it may still be sent after another room's was recorded; what was never recorded there may not.
  const next = { id: '3c1f3f0e-8c4d-4a59-9f0d-2f7a55b1d2aa', chatId: 'c2' }; video.unlock(); video.captures.reserve({ validate() {} }, next, video.captures.generationToken(), 'video'); video.captures.permissionReady(next); video.captures.activate(next); video.captures.complete(next)
  assert.equal(video.captures.completed(target), true); assert.equal(video.captures.completed(next), true); assert.equal(video.captures.completed({ ...target, chatId: 'c2' }), false)
})

test('not begun, no longer the same account, never handed over: it ends as before', async context => {
  const early = rig(true); early.captures.reserve({ validate() {}, same() {}, drafts: true }, target, early.captures.generationToken()); early.lock(); assert.deepEqual(early.log, ['revoked'])
  const other = rig(true); other.record(); other.lock(); other.state.account = false; other.captures.prune(); assert.deepEqual(other.log, ['locked', 'revoked'])
  context.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const stuck = rig(true); stuck.record(); stuck.lock(); context.mock.timers.tick(10001); assert.deepEqual(stuck.log, ['locked', 'revoked'])
  const waits = rig(false); waits.record(); waits.captures.finish(target, sound); waits.lock(); context.mock.timers.tick(3_600_000); waits.captures.prune(); assert.deepEqual(waits.log, ['locked']); waits.unlock(); context.mock.timers.tick(600001); assert.deepEqual(waits.log, ['locked', 'back', 'revoked'])
})

test('the chat\'s kept voice takes it whatever is open, once, and never over another', async () => {
  const writes: { request: { expected: string | null; voice: { id: string; bytes: number } } }[] = []; let stored: { chatId: string; revision: string | null; voice: { id: string } | null } = { chatId: 'c1', revision: 'old', voice: null }
  const session = { closed: false, locked: true, selected: null, voiceDraftStorage: { invalidate() {} }, delivery: { keptVoiceState: async (command: { kind: string; request?: never }, validate: () => void) => {
    validate(); if (command.kind === 'voice-draft-read') return stored; writes.push(command as never); return stored = { chatId: 'c1', revision: 'new', voice: { id: target.id } } } } }
  const keep = (id = target.id) => AccountSession.prototype.keepVoice.call(session as never, 'c1', { id, bytes: sound, sha256: hash(sound), duration: 3 })
  assert.equal((await keep()).revision, 'new'); assert.deepEqual([writes[0]!.request.expected, writes[0]!.request.voice.id, writes[0]!.request.voice.bytes], ['old', target.id, sound.byteLength])
  assert.equal((await keep()).revision, 'new'); assert.equal(writes.length, 1); await assert.rejects(keep('3c1f3f0e-8c4d-4a59-9f0d-2f7a55b1d2aa')); assert.equal(writes.length, 1)
  session.closed = true; await assert.rejects(keep())
})

test('the lock that came is the one named: the app\'s own passcode, also when the computer\'s came with it', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /sayWhenShown\(appWasLocked\?tr\('앱이 잠겨 녹음을 멈췄어요\. 녹음한 음성은 이 대화에 보관했어요\.'\):tr\('컴퓨터가 잠겨 녹음을 멈췄어요\. 녹음한 음성은 이 대화에 보관했어요\.'\)\)/)
  // Kept through the whole lock, begun anew with the next one, and settled before the recording is handed over.
  assert.match(main, /if \(screenLocked\) appWasLocked = Boolean\(appLock\?\.locked\) \|\| \(wasLocked && appWasLocked\)\n  if \(screenLocked\) \{ voiceQueuePreviews\.clear\(\);voiceCaptures\.lock\(/)
})
