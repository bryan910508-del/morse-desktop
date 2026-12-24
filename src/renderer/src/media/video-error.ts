// #619 S10: a player stopped because its reading failed (MEDIA_ERR_NETWORK), or while the account's line is down, was stopped by the line, not
// by the file (tdesktop tells NotStreamable and OpenFailed from a loader that waits, media_view_overlay_widget.cpp:5312-5333).
export const videoLineLost = (code: number | undefined, lineReady: boolean): boolean => code === 2 || !lineReady
