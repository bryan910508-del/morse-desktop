import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as press from '../../src/renderer/src/stories/story-press'

// backlog #191 (review 12-06 10:0x ③) @42f8a36d4 · TI f1dd7a2d: a story stops while the pointer is held on it and goes on when let go
// (tdesktop OverlayWidget::handleMousePress → Stories::Controller::contentPressed(true) → togglePaused, media_view_overlay_widget.cpp:8013-8015,
// media_stories_controller.cpp:1478-1486; the release → contentPressed(false), :8524-8525). TI pauses at the touch
// (StoryContainerScreen.swift:478-497 isHoldingTouch); a short touch still steps by its side, a long press (UILongPressGestureRecognizer's
// 0.5 s) does not. Morse's zones (35 % back · 65 % on) only stepped.
test('SH-1 a press stops the story; a short release steps, a held one only goes on', () => {
  const Press = (press as unknown as Record<string, unknown>).StoryPress as (new (onHeld: (held: boolean) => void) => {
    press(button: number, now: number): void; release(now: number): boolean; cancel(): void }) | undefined
  assert.equal(typeof Press, 'function', 'story-press.ts StoryPress')
  assert.equal((press as unknown as Record<string, unknown>).storyHoldMs, 500, 'UILongPressGestureRecognizer\'s minimumPressDuration')
  const held: boolean[] = [], p = new Press!(value => held.push(value))
  p.press(0, 1000); assert.deepEqual(held, [true], 'stopped at the press')
  assert.equal(p.release(1200), true, 'a short press steps'); assert.deepEqual(held, [true, false])
  p.press(0, 2000); assert.equal(p.release(2500), false, 'held for the time: no step'); assert.deepEqual(held, [true, false, true, false])
  assert.equal(p.release(3000), false, 'a release with no press does nothing'); assert.equal(held.length, 4)
  p.press(2, 4000); assert.equal(held.length, 4, 'the right button does not stop it')
  p.press(0, 5000); p.cancel(); assert.deepEqual(held.slice(4), [true, false], 'a lost pointer goes on'); assert.equal(p.release(5100), false)
})

test('SH-2 the three story viewers hold with the same zones, and a hold stops their progress and media', () => {
  const peer = readFileSync('src/renderer/src/stories/story-viewer.tsx', 'utf8')
  const own = readFileSync('src/renderer/src/stories/own-story-viewer.tsx', 'utf8')
  const channel = readFileSync('src/renderer/src/channels/channel-stories.tsx', 'utf8')
  for (const [name, file] of [['peer', peer], ['own', own], ['channel', channel]] as const) {
    // Only a person's story is written to: its zones know the field.
    assert.match(file, /<StoryTaps previous=\{previous\} next=\{next\} onHeld=\{setHeld\}(?: field=\{replyField\})? \/>/, `${name}: the shared zones`)
    assert.doesNotMatch(file, /className="story-tap /, `${name}: no zones of its own`)
  }
  assert.match(peer, /const stopped = paused \|\| held \|\| hidden/)
  assert.match(own, /const stopped = paused \|\| held \|\| hidden/)
  assert.match(channel, /const stopped = paused \|\| held \|\| hidden \|\| busy\n/)
  assert.match(channel, /useStoryProgress\(story \? `\$\{story\.id\}:\$\{replay\}` : null, duration, stopped, !video, next\)/)
  assert.match(channel, /paused=\{stopped\}/)
})
