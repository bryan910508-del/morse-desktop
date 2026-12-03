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
export interface PhotoLoad {
  // The person pressed the download arrow and that load has not answered yet.
  asked: boolean
  // A load answered with nothing: the automatic one (the room's limit, a refusal) or a pressed one that failed.
  held: boolean
  // The person cancelled a load; the photo waits for the download arrow.
  stopped: boolean
  // Main refused it while the screen was protected; it is asked again, automatically, when the protection lifts.
  refused: boolean
}
export const photoLoadStart: PhotoLoad = { asked: false, held: false, stopped: false, refused: false }
export type PhotoLoadEvent = 'answered-none' | 'refused' | 'available' | 'pressed-download' | 'pressed-cancel'

export function nextPhotoLoad(state: PhotoLoad, event: PhotoLoadEvent): PhotoLoad {
  switch (event) {
    // finish() + Flag::Failed: whatever load was in flight is gone.
    case 'answered-none': return { asked: false, held: true, stopped: state.stopped, refused: false }
    // Not asked yet: no ring, and nothing held — the unlock asks again as the automatic load did.
    case 'refused': return { asked: false, held: false, stopped: state.stopped, refused: true }
    // The same state when nothing was refused, so a tile that was not waiting does not draw again.
    case 'available': return state.refused ? { ...state, refused: false } : state
    // clearFailed + load.
    case 'pressed-download': return { asked: true, held: state.held, stopped: false, refused: false }
    // B558: the cancel stops the load; the photo waits for the arrow.
    case 'pressed-cancel': return { asked: false, held: state.held, stopped: true, refused: false }
  }
}

// Whether a load should be asked of main now. The automatic one is asked once; after it answered nothing, only a
// press asks again (tdesktop loads a Failed file only from the save link). A refused one waits for the unlock.
export function photoLoadAsks(state: PhotoLoad): boolean {
  return !state.stopped && !state.refused && (state.asked || !state.held)
}

export interface PhotoLoadView {
  // A load is in flight (the automatic one, or one pressed for).
  loading: boolean
  // The bubble draws the ring and a press cancels; the shared-media grid draws nothing over a loading picture.
  cancels: boolean
  // The bubble draws the download arrow and a press loads.
  fetches: boolean
}
export function photoLoadView(state: PhotoLoad, showable: boolean, previewed: boolean, grid: boolean): PhotoLoadView {
  const waiting = showable && !previewed
  const loading = waiting && photoLoadAsks(state)
  return { loading, cancels: loading && !grid, fetches: waiting && (state.held || state.stopped || state.refused) && !state.asked }
}
