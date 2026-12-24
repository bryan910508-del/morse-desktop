import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { prepareForwardCopies, writeForwardCopies, type ForwardCopyEntry, type ScheduledForwardInput } from '../../src/main/accounts/scheduled-forward'
import type { PreparedForwardItem } from '../../src/main/storage/forward-batch-protocol'
import type { PreparedForwardMedia } from '../../src/main/storage/forward-media-protocol'
import type { ChatMessage } from '../../src/shared/model'
import type { MediaResource } from '../../src/main/media/media-document'


type Run = ScheduledForwardInput & { submit(entry: ForwardCopyEntry): Promise<void> }
// Made, then written in order (review 18:0x F4): the session's two steps, with a queue that holds nothing yet.
async function schedule(run: Run): Promise<void> {
  const entries = await prepareForwardCopies(run)
  await writeForwardCopies(entries, new Map(), { retry: async () => {}, submit: entry => run.submit(entry) }, new Map())
}

// Self-review ④ of the silent chain and «다름 5» (reports/desktop/2026-11-19-scheduled-forward.md «덧»), CONFIRMED findings.
const bucket = 'talky-a38c3.firebasestorage.app', path = 'chat_media/src1/v1.m4a'
const voice = { message: { id: 'v1', kind: 'voice', text: '', version: '1:0' } as unknown as ChatMessage, resources: [{ path, summary: { available: true, name: 'v1.m4a' } } as unknown as MediaResource] }
const sharedVoice = { kind: 'voice', metadata: { voiceDuration: 72 }, caption: '', isSilent: false, blind: false, parts: [], shared: { urls: [`gs://${bucket}/${path}`], targets: ['chat1'], name: 'v1.m4a' } } as unknown as PreparedForwardMedia
function input(over: Partial<Run> = {}): Run & { submitted: Parameters<Run['submit']>[0][] } {
  const submitted: Parameters<Run['submit']>[0][] = []
  return { uid: 'me', chatId: 'chat1', sourceChatId: 'src1', draftKey: 'run1.1', kind: 'scheduled', scheduledAt: 1_900_000_000_000, recipientId: '', silent: false, drop: null, sources: [voice],
    share: async () => new Map([['chat1', new Map([['v1', [`gs://${bucket}/${path}`]]])]]),
    prepare: async () => [{ kind: 'media', media: sharedVoice }] as PreparedForwardItem[],
    still: () => true, submit: async entry => { submitted.push(entry) }, ...over, submitted }
}

// F1 (#1): a forward being queued is a forward being sent — «지금 보내기» (Enter, the bar) and a second «예약 전송» wait for it,
// and a schedule waits for a send still reading its messages; else the same forward goes now and later, or twice.
test('F1: one forward at a time — the schedule and the send see each other', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(this\.forwardPreparation \|\| this\.forwardBusy\) throw new Error\(tr\('이전 전달 준비가 끝난 뒤 다시 시도해 주세요\.'\)\)\n\s*this\.forwardBusy = true/)
  assert.match(session, /finally \{ this\.forwardBusy = false \}\n\s*return 'done'/)
  assert.match(session, /if \(this\.forwardBusy\) throw new Error\(tr\('이전 전달 준비가 끝난 뒤 다시 시도해 주세요\.'\)\)\n\s*this\.forwardBusy = true\n[\s\S]{0,600}?try \{\n\s*read = await this\.readForwardDraft\(held, signal\)[\s\S]{0,300}?\} finally \{ this\.forwardBusy = false \}/)
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /if \(forwarding && forwardSending\.current\) return/)
  assert.match(compose, /forwardSending\.current = true\n\s*try \{\n\s*const result = await trackWrite\(window\.morse\.scheduleForwardDraft\([\s\S]*?\} finally \{ forwardSending\.current = false \}/)
})

// F2 (#2): the bar closed (×) or its options changed while the copies were being prepared — nothing is queued; the copies
// take the option of the draft they were made from.
test('F2: a draft cancelled or changed meanwhile queues nothing', async () => {
  const run = input({ still: () => false })
  await assert.rejects(schedule(run), /전달할 최신 메시지를 다시 선택해 주세요/)
  assert.equal(run.submitted.length, 0)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /drop: held\.drop, sources,/)
  assert.match(session, /still: \(\) => this\.forwardDrafts\.get\(dialog\.id\)\?\.revision === held\.revision,/)
})

// F3 (#3): a copy that cannot be made (a sticker reference or a value the queue cannot hold) says what it says when a medium
// was not shared, never an internal English message.
test('F3: a copy that cannot be made refuses as «지금 보내기로만»', async () => {
  const sticker = { kind: 'sticker', metadata: {}, caption: '', isSilent: false, blind: false, parts: [], sticker: { id: 'a'.repeat(64), kind: 'png', setId: 'bad/id' } } as unknown as PreparedForwardMedia
  const run = input({ sources: [{ ...voice, message: { ...voice.message, id: 's1', kind: 'sticker' } as ChatMessage }], prepare: async () => [{ kind: 'media', media: sticker }] })
  await assert.rejects(schedule(run), /^Error: 이 전달은 지금 보내기로만 할 수 있습니다\.$/)
  assert.equal(run.submitted.length, 0)
})

// F5 (#5): a voice copy still on its way is named as the list names a voice — «음성 메시지 1:12».
test('F5: a queued voice copy shows its length before the server has it', async () => {
  const run = input()
  await schedule(run)
  assert.deepEqual(run.submitted[0]!.voice, { seconds: 72 })
  const main = readFileSync('src/main/accounts/deferred-messages.ts', 'utf8')
  assert.match(main, /\.\.\.\(entry\.voice \? \{ voice: entry\.voice \} : \{\}\)/)
})
