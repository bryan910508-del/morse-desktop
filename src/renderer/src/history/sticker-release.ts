// Review 11-22 14:2x: a sticker video leaving the page lets its player go at once. tdesktop drops every player of its
// panel when the panel has hidden (processPanelHideFinished → clearHeavyData → clearHeavyIn: sticker.webm = nullptr,
// chat_helpers/stickers_list_widget.cpp:2010-2022, :3144-3152 @42f8a36d4); a <video> taken off the page is only paused
// and keeps its source and decoder until it is collected. An empty load() lets them go, as the voice and story players do.
export function releaseStickerVideo(video: HTMLVideoElement): void {
  video.pause()
  video.removeAttribute('src')
  video.load()
}
