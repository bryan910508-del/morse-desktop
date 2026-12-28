import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { VoiceCaptures } from '../../src/main/platform/voice-captures'
import { recording } from './aac-recording'

// #320: what is recorded in a channel's inquiry has no kept voice to go to, as a chat's has, and it was thrown away ten minutes after it was finished,
// listened to or not. tdesktop's stays in its bar for as long as the chat is open (history_view_voice_record_bar.cpp: no timer ends a listen state).
const sound = recording(141), inquiryId = 'ch1_sub1', target = { id: '0bf88632-7166-4c75-9c45-da9fb406aefa', chatId: inquiryId }
function room() {
  const state = { ended: 0 }, auth = { signal: new AbortController().signal } as never
  const inside = (): { thread: unknown; locked: boolean; closed: boolean } => inquiries as never
  const inquiries: ChannelInquiries = new ChannelInquiries('me', auth, () => { if (inside().closed || inside().locked) throw new Error('away') }, () => ({ authorName: '나', authorPhotoURL: null }), () => true, () => {}, async () => {}, async () => {})
  const open = (id = inquiryId, status = 'ready'): void => { inside().thread = { request: { requestId: 'r1', inquiryId: id }, inquiry: {}, value: { status } } }
  open()
  const captures = new VoiceCaptures(() => { state.ended++ }), owner = { validate: () => { inquiries.requireOpenRoom(inquiryId) }, same() {}, stays: true }
  const record = (): void => { captures.reserve(owner, target, captures.generationToken()); captures.permissionReady(target); captures.activate(target) }
  return { state, inquiries, inside: inside(), open, captures, record }
}

test('#320 another room, the lock, a room gone and an account closed end it as before', () => {
  for (const leave of [(one: ReturnType<typeof room>) => { one.open('ch2_sub2') }, one => { one.inside.thread = null }, one => { one.inside.locked = true }, one => { one.open(inquiryId, 'error') }, one => { one.inside.closed = true }] as ((one: ReturnType<typeof room>) => void)[]) {
    const one = room(); one.record(); one.captures.finish(target, sound); leave(one); one.captures.prune(); assert.equal(one.state.ended, 1, String(leave))
  }
})

test('#320 finished, it waits as long as its room is open; one whose room did not come back after a lock ends in ten minutes', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  try {
    const one = room(); one.record(); const heard = one.captures.finish(target, sound); mock.timers.tick(3 * 3_600_000); one.captures.prune(); assert.equal(one.state.ended, 0); assert.ok(one.captures.forSend(target, heard.sha256))
    one.open('ch2_sub2'); mock.timers.tick(600_000); assert.equal(one.state.ended, 1)
    const away = room(); away.record(); away.captures.finish(target, sound); away.inside.thread = null; away.inside.locked = true; away.captures.lock(); mock.timers.tick(3_600_000); assert.equal(away.state.ended, 0)
    away.inside.locked = false; away.captures.unlock(); mock.timers.tick(599_000); assert.equal(away.state.ended, 0); mock.timers.tick(2_000); assert.equal(away.state.ended, 1, 'or no other could be recorded')
    const again = room(); again.record(); again.captures.finish(target, sound); again.inside.locked = true; again.captures.lock(); again.inside.locked = false; again.captures.unlock(); mock.timers.tick(3_600_000); assert.equal(again.state.ended, 0)
    // Nothing was said by a window for two minutes: a recording not begun ends, as before.
    const early = room(); early.captures.reserve({ validate() {}, stays: true }, target, early.captures.generationToken()); mock.timers.tick(121_000); assert.equal(early.state.ended, 1)
    // A chat's own ends then still: it has gone to its kept voice.
    const chat = new VoiceCaptures(() => { ended++ }); let ended = 0; chat.reserve({ validate() {}, same() {}, drafts: true }, target, chat.generationToken()); chat.permissionReady(target); chat.activate(target); chat.finish(target, sound); mock.timers.tick(600_001); assert.equal(ended, 1)
  } finally { mock.timers.reset() }
})
