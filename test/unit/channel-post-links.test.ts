import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps 11-27 second round #1 (review 18:2x): a link in a channel post or a comment is pressable, as in a chat's
// bubble — tdesktop parses a channel post's and a discussion reply's text with the history options
// (ui/text/text_options.cpp:16-21 HistoryTextOptions, TextParseLinks). The bubble's LinkedText (history/linked-text.tsx,
// the B588 §1 rules: web, Morse and mail addresses; a Morse one opens in the app) draws the five places a post's or a
// comment's words are shown: the channel's post, the comments panel's post and comments, and the public preview's post
// and the comment head there.
const read = (file: string): string => readFileSync(file, 'utf8')

test('the channel\'s post and the comments panel draw their words with links', () => {
  const section = read('src/renderer/src/channels/channel-section.tsx')
  assert.match(section, /\{text && <p className="channel-post-text selectable"><LinkedText accountUid=\{accountUid\} text=\{text\} \/><\/p>\}/)
  assert.match(section, /<PostView accountUid=\{accountUid\} post=\{post\}/)
  const comments = read('src/renderer/src/channels/channel-comments-panel.tsx')
  assert.match(comments, /<p className="channel-comment-text selectable"><LinkedText accountUid=\{accountUid\} text=\{item\.text\} \/><\/p>/)
  assert.match(comments, /\{post\.text && <p className="channel-comments-post"><LinkedText accountUid=\{accountUid\} text=\{post\.text\} \/><\/p>\}/)
})

test('the public preview of a channel does the same', () => {
  const preview = read('src/renderer/src/channels/channel-discovery-box.tsx')
  assert.match(preview, /\{post\.text && <p className="channel-post-text selectable"><LinkedText accountUid=\{accountUid\} text=\{post\.text\} \/><\/p>\}/)
  assert.match(preview, /\{commentTarget\.text && <p className="channel-comments-post"><LinkedText accountUid=\{accountUid\} text=\{commentTarget\.text\} \/><\/p>\}/)
})

test('no channel surface draws a post\'s or a comment\'s words bare any more', () => {
  for (const file of ['channel-section.tsx', 'channel-comments-panel.tsx', 'channel-discovery-box.tsx']) {
    const source = read(`src/renderer/src/channels/${file}`)
    assert.doesNotMatch(source, /className="channel-(post-text selectable|comment-text selectable|comments-post)">\{/, file)
  }
})
