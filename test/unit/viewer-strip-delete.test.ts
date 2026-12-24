import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as strip from '../../src/shared/media-strip'
import type { StripEntry, StripSlot } from '../../src/shared/media-strip'
import type { ChatMessage } from '../../src/shared/model'

// backlog #59 (review 11-30 07:1x 3, Android's rule, the review's call): the message on screen deleted — Telegram Android's
// PhotoViewer messagesDeleted (PhotoViewer.java:4541-4593 @f2908b14) takes it out of the list and shows what is now at its
// place, the next one, or the last when it was at the end, and closes when the list is empty. Here the viewer kept showing
// it (media-strip.ts stripSlots keeps a message that left the list). The window holds an unbroken span of the history (or of
// the shared media panel's list), so a message gone from inside that span is deleted; one outside it is only out of the
// window, which moved — it stays on screen, as before.
const image = (id: string, seconds: number, parts = 1): ChatMessage => ({
  id, chatId: 'c', senderId: 'u', kind: 'image', text: '', position: { seconds, nanoseconds: 0, id }, serverConfirmed: true, encrypted: false,
  readEligible: true, state: 'sent', edited: false, version: `v-${id}`, system: false, reactions: [],
  attachments: Array.from({ length: parts }, (_, index) => ({ index, kind: 'image', name: `${id}-${index}`, available: true, blind: false }))
}) as unknown as ChatMessage
const text = (id: string, seconds: number): ChatMessage => ({ ...image(id, seconds), kind: 'text', attachments: [] }) as unknown as ChatMessage
const entry = (message: ChatMessage): StripEntry => ({ message, sender: 'Morse(Test)' })
type After = { kind: 'keep' } | { kind: 'show'; slot: StripSlot } | { kind: 'close' }
const after = (strip as unknown as { stripAfterDelete?(entries: readonly StripEntry[], shown: StripEntry): After }).stripAfterDelete
const shown = (value: After): string => value.kind === 'show' ? `${value.slot.entry.message.id}:${value.slot.index}` : value.kind

test('the shown photo deleted: the next one shows, the last when it was the last, and the viewer closes when none is left', () => {
  assert.equal(typeof after, 'function', 'stripAfterDelete')
  const a = image('a', 10), b = image('b', 20), album = image('c', 30, 3), d = image('d', 40), start = text('t0', 5), end = text('t9', 50)
  assert.equal(shown(after!([a, b, album, d, start, end].map(entry), entry(b))), 'keep', 'still in the list')
  assert.equal(shown(after!([a, album, d, start, end].map(entry), entry(b))), 'c:0', 'the next: an album from its first picture')
  assert.equal(shown(after!([a, b, start, end].map(entry), entry(album))), 'b:0', 'the album was the last: the last that is left')
  assert.equal(shown(after!([a, b, album, start, end].map(entry), entry(d))), 'c:2', 'the last picture of the last album')
  assert.equal(shown(after!([start, end].map(entry), entry(b))), 'close', 'no photo or video left')
})

test('out of the window, not deleted: a message outside the span the window holds stays on screen', () => {
  const a = image('a', 10), b = image('b', 20), c = image('c', 30), late = text('t9', 50)
  assert.equal(shown(after!([b, c, late].map(entry), entry(a))), 'keep', 'older than the window')
  assert.equal(shown(after!([a, b].map(entry), entry(c))), 'keep', 'newer than the window')
  assert.equal(shown(after!([], entry(a))), 'keep', 'nothing held: nothing to tell')
})

test('the viewer follows it: a deleted message moves it on or closes it', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /const next = stripAfterDelete\(entries, shown\)/)
  assert.match(viewer, /if \(next\.kind === 'close'\) close\(\)/)
  assert.match(viewer, /else if \(next\.kind === 'show'\) \{ setPlace\(\{ entry: next\.slot\.entry, index: next\.slot\.index \}\); setRequestId\(crypto\.randomUUID\(\)\) \}/)
})
