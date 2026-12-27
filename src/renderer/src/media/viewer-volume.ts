// P2 gaps-6 #9 (review 12-05 10:05): one video volume, kept across videos and runs, as tdesktop's settings().videoVolume
// (media_view_overlay_widget.cpp:705-706 · :5660-5686 @42f8a36d4). Kept in this device's browser storage — a viewer's
// convenience, not the account's: nothing saved, broken or storage refused is full volume, not muted.
export interface VideoVolume { volume: number; muted: boolean }
export const defaultVideoVolume: VideoVolume = { volume: 1, muted: false }
const storageKey = 'morse.viewerVideoVolume'
const store = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }

export function readVideoVolume(storage: Pick<Storage, 'getItem'> | null): VideoVolume {
  try {
    const value = JSON.parse(storage?.getItem(storageKey) ?? 'null') as Partial<VideoVolume> | null
    if (!value || typeof value.volume !== 'number' || !Number.isFinite(value.volume) || value.volume < 0 || value.volume > 1 || typeof value.muted !== 'boolean') return defaultVideoVolume
    return { volume: value.volume, muted: value.muted }
  } catch { return defaultVideoVolume }
}
export function saveVideoVolume(storage: Pick<Storage, 'setItem'> | null, value: VideoVolume): void {
  try { storage?.setItem(storageKey, JSON.stringify({ volume: value.volume, muted: value.muted })) } catch { /* not kept */ }
}
// A video of either viewer starts at the kept volume, and what its controls change is kept.
export function applyStoredVolume(element: HTMLMediaElement): void {
  const value = readVideoVolume(store())
  element.volume = value.volume; element.muted = value.muted
}
export function keepVideoVolume(element: HTMLMediaElement): void { saveVideoVolume(store(), { volume: element.volume, muted: element.muted }) }
// A channel's video (#454, the user 12-20): how loud is kept as any video's; its sound off is not (channel-video-steps.ts channelSound).
export function applyStoredLevel(element: HTMLMediaElement): void { element.volume = readVideoVolume(store()).volume }
export function keepVideoLevel(element: HTMLMediaElement): void { saveVideoVolume(store(), { volume: element.volume, muted: readVideoVolume(store()).muted }) }
// P2 gaps-9 #6 (Media::Stories::Controller, media_stories_controller.cpp:1139-1149 — settings().videoVolume): a story's sound off
// is the same kept value; keepMuted returns what it kept, for a state setter.
export function storedMuted(): boolean { return readVideoVolume(store()).muted }
// The sound off is kept, from a chat's video too: a story whose sound it silences has the button that turns it on. A video has its own sound, music added or not.
export function soundButtonShown(story: { mediaType: string; audio: string } | null | undefined): boolean { return Boolean(story) && (story!.mediaType === 'video' || story!.audio === 'attached') }
export function keepMuted(muted: boolean): boolean { saveVideoVolume(store(), { volume: readVideoVolume(store()).volume, muted }); return muted }
