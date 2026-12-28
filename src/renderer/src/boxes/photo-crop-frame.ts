// The width a photo is cut in: 280 (a cover 300), and in a low window as much less as leaves the zoom under it in sight — the box's own
// title and buttons, its edges and the zoom's row take 226 of the window's height (#983).
export const cropFrameWidth = (shape: 'square' | 'cover', ratio: number, windowHeight: number): number =>
  Math.round(Math.max(160, Math.min(shape === 'cover' ? 300 : 280, (windowHeight - 226) * ratio)))
