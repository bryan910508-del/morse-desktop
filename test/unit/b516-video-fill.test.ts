import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { leaveFullScreenOnEscape, setVideoFilled, toggleVideoFullScreen, videoFilled } from '../../src/renderer/src/media/viewer-keys'

// #516 (Phase1 12-22 15:56): in the viewer's own window the video's full screen never answered — on macOS that window cannot be
// full screen (platform/viewer-surface.ts, fullscreenable false), so Chromium's request waits for ever and ⌘F did nothing.
// tdesktop does not ask the system either: OverlayWidget::playbackToggleFullScreen (media_view_overlay_widget.cpp:6429-6445)
// grows the video to the viewer's whole screen inside the viewer (_fullScreenVideo, setZoomLevel(kZoomToScreenLevel)).
const none = { fullscreenElement: null, exitFullscreen: async () => { throw new Error('not asked') } }
const asked: string[] = []
const video = { requestFullscreen: async () => { asked.push('system full screen') } } as unknown as HTMLElement

test('in its own window the key fills the viewer with the video and asks the system for nothing', async () => {
  setVideoFilled(false); asked.length = 0
  toggleVideoFullScreen(video, none, { fullScreen: true, toggleFullScreen: () => asked.push('viewer full') })
  assert.equal(videoFilled(), true)
  toggleVideoFullScreen(video, none, { fullScreen: true, toggleFullScreen: () => asked.push('viewer full') })
  assert.equal(videoFilled(), false)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(asked, [])
})

test('a «smaller» viewer first fills the screen (tdesktop toggleFullScreen(true)), and stays so when the video lets go', () => {
  setVideoFilled(false); asked.length = 0
  toggleVideoFullScreen(video, none, { fullScreen: false, toggleFullScreen: () => asked.push('viewer full') })
  assert.equal(videoFilled(), true); assert.deepEqual(asked, ['viewer full'])
  toggleVideoFullScreen(video, none, { fullScreen: true, toggleFullScreen: () => asked.push('viewer full') })
  assert.equal(videoFilled(), false); assert.deepEqual(asked, ['viewer full'])
})

test('Esc lets the video go and keeps the viewer; the next Esc closes it', () => {
  setVideoFilled(true)
  assert.equal(leaveFullScreenOnEscape('Escape', none, 1e9), true)
  assert.equal(videoFilled(), false)
  assert.equal(leaveFullScreenOnEscape('Escape', none, 2e9), false)
})

test('drawn over the chat window (no window of its own) the video still uses the system full screen, as before', async () => {
  setVideoFilled(false); asked.length = 0
  toggleVideoFullScreen(video, none, { fullScreen: false, toggleFullScreen: null })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(asked, ['system full screen']); assert.equal(videoFilled(), false)
})

test('both viewers pass where they are, fill with a class, keep the controls\' own full screen out, and let go on another item', () => {
  for (const file of ['src/renderer/src/media/media-viewer.tsx', 'src/renderer/src/channels/channel-media-viewer.tsx']) {
    const s = readFileSync(file, 'utf8')
    assert.match(s, /toggleVideoFullScreen\(player\.current, undefined, viewerWindow\)/, file)
    assert.match(s, /useVideoFilled\(\)/, file)
    assert.match(s, /\$\{filled \? ' video-fill' : ''\}/, file)
    assert.match(s, /controlsList=\{viewerWindow\.toggleFullScreen \? 'nodownload noremoteplayback nofullscreen' : 'nodownload noremoteplayback'\}/, file)
    assert.match(s, /onDoubleClick=\{event => \{ event\.preventDefault\(\); toggleVideoFullScreen\(player\.current, undefined, viewerWindow\) \}\}/, file)
    assert.match(s, /useEffect\(\(\) => \(\) => setVideoFilled\(false\)/, file)
  }
  assert.match(readFileSync('src/renderer/src/styles/info.css', 'utf8'), /\.media-viewer\.video-fill \.media-viewer-stage video \{[^}]*position: fixed; inset: 0/)
})

// #516 (review 12-22 16:3x): tdesktop's control bar has its own full-screen button that does the same as ⌘F
// (media_view_playback_controls.cpp:116-121 → OverlayWidget::playbackControlsToFullScreen :5832-5835 → playbackToggleFullScreen).
// The viewer's video uses Chromium's own controls, whose buttons live in a closed shadow root the page cannot rewire, and with
// «nofullscreen» Chromium only greys the button out (Phase1 pictures 12-22 16:5x). So in the viewer's own window it is not drawn.
test('in the viewer\'s own window the controls\' greyed full-screen button is not drawn', () => {
  for (const file of ['src/renderer/src/media/media-viewer.tsx', 'src/renderer/src/channels/channel-media-viewer.tsx'])
    assert.match(readFileSync(file, 'utf8'), /data-own-window=\{viewerWindow\.toggleFullScreen \? '' : undefined\}/, file)
  assert.match(readFileSync('src/renderer/src/styles/info.css', 'utf8'), /\.media-viewer\[data-own-window\] video::-webkit-media-controls-fullscreen-button \{ display: none \}/)
})
