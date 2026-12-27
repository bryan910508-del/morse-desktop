// P2 gaps-18 ★10: tdesktop shows the photo area only when every dragged file is media (storage_media_prepare.cpp:317-330
// ComputeMimeDataState; the Files state hides it, history_drag_area.cpp:210-218). The kinds main sends as a photo or a video
// (main/media/media-type.ts); any other file, or one whose type the drag does not say, goes only as a file.
const mediaTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime'])
export function dropsOnlyFiles(items: ArrayLike<{ kind: string; type: string }>): boolean {
  const files = Array.from(items).filter(item => item.kind === 'file')
  return files.length > 0 && files.some(item => !mediaTypes.has(item.type.toLowerCase()))
}
