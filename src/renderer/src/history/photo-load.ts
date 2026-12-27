import type { AutoDownloadKindSetting } from '../../../shared/auto-download-defaults'
import { photoRetryMs } from '../../../shared/photo-retry'

// B573: where a bubble photo's load stands, as tdesktop keeps it for a photo's large size (data/data_cloud_file.cpp).
// - A load in flight is a loader: the bubble draws the cancel in its turning ring (history_view_photo.cpp:445-456) and
//   a press cancels (:776-777).
// - A load that ends without the picture drops its loader and marks the file Failed (data_cloud_file.cpp: finish() takes
//   the loader :275-283, the error path then sets Flag::Failed :297-298). With no loader the photo is not loading, so
//   the bubble draws the download arrow again (history_view_photo.cpp:414 · :451) and a press is the save link (:778).
// - The save link clears Failed and loads again (data_file_click_handler.cpp:222-229).
// Before this, a press that main answered with nothing (a locked screen, B573) left `asked` set, so the ring turned on
// with no request behind it.
// B573 덧 (reports/desktop/2026-11-10-b573-lock-memo.md): main refuses a picture while the screen is protected (a locked
// Mac, sleep, the app lock) by throwing, where a held or failed picture answers null. A refusal is not a failure: the
// photo was not asked yet. tdesktop's passcode lock hides the main widget (mainwindow.cpp:189-191), so no photo is
// drawn and none starts loading — the automatic load is started from drawing (history_view_photo.cpp:354-355) — and
// the unlock shows it again (:272-275), whose drawing asks again. Here the unlock is main's
// background-photo-availability (available), as the chat background already answers it (background.tsx:23).
//
// #515 (user 12-21 «우리는 왜 눌러야 하나»): a line that drops is not a failure either. tdesktop marks a file Failed only when the
// server answered with an error; one whose line dropped keeps its loader and goes on. So such a load stays a load — the ring,
// not the arrow — and is asked again after photoRetryMs, and at once when the account's line comes back. After the last
// of them the arrow is drawn, and the line coming back still asks once more. Only a tile on screen asks: one scrolled away
// is gone with its timer.
export interface PhotoLoad {
  // The person pressed the download arrow and that load has not answered yet.
  asked: boolean
  // A load answered with nothing: the automatic one (the room's limit, a refusal) or a pressed one that failed.
  held: boolean
  // The person cancelled a load; the photo waits for the download arrow.
  stopped: boolean
  // Main refused it while the screen was protected; it is asked again, automatically, when the protection lifts.
  refused: boolean
  // The line dropped under it: waiting to be asked again.
  waiting: boolean
  // How many times in a row the line dropped.
  drops: number
}
export const photoLoadStart: PhotoLoad = { asked: false, held: false, stopped: false, refused: false, waiting: false, drops: 0 }
export type PhotoLoadEvent = 'answered-none' | 'refused' | 'available' | 'pressed-download' | 'pressed-cancel' | 'line-dropped' | 'retry' | 'line-back' | 'allowed-more' | 'message-moved'
export { photoRetryMs }
// How long until the next ask; null: only the line coming back asks.
export const photoRetryDelay = (state: PhotoLoad): number | null => state.waiting && (state.asked || !state.held) ? photoRetryMs[state.drops - 1] ?? null : null

export function nextPhotoLoad(state: PhotoLoad, event: PhotoLoadEvent): PhotoLoad {
  switch (event) {
    // finish() + Flag::Failed: whatever load was in flight is gone.
    case 'answered-none': return { asked: false, held: true, stopped: state.stopped, refused: false, waiting: false, drops: 0 }
    // Not asked yet: no ring, and nothing held — the unlock asks again as the automatic load did.
    case 'refused': return { asked: false, held: false, stopped: state.stopped, refused: true, waiting: false, drops: 0 }
    // The same state when nothing was refused, so a tile that was not waiting does not draw again.
    case 'available': return state.refused ? { ...state, refused: false } : state
    // clearFailed + load.
    case 'pressed-download': return { asked: true, held: state.held, stopped: false, refused: false, waiting: false, drops: 0 }
    // B558: the cancel stops the load; the photo waits for the arrow.
    case 'pressed-cancel': return { asked: false, held: state.held, stopped: true, refused: false, waiting: false, drops: 0 }
    case 'line-dropped': {
      if (state.stopped) return state
      const drops = state.drops + 1
      return drops <= photoRetryMs.length ? { ...state, waiting: true, drops } : { ...state, asked: false, held: true, waiting: true, drops }
    }
    // The automatic download was turned on or raised: a held picture is asked once more (auto_download_box.cpp «allowMoreTypes» →
    // photoLoadSettingsChanged); one the person stopped stays stopped.
    case 'allowed-more': return state.held && !state.asked && !state.stopped ? photoLoadStart : state
    // #619 S3: the message changed (a reaction, an edit, or the server's copy took its place): «no picture» was said of the one before.
    case 'message-moved': return state.stopped ? state : state.waiting ? { ...state, held: state.asked && state.held, waiting: false, drops: 0 }
      : state.held && !state.asked ? photoLoadStart : state
    case 'retry': return state.waiting ? { ...state, waiting: false } : state
    case 'line-back': return state.waiting ? { ...state, held: state.asked && state.held, waiting: false, drops: 0 } : state
  }
}

// The line's return gives a picture its five asks anew — but a line that keeps coming and going would be asked without end. Past
// this many drops in this long, a return asks nothing: the round under way ends in the arrow, a press asks at once, and a
// return after a while asks again by itself.
export const lineRoundDrops = 12, lineRoundsMs = 10 * 60 * 1000
export class LineRounds {
  private at: number[] = []
  dropped(now: number): void { this.at = [...this.at.filter(at => now - at < lineRoundsMs), now].slice(-lineRoundDrops) }
  mayAsk(now: number): boolean { return this.at.filter(at => now - at < lineRoundsMs).length < lineRoundDrops }
}

// Whether some kind of chat may load more than before (allowMoreTypes there).
export function limitsAllowMore(before: AutoDownloadKindSetting | undefined, now: AutoDownloadKindSetting | undefined): boolean {
  return Boolean(before && now) && (['user', 'group', 'channel'] as const).some(source => now!.on && now!.sources[source] && !(before!.on && before!.sources[source]))
}

// Whether a load should be asked of main now. The automatic one is asked once; after it answered nothing, only a
// press asks again (tdesktop loads a Failed file only from the save link). A refused one waits for the unlock.
export function photoLoadAsks(state: PhotoLoad): boolean {
  return !state.waiting && loads(state)
}

// A load is under way, or waits for the line.
const loads = (state: PhotoLoad): boolean => !state.stopped && !state.refused && (state.asked || !state.held)

export interface PhotoLoadView {
  // A load is in flight (the automatic one, or one pressed for).
  loading: boolean
  // The bubble draws the ring and a press cancels; the shared-media grid draws nothing over a loading picture.
  cancels: boolean
  // The bubble draws the download arrow and a press loads. Not a cell of the shared-media grid: there a press opens the viewer,
  // which reads the photo itself (#619 S17, tdesktop overview_layout.cpp:409-425).
  fetches: boolean
}
export function photoLoadView(state: PhotoLoad, showable: boolean, previewed: boolean, grid: boolean): PhotoLoadView {
  const waiting = showable && !previewed
  const loading = waiting && loads(state)
  return { loading, cancels: loading && !grid, fetches: waiting && (state.held || state.stopped || state.refused) && !state.asked && !grid }
}
