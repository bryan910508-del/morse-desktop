import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inquiryAttachmentRequest, inquiryPhotoRequest, inquirySendRequest, inquiryStickerRequest, inquiryVoiceRequest } from '../../src/shared/channel-inquiries'

// Review 12:3x (reports/desktop/2026-11-19-silent-media.md «덧 2»): a 1:1 inquiry room sends «무음 전송» as a chat does —
// iOS ChannelInquiryChatView.swift:1149 onSilent (SendOptionsOverlay), Android 372005e6. The server's
// sendMorseInquiryMessage takes isSilent; the receiving side already rings silently (D2 83c384a).
const id = 'A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D'
const base = { requestId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', inquiryId: 'ch1_sub1', messageId: id }

test('every inquiry send request carries silent only when it is set, and refuses anything but a boolean', () => {
  const cases: [string, (raw: unknown) => { silent?: true }, Record<string, unknown>][] = [
    ['text', inquirySendRequest, { ...base, text: '안녕' }],
    ['photo', inquiryPhotoRequest, { ...base, caption: '' }],
    ['attachment', inquiryAttachmentRequest, { ...base, draftId: 'd1', itemId: 'i1', caption: '' }],
    ['voice', inquiryVoiceRequest, { ...base, duration: 2, waveform: [0.5], captureId: '3f2b8c1e-6a4d-4e7f-9b2a-1c5d8e0f7a64', sha256: 'a'.repeat(64) }],
    ['sticker', inquiryStickerRequest, base]
  ]
  for (const [name, read, raw] of cases) {
    assert.equal(read({ ...raw, silent: true }).silent, true, name)
    assert.equal('silent' in read(raw), false, name)
    assert.equal('silent' in read({ ...raw, silent: false }), false, name)
    assert.throws(() => read({ ...raw, silent: 1 }), name)
  }
})

test('the room\'s message says isSilent for each kind, and the stickers take their own request', () => {
  const inquiries = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.equal((inquiries.match(/\.\.\.silentField\(request\)/g) ?? []).length, 6, 'photo · sticker reference · sticker bytes · attachment · voice · text')
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /sendInquirySticker\(inquiryStickerRequest\(raw\), identifier\(stickerId\)\)/)
  assert.match(index, /sendInquiryPackSticker\(inquiryStickerRequest\(raw\), identifier\(setId\), identifier\(itemId\)\)/)
})

test('the room\'s screen: the send menu, the sticker panel, the files box and the voice bar offer «무음 전송»', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /\{ label: tr\('무음 전송'\), icon: <BellOff size=\{18\} \/>, onSelect: \(\) => \{ void send\(true\) \} \},\n\s*\{ label: tr\('예약 전송'\)/)
  assert.match(panel, /onClose=\{\(\) => setEntities\(false\)\} silent \/>\}/)
  assert.match(panel, /showAttachmentBox\(picked, \{\n\s*silent: true,/)
  const voice = readFileSync('src/renderer/src/channels/inquiry-voice.tsx', 'utf8')
  assert.match(voice, /onContextMenu=\{event => \{ event\.preventDefault\(\); if \(!attempt\.current\) popupMenu\.open\(pointFor\(event, event\.currentTarget\), \[\{ label: tr\('무음 전송'\), icon: <BellOff size=\{18\} \/>, onSelect: \(\) => \{ void send\(preview\.capture, preview\.duration, true\) \} \}\]\) \}\}/)
})
