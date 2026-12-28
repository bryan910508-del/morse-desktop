import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #493 (review 12-22 21:1x, iOS 089daa69e): a round video sent as a reply showed its quote above the circle, in the
// bubble's own quote box on no bubble. iOS (after Telegram's ChatMessageInstantVideoItemNode, the reply `.standalone`
// beside it in the service colours) sets the reply beside the video, on the side away from the row's edge, under its
// forward header: the name and the quoted text in white on the date chip's fill, 4 pt corners, 6 pt from the video,
// as wide as they need up to the room beside it; hidden while the video plays and in selection mode; a tap goes to the
// quoted message. Desktop's round bubble also holds stickers, which Telegram draws the same way.
const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
const css = readFileSync('src/renderer/src/styles/history.css', 'utf8')
const themes = readFileSync('src/renderer/src/styles/chat-themes.css', 'utf8')

test('#493 a round bubble puts its forward header and reply in one block beside the media, left out while selecting', () => {
  assert.match(message, /\{round \? !selecting && \(forwardHeader \|\| replyQuote\) && <div className="bubble-beside">\{forwardHeader\}\{replyQuote\}<\/div> : <>\{forwardHeader\}/)
  assert.match(message, /const replyQuote = !message\.encrypted && message\.reply \? <ReplyQuote preview=\{message\.reply\} onOpen=\{local \? undefined : \(\) => props\.onJumpReply\(message\)\}\n\s*onUnasked=[^\n]* \/> : null/)
})

test('#493 beside the video: 6 px off it, away from the row\'s edge, 8 px from its top, no wider than the room beside it', () => {
  assert.match(css, /\.bubble-beside \{[^}]*position: absolute;[^}]*top: 8px;[^}]*left: calc\(100% \+ 6px\);[^}]*width: calc\(100cqw - 100% - 6px\)/)  // review 21:2x ①: the room itself, hidden under 40 (b493b)
  assert.match(css, /\.history-message\.own \.bubble-beside \{[^}]*left: auto;[^}]*right: calc\(100% \+ 6px\);[^}]*justify-items: end/)
  assert.match(css, /\.history-message:has\(\.bubble-beside\) \{[^}]*container-type: inline-size/)
})

test('#493 the reply beside is white on the date chip\'s fill with 4 px corners; it hides while the video plays', () => {
  assert.match(css, /\.bubble-beside \.bubble-quote, \.history-message\.own \.bubble-beside \.bubble-quote \{[^}]*width: auto;[^}]*margin: 0;[^}]*padding: 2px 8px 2px 7px;[^}]*border-left: 2px solid #fff;[^}]*border-radius: 4px;[^}]*background: rgb\(0 0 0 \/ \.32\);[^}]*color: #fff/)
  assert.match(css, /:root\[data-theme=light\] \.bubble-beside \.bubble-quote \{ background: rgb\(20 21 23 \/ \.6\) \}/)
  assert.match(css, /\.bubble-beside \.bubble-quote strong, \.history-message\.own \.bubble-beside \.bubble-quote strong \{ color: #fff \}/)
  assert.match(css, /\.bubble\.round:has\(\.round-video\.playing\) \.bubble-beside \{ visibility: hidden \}/)
  assert.match(themes, /\.history-widget\[data-chat-picture\] \.bubble-beside \.bubble-quote, \.history-widget\[data-chat-picture\] \.history-message\.own \.bubble-beside \.bubble-quote \{[^}]*background: var\(--theme-chip\)/)
})

// Found with #493: in a chat with a picture, the theme's out colour (0,4,0) beat the round bubble's transparent (0,3,0),
// so one's own round videos and stickers sat in a filled box.
test('#493 one\'s own round video or sticker has no box in a chat with a picture either', () => {
  assert.match(themes, /\.history-widget\[data-chat-picture\] \.history-message\.own \.bubble\.round \{ background: transparent \}/)
})
