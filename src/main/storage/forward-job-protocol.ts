// Backlog #53 (reports/desktop/2026-11-27-forward-cap-lift.md §5, review 11-27 11:5x — P2, a 2-18 candidate): a forward is
// kept as one job and goes into the device queue chat by chat, as tdesktop sends a forward one request per chat
// (ApiWrap::forwardMessages sendAccumulated, apiwrap.cpp:4003-4050 @42f8a36d4) into mtproto's queue, which FLOOD_WAIT
// slows (mtp_instance.cpp:1625-1634). The queue keeps its 100 (shared/delivery.ts maxQueuedMessages): the drain reads every
// waiting row at each send (outbox.ts drain → delivery-worker.ts 'list'), so its length is what one send costs. A job
// therefore names any number of chats, and only up to forwardJobRoom of its copies wait at a time — the rest of the queue
// stays for what the person writes meanwhile.
//
// Step 1: the shape — the table and the job's record. Step 2: forward-job-table.ts reads and writes them.
import { maxQueuedMessages } from '../../shared/delivery'

// The chats a job may name: no bound of Telegram's (share_box.cpp:1593-1600), only one on what is stored for it — the share
// box's and main's bound too since #53 ⑤ (shared/forward.ts).
export { maxForwardJobTargets } from '../../shared/forward'
// Of the queue's 100, what a job's copies may take; the rest is kept for messages written while it goes.
export const forwardJobReserve = 20
export const forwardJobRoom = maxQueuedMessages - forwardJobReserve

// One chat of a job: its copies' ids (one per message forwarded, in order) and, for a 1:1 not made yet, its peer.
export interface ForwardJobTarget { chatId: string; messageIds: string[]; peerUid?: string
  // Decide-86b F4 (iOS MorseForwardPreparationCoordinator.swift:577-582): a forum chat's topic, which each of its copies carries.
  categoryId?: string
  // Step 4-a: a job whose copies are made before (a share card, a post's media copies) keeps each chat's own wires; their
  // ids are messageIds, in order.
  wires?: import('../../shared/model').SendWire[] }

// The job's first kind: one or more text messages forwarded (executeForward 'enqueue-forward' · forward-text-batch).
// Media forwards, share cards and channel copies follow in later steps.
// Each item is one message's words; `forwarded` the header fields a single forward carries (forwardedFields — none for the
// text batch, which sends its copies as the person's own), so a copy's wire is its path's own byte for byte.
export interface ForwardJobTexts { kind: 'texts'; items: { text: string; isSilent: boolean; event?: import('../../shared/event-date').EventFields; forwarded?: { isForwarded: true; forwardSource: import('../../shared/model').ForwardWireSource; postCard?: import('../../shared/post-card').PostCard } }[]
  // Release security pass 12-01 (review 20:3x C ⓔ): the originals, read again as the job goes (outbox.ts forwardOriginGone) —
  // names hidden or not. A job written before has none.
  origin?: import('../../shared/model').ForwardWireSource[] }
// Step 4-a: each chat's wires made before, as executeShareText makes them (a card, or a post's copies — one or several).
export interface ForwardJobWires { kind: 'wires'; origin?: import('../../shared/model').ForwardWireSource[] }
// Step 4-b (reports/desktop/2026-11-27-forward-cap-lift.md §8): a media forward, and a forward of several messages, as one
// job — each item one message in order, every chat's copy made from it at its turn as the queue made it before
// (forward-batch-table.ts forwardTextWire · forward-media-table.ts forwardMediaCopy). A medium is kept without its bytes;
// those are kept once for the job (forward_job_parts) and copied into a chat's own upload only when its copy goes in.
export type ForwardJobItem = ({ kind: 'text'; text: string; isSilent: boolean; event?: import('../../shared/event-date').EventFields; postCard?: import('../../shared/post-card').PostCard } | { kind: 'media'; media: import('./forward-media-table').ForwardMediaMeta }) &
  { source: import('../../shared/forward').ForwardSource; drop?: import('../../shared/forward').ForwardDrop }
export interface ForwardJobMedia { kind: 'media'; items: ForwardJobItem[] }
export type ForwardJobContent = ForwardJobTexts | ForwardJobWires | ForwardJobMedia
// Of a job's copies, how many may wait to upload at a time: the outbox uploads one at a time (uploadingId), so two keep it
// busy while only two copies of the bytes are made.
export const forwardJobUploads = 2
// C ⓔ: a job's originals and how far it has fed, for the outbox's look at them (forward-job-table.ts forwardJobOrigins).
export interface ForwardJobOrigins { id: string; next: number; origins: import('../../shared/model').ForwardWireSource[] }
// The reason a job's waiting copies fail with when its original is gone (text-identity.ts deliveryReason).
export const forwardSourceGone = 'FORWARD_SOURCE_GONE'

export interface ForwardJob {
  // The forward's operation id (forward_receipts.operation_id): pressed again, the same job.
  id: string
  content: ForwardJobContent
  targets: ForwardJobTarget[]
  // How many of the job's copies (chat by chat, each chat's messages in order) went into the queue already.
  next: number
  createdAt: number
}

// The table (created beside forward_receipts when the job is wired in, as delivery-worker.ts creates its tables — no
// version change: an older app opening the file leaves it alone).
export const forwardJobsTable = 'CREATE TABLE IF NOT EXISTS forward_jobs (operation_id TEXT PRIMARY KEY, content TEXT NOT NULL, targets TEXT NOT NULL, next INTEGER NOT NULL DEFAULT 0, created_at REAL NOT NULL)'
// Step 4-b: a media job's originals, once for the job (not once per chat as upload_parts holds them), dropped with the job.
export const forwardJobPartsTable = 'CREATE TABLE IF NOT EXISTS forward_job_parts (operation_id TEXT NOT NULL, item_index INTEGER NOT NULL, part_index INTEGER NOT NULL, source BLOB NOT NULL, PRIMARY KEY(operation_id,item_index,part_index))'
