// Review 11-22 09:5x (reports/desktop/2026-11-22-sticker-playback-check.md): an MP4 sticker plays only while it can be
// seen. tdesktop's sticker panel keeps the lottie of rows out of view paused (StickersListWidget::checkVisibleLottie →
// pauseInvisibleLottieIn, chat_helpers/stickers_list_widget.cpp:1988-2040 @42f8a36d4); here one observer watches every
// sticker the app draws — a bubble, the panel, a pack's strip and its sheet — and the page being hidden pauses them all.
// still: held on its first frame (review 12-02 19:0x — power saving «대화 스티커 멈추기», tdesktop kStickersChat).
export function stickerShouldPlay(state: { moves: boolean; onScreen: boolean; hidden: boolean; still?: boolean }): boolean {
  return state.moves && state.onScreen && !state.hidden && !state.still
}

interface Watched { video: HTMLVideoElement; moves: boolean; onScreen: boolean; still: boolean }
const watched = new Map<Element, Watched>()
let observer: IntersectionObserver | null = null
let listening = false

function pageHidden(): boolean { return typeof document !== 'undefined' && document.hidden }
// The sticker panel stays in the page once opened, hidden while closed (gaps-47 E2): where it lies still counts as seen, so its stickers are told apart.
const inClosedPanel = (video: HTMLVideoElement): boolean => typeof video.closest === 'function' && video.closest('.entity-panel.closed') !== null
function apply(entry: Watched): void {
  if (stickerShouldPlay({ moves: entry.moves, onScreen: entry.onScreen, hidden: pageHidden() || inClosedPanel(entry.video), still: entry.still })) void entry.video.play().catch(() => {})
  else entry.video.pause()
}
function shared(): IntersectionObserver | null {
  if (typeof IntersectionObserver === 'undefined') return null
  // The implicit root is the window's viewport, clipped by every scrolling box around the sticker (the panel, the history).
  observer ??= new IntersectionObserver(entries => {
    for (const change of entries) {
      const entry = watched.get(change.target)
      if (entry) { entry.onScreen = change.isIntersecting; apply(entry) }
    }
  })
  if (!listening && typeof document !== 'undefined') {
    listening = true
    document.addEventListener('visibilitychange', () => { for (const entry of watched.values()) apply(entry) })
  }
  return observer
}

// The panel opened or closed.
export function stickerPanelTurned(): void { for (const entry of watched.values()) apply(entry) }

export interface StickerWatch { setMoves(moves: boolean): void; setStill(still: boolean): void; stop(): void }
export function watchSticker(video: HTMLVideoElement): StickerWatch {
  const seer = shared()
  // Without an observer (nothing to tell what is seen) a sticker counts as on screen, as before.
  const entry: Watched = { video, moves: false, onScreen: seer === null, still: false }
  watched.set(video, entry)
  seer?.observe(video)
  return {
    setMoves: moves => { entry.moves = moves; apply(entry) },
    // Held: paused on its first frame, as tdesktop draws a chat's sticker while «Stickers in chats» is saved on.
    setStill: still => { if (entry.still === still) return; entry.still = still; if (still) { video.pause(); video.currentTime = 0 } apply(entry) },
    stop: () => { seer?.unobserve(video); watched.delete(video); video.pause() }
  }
}
