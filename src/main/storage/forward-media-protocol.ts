import type { MediaSendWire } from '../../shared/model'
import type { MediaMetadata } from '../../shared/media-metadata'
export interface ForwardMediaPart { name: string; contentType: string; extension: string; sha256: string; md5: string; bytes: Uint8Array }
export interface PreparedForwardMedia {
  kind: MediaSendWire['type']
  metadata: MediaMetadata
  caption: string
  isSilent: boolean
  blind: boolean
  parts: ForwardMediaPart[]
  // B246: a sticker sent as a reference is forwarded as that reference (tdesktop forwards the document itself), while
  // the switch is on; its bytes stay beside it only to be checked.
  sticker?: { id: string; kind: 'png' | 'gif' | 'mp4'; setId?: string }
  // B585 (A): the target rooms the server shared the original's objects with (shareMorseForwardMedia); their copies name
  // those objects (gs://, in order) and upload nothing. The other targets upload the parts, which are then present.
  // #151: byTarget — a target whose copy names the server's copies for it (chat_*/fwd_<22>/<22>[.ext]), in the original's
  // order; a target not in it names the originals (urls), as an older server shared them.
  shared?: { urls: string[]; targets: string[]; byTarget?: Record<string, string[]>; name: string; size?: number }
}
