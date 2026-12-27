import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Since the picture and the name of a story became a button (07fc1f5f) the time stood right against the name, on one line («상대1시간 전»), and both had lost the
// thin shadow that lets them be read over a pale picture: a button does not take it from what it stands in.
test('in a story\'s head the time stands under the name, with the shadow the head gives its words', () => {
  const css = readFileSync('src/renderer/src/styles/stories.css', 'utf8')
  assert.match(css, /\.story-header > span:not\(\.avatar\), \.story-header-person > span:not\(\.avatar\) \{ flex: 1; min-width: 0; display: grid; gap: 1px \}/)
  assert.match(css, /\.story-header-person \{[^}]*text-shadow: inherit/)
  assert.match(readFileSync('src/renderer/src/stories/story-viewer.tsx', 'utf8'), /className="story-header-person"[^\n]*\n\s+<UserAvatar [^\n]*\n\s+<span><strong className="ellipsis">/)
})
