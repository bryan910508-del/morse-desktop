import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { nextPhotoLoad, photoLoadAsks, photoLoadStart, photoLoadView, type PhotoLoad, type PhotoLoadEvent } from '../../src/renderer/src/history/photo-load'

// B573: a bubble photo's load as tdesktop keeps a photo's large size — a load that ends without the picture drops its
// loader and marks the file Failed (data_cloud_file.cpp:275-298), so the bubble draws the download arrow again
// (history_view_photo.cpp:414 · :451); the arrow's press clears Failed and loads (data_file_click_handler.cpp:222-229).
const run = (...events: PhotoLoadEvent[]): PhotoLoad => events.reduce(nextPhotoLoad, photoLoadStart)
const bubble = (state: PhotoLoad) => photoLoadView(state, true, false, false)

test('the automatic load draws the ring; an answer with nothing leaves the arrow and asks no more by itself', () => {
  assert.deepEqual(bubble(photoLoadStart), { loading: true, cancels: true, fetches: false })
  assert.equal(photoLoadAsks(photoLoadStart), true)
  const held = run('answered-none')
  assert.deepEqual(bubble(held), { loading: false, cancels: false, fetches: true })
  assert.equal(photoLoadAsks(held), false, 'no second automatic ask')
})

test('a pressed load that main refuses (a locked screen) goes back to the arrow, not a ring with nothing behind it', () => {
  const pressed = run('answered-none', 'pressed-download')
  assert.deepEqual(bubble(pressed), { loading: true, cancels: true, fetches: false })
  assert.equal(photoLoadAsks(pressed), true)
  const refused = nextPhotoLoad(pressed, 'answered-none')
  assert.deepEqual(bubble(refused), { loading: false, cancels: false, fetches: true }, 'the B573 ring that turned on')
  assert.equal(photoLoadAsks(refused), false)
  // The arrow again: a second press loads again (clearFailed + load), and that one may succeed.
  const again = nextPhotoLoad(refused, 'pressed-download')
  assert.deepEqual(bubble(again), { loading: true, cancels: true, fetches: false })
  assert.equal(photoLoadAsks(again), true)
})

test('a cancel while loading leaves the arrow; its press loads again, and a refusal after it leaves the arrow', () => {
  const cancelled = run('pressed-cancel')
  assert.deepEqual(bubble(cancelled), { loading: false, cancels: false, fetches: true })
  assert.equal(photoLoadAsks(cancelled), false)
  const resumed = nextPhotoLoad(cancelled, 'pressed-download')
  assert.deepEqual(bubble(resumed), { loading: true, cancels: true, fetches: false })
  assert.deepEqual(bubble(nextPhotoLoad(resumed, 'answered-none')), { loading: false, cancels: false, fetches: true })
})

test('the shared-media grid draws nothing over a loading picture; a drawn or hidden picture is neither loading nor fetched', () => {
  assert.deepEqual(photoLoadView(photoLoadStart, true, false, true), { loading: true, cancels: false, fetches: false })
  // #619 S17: no arrow there either; a press opens the viewer.
  assert.deepEqual(photoLoadView(run('answered-none'), true, false, true), { loading: false, cancels: false, fetches: false })
  for (const state of [photoLoadStart, run('answered-none'), run('answered-none', 'pressed-download')]) {
    assert.deepEqual(photoLoadView(state, true, true, false), { loading: false, cancels: false, fetches: false })
    assert.deepEqual(photoLoadView(state, false, false, false), { loading: false, cancels: false, fetches: false })
  }
})

test('the bubble moves its load only through these steps, and asks main only when they say so', () => {
  const source = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(source, /if \(!showable \|\| preview \|\| !photoLoadAsks\(load\)\) return/)
  // A null answer is a held or failed picture; a thrown one is main's refusal (B573 덧).
  assert.match(source, /else if \(next\) \{ drawnFit\.current = fit; setPreview\(next\) \} else step\('answered-none'\) \}\)\.catch\(\(\) => \{ if \(alive\) step\('refused'\) \}\)/)
  assert.match(source, /\}, \[showable, asked, held, stopped, refused, load\.waiting, preview,/)
  assert.match(source, /useDesktopEvent\(event => \{ if \(event\.type === 'background-photo-availability' && event\.available\) step\('available'\) \}\)/)
  assert.match(source, /if \(fetches\) step\('pressed-download'\); else if \(cancels\) cancel\(\)/)
  assert.doesNotMatch(source, /setAsked|setHeld|setStopped/)
})

// B573 덧 (reports/desktop/2026-11-10-b573-lock-memo.md): a refusal while the screen is protected is «not asked yet» —
// tdesktop draws nothing under its passcode lock (mainwindow.cpp:189-191), so no load starts (history_view_photo.cpp:
// 354-355), and the unlock's drawing asks again (mainwindow.cpp:272-275).
test('a picture main refused while the screen was locked waits without a ring, and the unlock asks for it again once', () => {
  const refused = run('refused')
  assert.deepEqual(bubble(refused), { loading: false, cancels: false, fetches: true })
  assert.equal(photoLoadAsks(refused), false, 'not asked again while locked')
  const unlocked = nextPhotoLoad(refused, 'available')
  assert.deepEqual(unlocked, photoLoadStart, 'as if it had not been asked: the automatic load, with the room\'s limit')
  assert.equal(photoLoadAsks(unlocked), true)
  assert.deepEqual(bubble(unlocked), { loading: true, cancels: true, fetches: false })
  // Refused again (still locked at the next ask): back to waiting, no ring.
  assert.deepEqual(bubble(nextPhotoLoad(unlocked, 'refused')), { loading: false, cancels: false, fetches: true })
})

test('a refused press waits for the unlock too, and a press while refused asks at once', () => {
  const refusedPress = run('answered-none', 'pressed-download', 'refused')
  assert.deepEqual(bubble(refusedPress), { loading: false, cancels: false, fetches: true })
  assert.equal(photoLoadAsks(nextPhotoLoad(refusedPress, 'available')), true, 'the unlock asks again')
  const pressed = nextPhotoLoad(refusedPress, 'pressed-download')
  assert.equal(photoLoadAsks(pressed), true)
  assert.deepEqual(bubble(pressed), { loading: true, cancels: true, fetches: false })
})

test('the unlock changes nothing for a picture that was not refused: held by the limit, cancelled, loading or drawn', () => {
  for (const state of [run('answered-none'), run('pressed-cancel'), photoLoadStart, run('answered-none', 'pressed-download')])
    assert.equal(nextPhotoLoad(state, 'available'), state, 'the same state, so the tile does not draw again')
  // A cancelled picture refused later (it never is, but) stays cancelled after the unlock.
  assert.equal(photoLoadAsks(run('pressed-cancel', 'refused', 'available')), false)
})

test('main refuses by throwing while the screen is protected, and tells the renderer when the protection lifts', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('photo-preview', \(uid, chatId, request, asked\) => \{\s*if \(screenLocked\) throw new Error/)
  assert.match(main, /screenLocked = screenIsLocked \|\| systemSuspended \|\| userInactive \|\| Boolean\(appLock\?\.locked\)/)
  assert.match(main, /emit\(\{ type: 'background-photo-availability', available: !screenLocked \}\)/)
})
