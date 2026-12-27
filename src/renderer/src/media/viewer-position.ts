// P2 gaps-6 #10 (review 12-05 13:28 ①): a video a minute or longer opens where it was left, as tdesktop's does
// (@42f8a36d4 SaveLastPlaybackPosition, media/player/media_player_instance.cpp:56 · :127-143 — whole seconds, nothing kept
// for a shorter video or one watched to its end; Storage::Account::setMediaLastPlaybackPosition, storage_account.cpp:54 ·
// :3155-3178 — 256 kept, the one kept last newest; read when the video opens, window_session_controller.cpp:3478-3486).
// Kept per account in this device's browser storage, and it goes when the account leaves this Desktop for good
// (account-window-values.ts), as tdesktop's goes with the account's local storage.
export const videoPositionMinimumSeconds = 60
export const videoPositionsKept = 256
export interface PlaybackState { currentTime: number; duration: number; ended: boolean }
type Positions = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const storageKey = (accountUid: string): string => `morse.videoPositions.${accountUid}`
const store = (): Positions | null => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }

// A chat's video is its message's, at that version, and its place in the album; a channel post's the same.
export const chatVideoPlace = (chatId: string, messageId: string, version: string, index: number): string => `m/${chatId}/${messageId}/${version}/${index}`
export const channelVideoPlace = (channelId: string, postId: string, revision: string, index: number): string => `c/${channelId}/${postId}/${revision}/${index}`

function readAll(storage: Positions | null, accountUid: string): Array<[string, number]> {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(storageKey(accountUid)) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw.filter((entry): entry is [string, number] => Array.isArray(entry) && typeof entry[0] === 'string'
      && typeof entry[1] === 'number' && Number.isInteger(entry[1]) && entry[1] > 0).slice(-videoPositionsKept)
  } catch { return [] }
}
export function readVideoPosition(storage: Positions | null, accountUid: string, place: string): number {
  return readAll(storage, accountUid).find(([at]) => at === place)?.[1] ?? 0
}
// What the video was at, in whole seconds — none when it is under a minute, of no known length, ended, or not begun.
export function writeVideoPosition(storage: Positions | null, accountUid: string, place: string, state: PlaybackState): void {
  const kept = Number.isFinite(state.duration) && state.duration >= videoPositionMinimumSeconds && !state.ended
    && Number.isFinite(state.currentTime) ? Math.floor(state.currentTime) : 0
  const all = readAll(storage, accountUid).filter(([at]) => at !== place)
  if (kept > 0) all.push([place, kept])
  try {
    if (all.length) storage?.setItem(storageKey(accountUid), JSON.stringify(all.slice(-videoPositionsKept)))
    else storage?.removeItem(storageKey(accountUid))
  } catch { /* not kept: it opens from the start */ }
}
export function forgetVideoPositions(accountUid: string, storage: Positions | null = store()): void {
  try { storage?.removeItem(storageKey(accountUid)) } catch { /* storage unavailable: nothing kept to forget */ }
}
// The viewer's video: on its length known it goes to where it was left (inside the video), and on leaving it is kept.
export function restoreVideoPosition(element: HTMLMediaElement, accountUid: string, place: string): void {
  const at = readVideoPosition(store(), accountUid, place)
  if (at > 0 && Number.isFinite(element.duration) && at < element.duration) element.currentTime = at
}
export function saveVideoPosition(element: HTMLMediaElement | null, accountUid: string, place: string): void {
  if (!element) return
  writeVideoPosition(store(), accountUid, place, { currentTime: element.currentTime, duration: element.duration, ended: element.ended })
}
