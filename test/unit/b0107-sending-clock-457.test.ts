import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SendingClock } from '../../src/renderer/src/ui/sending-clock'

// #457 ① (user 12-21 00:0x, 0.241.59): over a poor connection the clock of a message on its way stood still, as if the app had stopped. Its hands turn, as on the phones
// (MorseOutgoingSendingClockView.swift: the frame with the long hand once in 6 s, the other hand once a second).
const css = readFileSync('src/renderer/src/styles/ui.css', 'utf8')

// Eight small moves a second: twenty clocks turning smoothly cost the app 2.4 % of a core, the limit set is 1 %, and so moved they cost 0.8 % (12-21, the built app).
test('the hands turn by transform alone, at the phones\' two speeds, eight moves a second, and rest for a person who asked for less motion', () => {
  assert.match(css, /\.sending-clock::before \{[^}]*animation: sending-clock 6s steps\(48\) infinite/); assert.match(css, /\.sending-clock::after \{[^}]*animation: sending-clock 1s steps\(8\) infinite/)
  assert.match(css, /@keyframes sending-clock \{ to \{ transform: rotate\(360deg\) \} \}/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.sending-clock::before, \.sending-clock::after \{ animation: none !important \} \}/)
})

test('one drawn anew goes on from where the others stand', () => {
  const at = (now: number): string => { const real = performance.now; performance.now = () => now; try { return renderToStaticMarkup(createElement(SendingClock, { size: 13, label: '보내는 중' })) } finally { performance.now = real } }
  assert.match(at(7250), /--clock-at:-1250ms/); assert.match(at(6000), /--clock-at:0ms/)
  assert.match(at(0), /role="img" aria-label="보내는 중"/)
})

test('it is the clock of a message, of a chat\'s row and of an inquiry\'s row', () => {
  for (const path of ['history/message.tsx', 'dialogs/dialogs-widget.tsx', 'channels/channel-inquiry-panel.tsx']) {
    const source = readFileSync(`src/renderer/src/${path}`, 'utf8'); assert.match(source, /<SendingClock /, path); assert.doesNotMatch(source, /<Clock3 /, path)
  }
})
