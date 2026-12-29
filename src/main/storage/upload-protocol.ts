import type { MediaSendWire } from '../../shared/model'
import type { AttachmentFile } from '../../shared/uploads'
import type { ReplyBinding } from '../../shared/reply-draft'

export interface UploadRequest {
  // The library sticker this send carries (its SHA-256 id).
  sticker?: string
  voiceDraftRevision?:string
  voice?:import('../../shared/voice-send').VoiceUploadProof
  id: string
  chatId: string
  senderId: string
  caption: string
  itemIds: string[]
  reply: ReplyBinding | null
  // Self-review #3: where the press sends it — now (absent) or into the queue — is part of the press's receipt.
  queued?: QueuedSend
  // backlog #219: more messages of this send follow with the same reply — the draft stays for them (not in the receipt).
  keepReply?: true
}

export interface UploadDescriptor extends Omit<AttachmentFile, 'kind'> {
  kind: MediaSendWire['type']
  chatId: string
  contentType: string
  path: string
  sha256: string
  md5: string
  session: string | null
  // #399: which bucket it goes to, written once before a byte goes up (upload-place); none is the first.
  bucket?: string
}
export interface UploadPart { index: number; upload: UploadDescriptor; url: string | null }
// Contract attach-schedule «검토 정함 00:5x»: an attachment that goes into the server's queue once it is up, not into the
// chat (tdesktop SendFilesBox → DefaultCallback → sendCallback with options.scheduled, send_files_box.cpp:806-827).
export interface QueuedSend { kind: 'scheduled' | 'online'; scheduledAt: number | null; recipientId: string }
export type UploadCommand =
  | { kind: 'attachment-known'; request: UploadRequest }
  // replacesReference (B246): the same message, a sticker reference the server refused, goes again under its id by its
  // bytes — its row turns into this upload where it stands.
  | { kind: 'enqueue-attachment'; request: UploadRequest; wire: MediaSendWire; parts: { upload: UploadDescriptor; bytes: Uint8Array }[]; replacesReference?: true; queued?: QueuedSend }
  | { kind: 'upload-source'; id: string; index: number }
  // #399: this send's files go to the bucket in Seoul — unless one of them is on its way already. Answers whether they do.
  | { kind: 'upload-place'; id: string }
  | { kind: 'upload-session'; id: string; index: number; session: string }
  | { kind: 'upload-complete'; id: string; index: number; url: string }
  | { kind: 'upload-ready'; id: string }
