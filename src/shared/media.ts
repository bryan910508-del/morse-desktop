import { identifier, object } from './validation'
import { tr } from './i18n'

export type AttachmentKind = 'image' | 'video' | 'voice' | 'file' | 'sticker'
export interface AttachmentSummary {
  index: number
  kind: AttachmentKind
  name: string
  available: boolean
  blind: boolean
  // A file's own size as its sender recorded it (fileSize), drawn under its name (tdesktop Document's status line).
  size?: number
}
// A file bubble (tdesktop HistoryView::Document): not here and pressed to fetch it, coming, or here and pressed to open it.
export type FileState = { state: 'remote'; error?: string } | { state: 'loading'; loaded: number; total: number | null } | { state: 'ready' }
export interface MediaRequest {
  requestId: string
  messageId: string
  version: string
  index: number
  // B364: the cell's long side in device pixels (photo-sizes.ts coverEdge) and whether it is a grid cell — a preview
  // takes the smallest server copy that covers it. Absent: the original.
  fit?: number
  grid?: boolean
}
// The version of a message this device drew before the server took it.
export const localMediaVersion = '0:0'
// #613: the first frame kept of a video, drawn in its bubble (video-frames.ts): its long side in pixels, as a photo's own copy for a
// bubble has (photo-sizes.ts), and how large its JPEG may be.
export const videoFrameEdge = 800
export const maxVideoFrameBytes = 256 * 1024
export interface MediaReady {
  requestId: string
  url: string | null
  presentation: 'image' | 'video' | 'audio' | 'file'
  name: string
  size: number
}
export function mediaRequest(value: unknown): MediaRequest {
  const input = object(value)
  if (typeof input.version !== 'string' || !/^\d{1,12}:\d{1,9}$/.test(input.version) ||
      typeof input.index !== 'number' || !Number.isSafeInteger(input.index) || input.index < 0 || input.index >= 1000) throw new Error(tr('첨부 선택을 확인해 주세요.'))
  const fit = typeof input.fit === 'number' && Number.isFinite(input.fit) && input.fit > 0 ? Math.min(16384, Math.ceil(input.fit)) : undefined
  return { requestId: identifier(input.requestId), messageId: identifier(input.messageId), version: input.version, index: input.index,
    ...(fit ? { fit } : {}), ...(input.grid === true ? { grid: true } : {}) }
}
// #515: what photoPreview answers when the line dropped — neither a picture nor a refusal; the tile asks again.
export const previewInterrupted = 'interrupted'
