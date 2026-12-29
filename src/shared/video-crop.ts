// #1040 (contracts/1040-video-crop.md): the part of a video's picture that is sent, in fractions of it as it is seen (upright), from its top left.
export interface VideoCrop { x: number; y: number; width: number; height: number }
export function videoCrop(value: unknown): VideoCrop | null {
  if (!value || typeof value !== 'object') return null
  const { x, y, width, height } = value as Record<string, unknown>
  if (![x, y, width, height].every(part => typeof part === 'number' && Number.isFinite(part) && part >= 0 && part <= 1)) return null
  const crop = { x, y, width, height } as VideoCrop
  return crop.width > 0 && crop.height > 0 && crop.x + crop.width <= 1.0001 && crop.y + crop.height <= 1.0001 ? crop : null
}
