// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { inquiryOfQueueChatId } from '../../shared/channel-inquiries'
import { hidePostWrite, type HiddenPostChange } from './hidden-post-write'
import { randomBytes } from 'node:crypto'
import { channelStoryCreateWrite, channelStoryDeleteWrite } from './channel-story-write'
import { writeDialogPreference, DialogPreferenceWriteFailure, type DialogPreferenceWrite } from './dialog-preference-write'
import { writeComposerDraft, ComposerDraftWriteFailure, type CommitTime } from './composer-draft-write'
import { writeStickerPackInstall, writeStickerPackUninstall, StickerPackInstallFailure } from './sticker-pack-install-write'
import type { StickerPack } from '../../shared/sticker-packs'
import { recordStoryStep } from '../platform/story-diagnostics'
import { clientAgent } from './client-agent'
import { recordConnectionStep, recordWatch } from '../platform/connection-diagnostics'
import { reachability } from './reachability'
import { broke, connectMs, connectTimedOut, held, outageRetryDelay, outageRetryMs, unreached } from './outage-retry'
import { grpcCode, grpcDelivery, serverAnswered } from './grpc-delivery'
import { writeStoryVideoPublication, StoryVideoPublicationFailure } from './story-video-publication-write'
import type { StoryVideoPublicationCommitRequest } from '../../shared/story-video-publication-commit'
import { writeStoryPublication, StoryPublicationFailure } from './story-publication-write'
import type { StoryPublicationCommitRequest } from '../../shared/story-publication-commit'
import { writeStoryHiddenChange, StoryHiddenChangeFailure } from './story-hidden-change-write'
import type { StoryHiddenChangeRequest } from '../../shared/story-hidden-change'
import { writeStoryPrivacyMove, StoryPrivacyMoveFailure } from './story-privacy-move-write'
import type { StoryPrivacyMoveRequest } from '../../shared/story-privacy-move'
import { writeCloseFriendChange, CloseFriendChangeFailure } from './close-friend-change-write'
import type { CloseFriendChangeRequest } from '../../shared/close-friend-change'
import { writeStoryRemoval, StoryRemovalFailure } from './story-removal-write'
import type { StoryRemovalRequest } from '../../shared/story-removal'
import { writeStoryCaptionSave, StoryCaptionSaveFailure } from './story-caption-save-write'
import type { StoryCaptionSaveRequest } from '../../shared/story-caption-save'
import { ownStoryCollections, ownStoryFromDocument } from './own-story-document'
import { positionMilliseconds, type MessagePosition } from '../../shared/model'
import { writeNoteTextSave, NoteTextSaveFailure } from './space-note-text-save-write'
import type { NoteTextSaveRequest } from '../../shared/space-note-text-save'
import { writeSpaceNotePin, NotePinFailure } from './space-note-pin-write'
import type { NotePinRequest } from '../../shared/space-note-pin'
import { writeNoteCreation, NoteCreationFailure } from './space-note-creation-write'
import type { NoteCreationRequest } from '../../shared/space-note-creation'
import { ownChannels, ownList, ownNames, inOwnList, watchOwnList, type OwnChannels } from './own-channels'
import { queryPublicChannels, type DiscoveryQuery } from './channel-discovery-query'
import { writeChannelCreation, ChannelCreationFailure } from './channel-creation-write'
import type { ChannelCreationRequest } from '../../shared/channel-creation'
import { writeChannelPostVisibility, ChannelPostVisibilityFailure, type PostVisibilitySource } from './channel-post-visibility-write'
import type { PostVisibilityRequest } from '../../shared/channel-post-visibility'
import { writeChannelPostRemoval, ChannelPostRemovalFailure, type PostRemovalSource } from './channel-post-removal-write'
import type { PostRemovalTarget } from '../../shared/channel-post-removal'
import { writeChannelPostCreation, ChannelPostCreationFailure, type PostCreationSource } from './channel-post-creation-write'
import type { PostCreationRequest } from '../../shared/channel-post-creation'
import { writeChannelPostPinResolution, ChannelPostPinResolutionFailure, type PinResolutionWriteSource } from './channel-post-pin-resolution-write'
import type { ChannelPostPinResolution } from '../../shared/channel-post-pin-resolution'
import { writeChannelPostExtraPin, ChannelPostExtraPinFailure, type ExtraPinWriteSource } from './channel-post-extra-pin-write'
import type { ChannelPostExtraPinRequest } from '../../shared/channel-post-extra-pin'
import { writeChannelPostPin, ChannelPostPinFailure, type ChannelPinWriteSource } from './channel-post-pin-write'
import type { ChannelPostPinEdit } from '../../shared/channel-post-pin-edit'
import { writeChannelPostText, ChannelPostTextFailure } from './channel-post-text-write'
import type { ChannelPostTextEdit } from '../../shared/channel-post-text-edit'
import { writeChannelCommentCreation, ChannelCommentCreationFailure } from './channel-comment-creation-write'
import type { CommentCreationRequest } from '../../shared/channel-comment-creation'
import { writeChannelCommentRemoval, ChannelCommentRemovalFailure, type CommentRemovalSource } from './channel-comment-removal-write'
import type { ChannelCommentRemoval } from '../../shared/channel-comment-removal'
import { writeChannelPostLike, ChannelPostLikeFailure } from './channel-post-like-write'
import type { ChannelPostLikeRequest } from '../../shared/channel-post-like'
import { writeChannelAdminAppointment, ChannelAdminAppointmentWriteFailure } from './channel-admin-appointment-write'
import type { ChannelAdminAppointment } from '../../shared/channel-admin-appointment'
import { writeChannelAdminRemoval, ChannelAdminRemovalWriteFailure } from './channel-admin-removal-write'
import type { ChannelAdminRemoval } from '../../shared/channel-admin-removal'
import { writeChannelAdminPermissions, ChannelAdminPermissionsWriteFailure } from './channel-admin-permissions-write'
import type { ChannelAdminPermissionsEdit } from '../../shared/channel-admin-permissions'
import { writeChannelAccess, ChannelAccessFailure } from './channel-access-write'
import type { ChannelAccessRequest } from '../../shared/channel-access-edit'
import { writeChannelTags, ChannelTagsWriteFailure } from './channel-tags-write'
import type { ChannelTagsEdit } from '../../shared/channel-tags'
import { writeChannelIntroduction, ChannelIntroductionWriteFailure } from './channel-introduction-write'
import { ContactJoinedWriteFailure, ReactionSettingsWriteFailure, writeContactJoined, writeReactionSettings } from './reaction-settings-write'
import { notifyDocumentName, notifyRepairWrite } from './notify-document'
import type { ReactionSettingsPatch } from '../../shared/reaction-settings'
import type { ChannelIntroductionEdit } from '../../shared/channel-introduction'
import { writeChannelName, ChannelNameWriteFailure } from './channel-name-write'
import type { ChannelNameEdit } from '../../shared/channel-name'
import { writeChannelMetadata, ChannelMetadataWriteFailure } from './channel-metadata-write'
import type { ChannelPhotoClear } from '../../shared/channel-photo-clear'
import type { ChannelPhotoKind } from '../../shared/channel-photo-bytes'
import { Client, connectivityState, credentials, loadPackageDefinition, Metadata, status, type ClientDuplexStream, type ClientReadableStream, type ClientUnaryCall, type ServiceError } from '@grpc/grpc-js'
import { fromJSON } from '@grpc/proto-loader'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { database, document, documents, inquiryBanPath, positionValue, stringField, timestamp, ReadFailure, type FirestoreDocument, type WireObject } from './firestore-values'
import { object, identifier } from '../../shared/validation'
import { MessageMutationFailure, NotEmitted } from './contracts'
import { AuthenticationFailure } from '../auth/contracts'
import type { PublicContact } from './contact-lookup'
import { createParticipantContact, type ContactCreateFields } from './participant-contact-write'
import type { DialogPinOrderRequest, DialogPinRequest } from '../../shared/dialog-pins'
import { DialogPinWriteFailure, writeDialogPin, writeDialogPinOrder } from './dialog-pin-write'
import type { GroupNameEdit } from '../../shared/group-name'
import { GroupNameWriteFailure, writeGroupName } from './group-name-write'
import type { GroupPhotoClear } from '../../shared/group-photo'
import { GroupPhotoApplyFailure, applyGroupPhoto } from './group-photo-apply'
import { GroupPhotoWriteFailure, clearGroupPhoto } from './group-photo-write'
import type { GroupAnnouncementEdit } from '../../shared/group-announcement'
import { GroupAnnouncementWriteFailure, writeGroupAnnouncement } from './group-announcement-write'
import type { MemberRightsEdit } from '../../shared/group-member-rights'
import { MemberRightsWriteFailure, writeMemberRights } from './member-rights-write'
import { ProfileDisplayWriteFailure, writeProfileDisplay, type ProfileDisplayEdit } from './profile-display-write'
import { tr } from '../../shared/i18n'
import { ListenTargets, type ListenOptions } from './firestore-listen'
import { serverNow } from './server-clock'
import { firestoreChannel, firestoreHost, systemProxy } from './system-proxy'
import { closingSsl } from './given-up-lines'
// Backlog #338 ① (contracts/secret-chat-local-only.md «예외 — 알림 끔»): users/{uid}/settings/dialog_secret2_* is iOS's mute of a
// secret chat, which the server's push reads (morse-secret-push.js:91 · :95-96); iOS writes it with isArchived always false
// (MorseDialogMuteSync.swift:16-18). Only the archive mark an earlier Desktop put there is taken off — never the document, and
// never its mute, sound or previews — and only from a document that is there (the owner may: firestore.rules:1319-1321).
export function secretDialogForgetWrite(uid: string, chatId: string): WireObject {
  return { update: { name: `${documents}/users/${uid}/settings/dialog_${chatId}`, fields: {} }, updateMask: { fieldPaths: ['isArchived'] }, currentDocument: { exists: true } }
}

export class ContactWriteFailure extends Error {
  constructor(readonly uncertain: boolean) { super(uncertain ? tr('연락처 저장 결과를 확인하지 못했습니다. 목록을 다시 확인해 주세요.') : tr('연락처를 저장하지 못했습니다. 연결과 권한을 확인해 주세요.')) }
}
export class ProfileWriteFailure extends Error {
  constructor(readonly uncertain: boolean) { super(uncertain ? tr('저장 결과를 확인하고 있습니다.') : tr('프로필이 변경되었거나 저장 권한이 없습니다. 최신 정보를 확인해 주세요.')) }
}

export interface ReadAuthorization { idToken: string; appCheckToken: string; expiresAt: number }
export interface ReadCredentials {
  signal: AbortSignal
  // #564: whose they are, once signed in — what is read and written passes that account's door (own-channels.ts).
  uid?: string
  authorize(signal: AbortSignal, force: boolean): Promise<ReadAuthorization>
}
interface FirestoreClient extends Client {
  getDocument(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall
  beginTransaction(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall
  batchGetDocuments(request: WireObject, metadata: Metadata, options: { deadline: Date }): ClientReadableStream<WireObject>
  rollback(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall
  listen(metadata: Metadata, options: { deadline: Date }): ClientDuplexStream<WireObject, WireObject>
  runQuery(request: WireObject, metadata: Metadata, options: { deadline: Date }): ClientReadableStream<WireObject>
  commit(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall
}
export interface WatchEvents {
  // B546 ②: `readTime` is the server time the snapshot is consistent at, for a later listen to start from.
  snapshot(documents: Map<string, FirestoreDocument>, readTime?: WatchReadTime): void
  state(state: 'loading' | 'ready' | 'error', error?: ReadFailure): void
  // Called instead of state('loading') when a target that was already current re-listens
  // (renewal, retry, RESET); a watcher that provides it keeps its last snapshot.
  reconnecting?(error?: ReadFailure): void
  // B87: the target's resume token at each consistent snapshot, for a later listen to start from (Firestore sends
  // only what changed since). Given only to a watcher that asks for it.
  resumeToken?(token: WatchResumeToken): void
  // B546 ②: the server would not start the listen from the read time it was given (too old, or refused); it listens
  // again from nothing. Given only to a watcher that asks for it.
  readTimeRefused?(reason: ReadFailure): void
}
export type WatchResumeToken = Buffer | Uint8Array | string
// What a listen resumes from: the token of a snapshot and the documents that snapshot had. Firestore sends only
// the changes since then, so the listen starts from those documents; a RESET, a count that does not match or any
// retry listens from nothing again.
// B546 ②: or the read time of a query whose documents those are (runQuery's readTime) — Firestore then sends only what
// changed after it. A listen the server will not start from that time listens again from nothing.
export type WatchResume = { token: WatchResumeToken; readTime?: undefined; documents: ReadonlyMap<string, FirestoreDocument> } |
  { readTime: WatchReadTime; token?: undefined; documents: ReadonlyMap<string, FirestoreDocument> }
// A google.protobuf.Timestamp as the loader gives it (longs as strings), handed back to the server as it came.
export interface WatchReadTime { seconds: string | number; nanos?: number }
export function readTimeOf(value: unknown): WatchReadTime | null {
  if (!value || typeof value !== 'object') return null
  const { seconds, nanos } = value as { seconds?: unknown; nanos?: unknown }
  if ((typeof seconds !== 'string' && typeof seconds !== 'number') || !/^\d{1,12}$/.test(String(seconds))) return null
  if (nanos !== undefined && (typeof nanos !== 'number' || !Number.isInteger(nanos) || nanos < 0 || nanos > 999999999)) return null
  return { seconds, nanos: nanos ?? 0 }
}
export function compareReadTime(a: WatchReadTime, b: WatchReadTime): number {
  const left = BigInt(a.seconds) * 1000000000n + BigInt(a.nanos ?? 0), right = BigInt(b.seconds) * 1000000000n + BigInt(b.nanos ?? 0)
  return left < right ? -1 : left > right ? 1 : 0
}
// B612 (reports/desktop/2026-11-13-b612-read.md, review 09:3x): a one-time read renews its token first (an hour asleep
// or away); with no network that renewal fails as AuthenticationFailure('network'), or as the app check's wait after a
// failed attempt (ProofWaiting). That is the network failing — the history waits for it (#5-D), keeps the room on a jump
// (B597) and goes to a notice's message later (B598) — as the Firestore SDKs on iOS and Android treat the token step and
// as tdesktop's requests wait for their connection. A refusal (revoked, invalid, refused proof) stays what it is: the
// account's own handling (tokenFailureEffect) answers it.
// Self-review 3 M3 · L1 · self-review 4 S2: the app check's own failure is 'app-proof-refused' for a refusal (page-error
// with 403) and the wait after one, and 'app-proof' for everything else (web-app-proof.ts proofFailureCode): a page or an
// exchange that did not answer (the first attempt with no network, load-failed, timeout) — and also one that answered
// wrongly (invalid-response, renderer-gone, page-error with another status), and the wait after any of them (ProofWaiting,
// same code). The history reads 'app-proof' as the network: it waits for it and tries once more when live, and a proof that
// stays wrong ends that wait as 'failed'. What failed is kept (origin, S1): the sign-in answers with it.
export function readAuthorizationFailure(error: unknown): unknown {
  if (error instanceof AuthenticationFailure && (error.code === 'network' || error.code === 'app-proof')) return new ReadFailure('network', 'auth', error)
  if (error instanceof AuthenticationFailure && error.code === 'cancelled') return new ReadFailure('cancelled', 'auth', error)
  return error
}
function failure(error: unknown): ReadFailure {
  if (error instanceof ReadFailure) return error
  const code = error && typeof error === 'object' ? (error as { code?: number }).code : undefined
  return new ReadFailure(code === status.PERMISSION_DENIED || code === status.UNAUTHENTICATED ? 'permission' :
    code === status.FAILED_PRECONDITION ? 'index' : 'network', typeof code === 'number' ? grpcCode(error as { code: number; details?: string }) : '')
}
function metadata(authorization: ReadAuthorization): Metadata {
  const result = new Metadata()
  result.set('authorization', `Bearer ${authorization.idToken}`)
  result.set('x-firebase-appcheck', authorization.appCheckToken)
  result.set('google-cloud-resource-prefix', database)
  return result
}

// A Firebase user client over Google's published Firestore v1 protocol. There
// is no ADC, service account, Admin SDK or local authorization. Conditional
// writes are limited to existing message edit/delete, own-profile fields
// and create-only/version-conditional delete documents in the current user's contacts collection.
// A refused write explains itself in words that can name a document, so every identifier-looking
// run of characters is masked; what is left is the wording a diagnostics log may keep.
export function writeDetail(error: { details?: string; message?: string }): string {
  return `${error.details || error.message || ''}`.replace(/[A-Za-z0-9_-]{12,}/g, '*').slice(0, 120)
}
// `code` is the gRPC status of a refused write (0 when the call never reached the server) and
// `detail` its masked wording, kept so a caller can write them to its diagnostics log.
// A report's document id, in the form of Firestore's own; the caller keeps it for a report it may have to send again (#845).
export function newReportId(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  return [...randomBytes(20)].map(byte => alphabet[byte % alphabet.length]).join('')
}
export class DocumentWriteFailure extends Error { constructor(readonly uncertain: boolean, readonly code = 0, readonly detail = '') { super(uncertain ? tr('저장 결과를 확인하지 못했습니다.') : tr('저장하지 못했습니다.')) } }

// The Firestore service as the protocol file describes it, loaded once for every reader.
type FirestoreService = new (address: string, channelCredentials: ReturnType<typeof credentials.createSsl>, options: object) => FirestoreClient
let service: FirestoreService | null = null
function newClient(): FirestoreClient {
  if (!service) {
    const definition = fromJSON(JSON.parse(readFileSync(join(__dirname, '../../resources/firestore-v1.json'), 'utf8')), {
      longs: String, enums: String, bytes: Buffer, defaults: false, oneofs: true,
    })
    service = (loadPackageDefinition(definition) as unknown as { google: { firestore: { v1: { Firestore: FirestoreService } } } }).google.firestore.v1.Firestore
  }
  // #384: by the system's proxy when it is set to one.
  const channel = firestoreChannel(systemProxy.route(firestoreHost))
  return new service(channel.address, closingSsl(), {
    ...channel.options,
    'grpc.max_receive_message_length': 2 * 1024 * 1024,
    'grpc.max_send_message_length': 2 * 1024 * 1024,
    // Telegram Desktop `Api::Updates::_noUpdatesTimer` (kNoUpdatesTimeout, 60s):
    // a session that received nothing for a minute pings, and a failed ping
    // reconnects and requests the difference. A Listen stream past CURRENT
    // has no watchdog of its own, so a transport that died without a close
    // (network path change, sleep the socket survived) would stay silent
    // until the 45-minute renewal. HTTP/2 keepalive ends such a stream, and
    // `watch` re-issues the target, which re-reads the whole result set.
    'grpc.keepalive_time_ms': 60000,
    'grpc.keepalive_timeout_ms': 20000,
    'grpc.keepalive_permit_without_calls': 1,
    // #458: the channel's own rest between its tries — to connect, and to look its name up — grows to 4 s and not grpc-js's 120 s (which it
    // scatters by a fifth either way).
    'grpc.max_reconnect_backoff_ms': outageRetryMs / 1.2,
    // 0.241.36: which Desktop calls (client-agent.ts) — grpc-js puts it before its own user agent.
    'grpc.primary_user_agent': clientAgent(),
  })
}
// What one call says of the network (reachability.ts): it never left, or the server answered it.
function observe(error: { code?: number; details?: string } | null): void {
  if (!error || serverAnswered(error.code)) reachability.reached('firestore')
  else if (typeof error.code === 'number' && grpcDelivery(error, []) === 'not-sent') reachability.lost()
}
// When something last came from the server on a line.
const heard = new WeakMap<FirestoreClient, number>()
const up = (client: FirestoreClient): boolean => { try { return client.getChannel().getConnectivityState(false) === connectivityState.READY } catch { return false } }
// A line that looks up and says nothing to a read for this long is not waited for alone; a write goes on another reader's line only when that line
// has said something this lately, so one that went without a word (up to 80 s, keepalive) leaves no write in doubt.
const quietMs = 1000, provenMs = 10000
// #564: how soon a refused list of my own channels is asked for again.
const ownAgainMs = { soonest: 60_000, each: 3_600_000 }
// Every open reader, so that the network coming back reaches each of them. A gRPC channel that failed to connect
// waits out its own backoff before it tries again (@grpc/grpc-js subchannel: 1 s growing by 1.6 to 120 s), and until
// then fails every call at once with «No connection established»; it cannot be told to try now (pick_first's
// resetBackoff does nothing). Such a channel is replaced by a new one, which connects on its first call, as
// Telegram's restart drops the connection it had and makes a new one. Watches waiting to listen again go now.
const live = new Set<FirestoreReader>()
reachability.subscribe(reason => {
  let made = 0, woken = 0
  for (const reader of [...live]) { const done = reader.reconnectNow(reason); made += done.made; woken += done.woken }
  if (made || woken) recordConnectionStep('firestore-now', `${reason} channels=${made} watches=${woken}`)
})
// The line of an account's lists, made while its sign-in is still being renewed (index.ts `opening`): token, proof and session are asked one after another, and
// the lists' own line was made only after them (measured 12-25 without sign-in: 5.5–5.9 s to their first answer, 2.5–2.6 s with this, storage-line.ts and
// morseFetch's turn). tdesktop connects a session as it is made. One not taken goes after a while, and one made before the network or the proxy changed at once.
const ahead = new Map<string, { client: FirestoreClient; end: ReturnType<typeof setTimeout> }>(), aheadMs = 30000
export function takeLine(uid: string): FirestoreClient | null {
  const made = ahead.get(uid)
  if (!made) return null
  clearTimeout(made.end); ahead.delete(uid)
  try { if (![connectivityState.TRANSIENT_FAILURE, connectivityState.SHUTDOWN].includes(made.client.getChannel().getConnectivityState(false))) return made.client } catch { /* closed */ }
  made.client.close(); return null
}
export function lineAhead(uid: string, connect: (client: FirestoreClient) => void = client => { client.getChannel().getConnectivityState(true) }): void {
  let client = takeLine(uid)
  if (!client) { client = newClient(); connect(client) }
  ahead.set(uid, { client, end: setTimeout(() => { takeLine(uid)?.close() }, aheadMs) })
}
reachability.subscribe(reason => { if (reason === 'system' || reason === 'proxy') for (const uid of [...ahead.keys()]) takeLine(uid)?.close() })
// A listen as its reader sees it: rests and listens again (pause, resume); renew: goes over to the reader's present line from its last
// consistent snapshot, saying nothing — false when it has none or is not listening now; later: does so once it has one.
// on: its stream now.
// again: what it holds is read once more through the account's door, and given again where that changed it (own-channels.ts).
export interface ListenControl { hold(): void; release(): void; renew(): boolean; later(): void; on(): object | null; again?(): void }
// Readers are numbered for connection-check.log, so a watch that stays down can be told from one that comes back.
let readers = 0
const channelStates = ['IDLE', 'CONNECTING', 'READY', 'TRANSIENT_FAILURE', 'SHUTDOWN']
export class FirestoreReader {
  private client: FirestoreClient
  private readonly serial = ++readers
  private readonly born = Date.now()
  private closed = false
  private readonly abort = new AbortController()
  // Watches waiting out their retry, each with a way to listen again at once.
  private readonly waiting = new Set<() => void>()
  // Every watch of this reader, each with a way to rest and to listen again (pause, resume).
  private readonly watches = new Set<ListenControl>()
  private resting = false
  // When the channel now in use was made, and the one whose connecting is watched for those waiting (wakeOnReady).
  private madeAt = Date.now()
  private watched: FirestoreClient | null = null
  // The channel whose line is followed while it is up (follow), and the last time the listens left one the server let go.
  private followed: FirestoreClient | null = null
  private moving: ReturnType<typeof setTimeout> | undefined
  private movedAt = 0
  private readonly own: OwnChannels | null
  private readonly unhear: () => void
  constructor(private readonly auth: ReadCredentials, line: FirestoreClient | null = null) {
    this.client = line ?? newClient()
    this.own = typeof auth.uid === 'string' && auth.uid ? ownChannels(auth.uid) : null
    this.unhear = this.own?.subscribe(mine => { if (mine) for (const watch of [...this.watches]) watch.again?.() }) ?? (() => {})
    live.add(this)
  }
  // #564: every document this reader gives came through here.
  private take(raw: unknown): FirestoreDocument { const doc = document(raw); return this.own ? this.own.take(doc) : doc }
  private async taken(doc: FirestoreDocument, signal: AbortSignal): Promise<FirestoreDocument> {
    if (!this.own?.unsure(doc)) return doc
    await this.own.ready(signal)
    return this.own.asMe(doc)
  }
  // The account's own channels as the server lists them (users/{me}/ownedChannels). A server without the place refuses it, and nothing changes.
  listOwnChannels(signal: AbortSignal): void {
    const own = this.own
    if (!own) return
    const ask = (): void => {
      if (this.closed || signal.aborted) return
      const asked = Date.now()
      this.watch({ query: { parent: `${documents}/users/${own.uid}`, structuredQuery: { from: [{ collectionId: 'ownedChannels' }] } } }, signal, {
        snapshot: rows => own.listed(rows.values()), reconnecting: () => {}, state: state => {
          if (state !== 'error') return
          own.refused()
          // The place may be given while the app is open: asked for again when the line is back, a minute after the last time at the soonest, and each hour.
          const over = (): void => { clearTimeout(timer); unwait(); signal.removeEventListener('abort', over) }, next = (): void => { over(); ask() }
          const wake = (): void => { if (Date.now() - asked >= ownAgainMs.soonest) next(); else unwait = this.waitFor(wake) }
          const timer = setTimeout(next, ownAgainMs.each)
          let unwait = this.waitFor(wake)
          timer.unref?.(); signal.addEventListener('abort', over, { once: true })
        }
      }, 1000, 1024 * 1024, undefined, { shared: true })
    }
    ask()
  }
  // The network is back (reachability.ts): a channel in its reconnect wait is made anew, and waiting watches go. With the
  // system's proxy changed (#384) every channel is, as tdesktop restarts its sessions on a proxy change (application.cpp:907-909).
  // On the system's own word every channel is too, whatever it looks like (mtp_instance.cpp:348-351 at be80088b6): a line that
  // lost its network without a word says nothing for up to 80 s. What listens on it goes on from where it was, and only a line
  // that cannot be made is told.
  reconnectNow(reason: string): { made: number; woken: number } {
    if (this.closed) return { made: 0, woken: 0 }
    const all = reason === 'proxy', system = reason === 'system'
    let made = 0
    try {
      if (all || system || this.client.getChannel().getConnectivityState(false) === connectivityState.TRANSIENT_FAILURE) {
        const old = this.client
        this.client = newClient(); this.madeAt = Date.now(); old.close(); made = 1
      }
    } catch { /* a closed channel has nothing to wait for */ }
    if ((all || system) && !this.resting) for (const watch of [...this.watches]) if (all || !watch.renew()) { watch.hold(); watch.release() }
    const wakers = [...this.waiting]
    this.waiting.clear()
    for (const wake of wakers) wake()
    return { made, woken: wakers.length }
  }
  // The server lets a line go once it is about an hour old, as the next listen is opened on it (the user's log, 12-24 · 12-25:
  // GOAWAY). What is on it goes on, but the channel says READY no more, and grpc-js drops what is left with its next keepalive,
  // a minute at most. So every listen moves to the channel's next line first, without a word, as at a planned renewal.
  // Called with the first answer on a line. One the server lets go again within a minute is not run after.
  private follow(client: FirestoreClient): void {
    if (this.closed || client !== this.client || this.followed === client) return
    try {
      const channel = client.getChannel()
      if (channel.getConnectivityState(false) !== connectivityState.READY) { this.letGo(client); return }
      this.followed = client
      channel.watchConnectivityState(connectivityState.READY, Infinity, () => { if (this.followed === client) this.followed = null; this.letGo(client) })
    } catch { if (this.followed === client) this.followed = null }
  }
  private letGo(client: FirestoreClient): void {
    if (this.closed || client !== this.client || this.moving || Date.now() - this.movedAt < 60000) return
    // A line that broke takes its listens with it at once, and they say so themselves and begin again; those on the same stream a moment
    // later are on a line let go.
    const there = [...this.watches].map(watch => ({ watch, stream: watch.on() }))
    this.moving = setTimeout(() => {
      this.moving = undefined
      if (this.closed || client !== this.client || this.resting) return
      const left = there.filter(({ watch, stream }) => stream && watch.on() === stream)
      if (!left.length) return
      this.movedAt = Date.now()
      recordConnectionStep('line-let-go', `${this.where()} watches=${left.length}`)
      for (const { watch } of left) if (!watch.renew()) watch.later()
    }, 200)
    this.moving.unref?.()
  }
  // #458: grpc-js gives a connection being made no time limit, so one begun while the line was dead holds the channel for the system's own
  // minute or more. A listen whose channel has not connected in 8 s ends as one that could not get out, and the channel is left for a new
  // one (session_private.cpp:37 · :1242 waitConnectedFailed) — the first of its listens makes it, the others follow. The old one closes
  // later: a read it still holds keeps its own deadline.
  private connecting(gaveUp: () => void): () => void {
    const client = this.client
    const timer = setTimeout(() => {
      try { if (this.closed || client.getChannel().getConnectivityState(false) === connectivityState.READY) return } catch { return }
      if (client === this.client) { this.client = newClient(); this.madeAt = Date.now(); setTimeout(() => client.close(), 35000).unref?.() }
      reachability.lost()
      gaveUp()
    }, connectMs)
    return () => clearTimeout(timer)
  }
  // A channel that failed keeps saying so while its own next try is under way, and that try may hang too: past 8 s it is made anew for the
  // listen about to go. A younger one is let finish (backlog 400); nothing is under way on one that fails every call.
  private freshen(): void {
    if (this.closed || Date.now() - this.madeAt < connectMs) return
    try { if (this.client.getChannel().getConnectivityState(false) !== connectivityState.TRANSIENT_FAILURE) return } catch { return }
    const old = this.client
    this.client = newClient(); this.madeAt = Date.now(); old.close()
  }
  private waitFor(wake: () => void): () => void { this.waiting.add(wake); this.wakeOnReady(); return () => { this.waiting.delete(wake) } }
  // A listen waiting out its rest goes the moment its channel has connected, rather than up to 4 s after; the connection made says the
  // network is there, so whatever else waits for it goes too.
  private wakeOnReady(): void {
    if (this.closed || !this.waiting.size || this.watched === this.client) return
    const client = this.client
    try {
      const channel = client.getChannel(), from = channel.getConnectivityState(false)
      if (from === connectivityState.READY || from === connectivityState.SHUTDOWN) return
      this.watched = client
      channel.watchConnectivityState(from, new Date(Date.now() + 60000), () => {
        if (this.watched === client) this.watched = null
        if (this.closed || client !== this.client) return
        if (channel.getConnectivityState(false) !== connectivityState.READY) { this.wakeOnReady(); return }
        const wakers = [...this.waiting]
        this.waiting.clear()
        for (const wake of wakers) wake()
        reachability.reached('firestore')
      })
    } catch { if (this.watched === client) this.watched = null }
  }
  // The screen these watches serve is not seen (a hidden window): they stop listening and tell their watcher nothing,
  // so what it shows stays. Telegram Desktop keeps a channel's loaded posts and replies while its window is hidden.
  pause(): void {
    if (this.closed || this.resting) return
    this.resting = true
    for (const watch of this.watches) watch.hold()
  }
  // Seen again: each watch listens anew as after a reconnect (`reconnecting`, then the next snapshot replaces what
  // was kept). Reads and writes that are not watches are never held.
  resume(): void {
    if (this.closed || !this.resting) return
    this.resting = false
    for (const watch of [...this.watches]) watch.release()
  }
  get paused(): boolean { return this.resting && !this.closed }
  private bounded(signal: AbortSignal): AbortSignal { return AbortSignal.any([signal, this.abort.signal, this.auth.signal]) }
  // B612: the token step of a one-time read (getDocument, query), its network failure read as the network's.
  private async readAuthorization(bounded: AbortSignal, force = false): Promise<ReadAuthorization> {
    try { return await this.auth.authorize(bounded, force) } catch (error) { throw readAuthorizationFailure(error) }
  }
  // Review 17:4x ① (reports/desktop/2026-11-16-idle-wait-auth.md §3): the server refusing a one-time read's token
  // (UNAUTHENTICATED — the clock set back after the last answer, a token revoked) takes the token anew and reads once
  // more, as a watch listens again with a renewed token (watch `force`) and a download's second try renews
  // (download-media.ts). The second refusal is the refusal ('permission'); a renewal with no network is the network (B612).
  private async readOnce<T>(bounded: AbortSignal, before: () => void, read: (authorization: ReadAuthorization, client: FirestoreClient, signal: AbortSignal) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      bounded.throwIfAborted(); before()
      const authorization = await this.readAuthorization(bounded, attempt > 0)
      bounded.throwIfAborted(); before()
      try { return await this.ask(bounded, (client, signal) => read(authorization, client, signal)) } catch (error) {
        if (attempt === 0 && !(error instanceof ReadFailure) && (error as { code?: number } | null)?.code === status.UNAUTHENTICATED) continue
        throw failure(error)
      }
    }
  }
  // The account's line that is up, for a reader whose own is not: nearly every action makes a reader for its one read and its one write, and a line
  // made for them took 1.2–1.3 s more than one that is there (measured 12-25: 0.30 s and 1.5–1.6 s). tdesktop asks everything over its session's one
  // line. The line of a reader that listens — the oldest, the account's lists —, which stays.
  private near(): FirestoreClient | null {
    if (up(this.client)) return null
    for (const reader of live) if (reader !== this && reader.auth === this.auth && reader.watches.size && !reader.resting && up(reader.client)) return reader.client
    return null
  }
  private writing(): FirestoreClient { const line = this.writingLine(); return this.own ? this.own.line(line, document) : line }
  private writingLine(): FirestoreClient {
    const near = this.near()
    return near && Date.now() - (heard.get(near) ?? 0) < provenMs ? near : this.client
  }
  // One read on that line, and on this reader's own as well when nothing has come on that one for a moment, or it broke.
  private async ask<T>(bounded: AbortSignal, read: (client: FirestoreClient, signal: AbortSignal) => Promise<T>): Promise<T> {
    const near = this.near()
    if (!near) return read(this.client, bounded)
    const stop = new AbortController(), signal = AbortSignal.any([bounded, stop.signal]), from = Date.now()
    const first = read(near, signal).then(value => { heard.set(near, Date.now()); return { value } }, (error: unknown) => { if (unreached(error) || broke(error)) return null; throw error })
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      let got = await Promise.race([first, new Promise<'quiet'>(resolve => { timer = setTimeout(() => resolve('quiet'), quietMs) })])
      if (got === 'quiet' && (heard.get(near) ?? 0) > from) got = await first
      if (got && got !== 'quiet') return got.value
      const own = read(this.client, signal)
      if (!got) return await own
      return await new Promise<T>((resolve, reject) => {
        first.then(late => { if (late) resolve(late.value) }, reject)
        own.then(resolve, (error: unknown) => { if (unreached(error) || broke(error)) first.then(late => { if (!late) reject(error) }, reject); else reject(error) })
      })
    } finally { clearTimeout(timer); stop.abort() }
  }
  async getDocument(path: string, signal: AbortSignal, validate: () => void = () => {}): Promise<FirestoreDocument | null> {
    if (!path.startsWith(`${documents}/`)) throw new ReadFailure('data')
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(35000)]), name = this.own?.path(path) ?? path
    return this.readOnce(bounded, validate, (authorization, client, asked) => new Promise((resolve, reject) => {
      let settled = false
      const finish = (error: unknown, value: FirestoreDocument | null = null): void => {
        if (settled) return
        settled = true; asked.removeEventListener('abort', cancel)
        if (!error) { try { validate() } catch (scopeError) { error = scopeError } }
        if (error) reject(error); else resolve(value)
      }
      const cancel = (): void => { call.cancel(); finish(new ReadFailure('cancelled')) }
      const call = client.getDocument({ name }, metadata(authorization), { deadline: new Date(Date.now() + 30000) }, (error, response) => {
        observe(error)
        if (error?.code === status.NOT_FOUND) { finish(null); return }
        if (error) { finish(error); return }
        try { const doc = this.take(response); if (doc.name !== name) throw new ReadFailure('data'); void this.taken(name === path ? doc : { ...doc, name: path }, bounded).then(mine => finish(null, mine), finish) }
        catch (error) { finish(error) }
      })
      asked.addEventListener('abort', cancel, { once: true }); if (asked.aborted) cancel()
    }))
  }
  async applyUploadedGroupPhoto(request: { id: string; chatId: string; version: string; url: string }, signal: AbortSignal,
    source: () => FirestoreDocument, beforeCommit: () => Promise<void>): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, doc: FirestoreDocument
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); source()
      await beforeCommit()
      bounded.throwIfAborted(); doc = source()
    } catch { throw new GroupPhotoApplyFailure(false) }
    try { await applyGroupPhoto(this.writing(), metadata(authorization), request, doc, bounded) }
    catch (error) { throw error instanceof GroupPhotoApplyFailure ? error : new GroupPhotoApplyFailure(true) }
  }
  async clearGroupPhoto(request: GroupPhotoClear, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, doc: FirestoreDocument
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); doc = source()
    } catch { throw new GroupPhotoWriteFailure(false) }
    try { await clearGroupPhoto(this.writing(), metadata(authorization), request, doc, bounded) }
    catch (error) { throw error instanceof GroupPhotoWriteFailure ? error : new GroupPhotoWriteFailure(true) }
  }
  async applyUploadedChannelPhoto(uid: string, request: { id: string; channelId: string; version: string; url: string; kind: ChannelPhotoKind }, signal: AbortSignal,
    source: () => FirestoreDocument, beforeCommit: () => Promise<void>): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); source()
    } catch { throw new ChannelMetadataWriteFailure(false, tr('채널 사진 적용을 시작하지 못했습니다. 최신 채널 정보를 확인해 주세요.')) }
    await writeChannelMetadata(this.writingLine(), metadata(authorization), this.own?.inChannel(request.channelId) ?? uid, { kind: 'apply-photo', edit: request, beforeCommit }, bounded, () => { source() })
  }
  async clearChannelPhoto(uid: string, request: ChannelPhotoClear, signal: AbortSignal, source: () => FirestoreDocument): Promise<number> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); source()
    } catch { throw new ChannelMetadataWriteFailure(false, tr('채널 사진 해제를 시작하지 못했습니다. 연결과 최신 채널 정보를 확인해 주세요.')) }
    return writeChannelMetadata(this.writingLine(), metadata(authorization), this.own?.inChannel(request.channelId) ?? uid, { kind: 'clear-photo', edit: request }, bounded, () => { source() })
  }
  async setChannelName(uid: string, request: ChannelNameEdit, signal: AbortSignal, source: () => FirestoreDocument): Promise<number> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); source()
    } catch { throw new ChannelNameWriteFailure(false, tr('채널 이름 저장을 시작하지 못했습니다. 연결과 최신 채널 정보를 확인해 주세요.')) }
    return writeChannelName(this.writingLine(), metadata(authorization), this.own?.inChannel(request.channelId) ?? uid, request, bounded, () => { source() })
  }
  async setChannelAccess(uid: string, request: ChannelAccessRequest, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, doc: FirestoreDocument
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); doc = source()
    } catch { throw new ChannelAccessFailure(false) }
    try { await writeChannelAccess(this.writing(), metadata(authorization), uid, request, doc, bounded) }
    catch (error) { throw error instanceof ChannelAccessFailure ? error : new ChannelAccessFailure(true) }
  }
  async setChannelAdminAppointment(uid: string, request: ChannelAdminAppointment, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, channel: FirestoreDocument, subscriber: FirestoreDocument
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); source()
      const current = await this.getDocument(`${documents}/channels/${request.channelId}/subscribers/${request.userId}`, bounded)
      bounded.throwIfAborted(); source()
      if (!current) throw new Error('Subscriber no longer exists')
      const admin = await this.getDocument(`${documents}/channels/${request.channelId}/admins/${request.userId}`, bounded)
      bounded.throwIfAborted(); channel = source()
      if (admin) throw new Error('Administrator already exists')
      subscriber = current
    } catch { throw new ChannelAdminAppointmentWriteFailure(false) }
    try { await writeChannelAdminAppointment(this.writing(), metadata(authorization), uid, request, channel, subscriber, bounded) }
    catch (error) { throw error instanceof ChannelAdminAppointmentWriteFailure ? error : new ChannelAdminAppointmentWriteFailure(true) }
  }
  async setChannelAdminRemoval(uid: string, request: ChannelAdminRemoval, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, channel: FirestoreDocument, admin: FirestoreDocument
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); source()
      const current = await this.getDocument(`${documents}/channels/${request.channelId}/admins/${request.userId}`, bounded)
      bounded.throwIfAborted(); channel = source()
      if (!current) throw new Error('Administrator no longer exists')
      admin = current
    } catch { throw new ChannelAdminRemovalWriteFailure(false) }
    try { await writeChannelAdminRemoval(this.writing(), metadata(authorization), uid, request, channel, admin, bounded) }
    catch (error) { throw error instanceof ChannelAdminRemovalWriteFailure ? error : new ChannelAdminRemovalWriteFailure(true) }
  }
  async setChannelAdminPermissions(uid: string, request: ChannelAdminPermissionsEdit, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, channel: FirestoreDocument, admin: FirestoreDocument
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); source()
      const current = await this.getDocument(`${documents}/channels/${request.channelId}/admins/${request.userId}`, bounded)
      bounded.throwIfAborted(); channel = source()
      if (!current) throw new Error('Administrator no longer exists')
      admin = current
    } catch { throw new ChannelAdminPermissionsWriteFailure(false) }
    try { await writeChannelAdminPermissions(this.writing(), metadata(authorization), uid, request, channel, admin, bounded) }
    catch (error) { throw error instanceof ChannelAdminPermissionsWriteFailure ? error : new ChannelAdminPermissionsWriteFailure(true) }
  }
  async setChannelTags(request: ChannelTagsEdit, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, doc: FirestoreDocument
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); doc = source()
    } catch { throw new ChannelTagsWriteFailure(false) }
    try { await writeChannelTags(this.writing(), metadata(authorization), request, doc, bounded) }
    catch (error) { throw error instanceof ChannelTagsWriteFailure ? error : new ChannelTagsWriteFailure(true) }
  }
  // #338 ② restore: a notify document made in part gets its missing parts (notifyRepairWrite); any failure leaves it for the next sign-in.
  async repairNotifyDocument(uid: string, signal: AbortSignal): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    const existing = await this.getDocument(notifyDocumentName(uid), bounded)
    if (!existing || existing.fields.version !== undefined) return
    const write = notifyRepairWrite(existing, await this.getDocument(`${documents}/users/${uid}`, bounded))
    if (write) await this.commitWrites([write], bounded)
  }
  async setReactionSettings(uid: string, patch: ReactionSettingsPatch, signal: AbortSignal): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted() }
    catch { throw new ReactionSettingsWriteFailure(false) }
    try { await writeReactionSettings(this.writing(), metadata(authorization), uid, patch, bounded, path => this.getDocument(path, bounded)) }
    catch (error) { throw error instanceof ReactionSettingsWriteFailure ? error : new ReactionSettingsWriteFailure(true) }
  }
  // #113 ②: as setReactionSettings, the invite notice's own field.
  async setContactJoinedMuted(uid: string, muted: boolean, signal: AbortSignal): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted() }
    catch { throw new ContactJoinedWriteFailure(false) }
    try { await writeContactJoined(this.writing(), metadata(authorization), uid, muted, bounded, path => this.getDocument(path, bounded)) }
    catch (error) { throw error instanceof ContactJoinedWriteFailure ? error : new ContactJoinedWriteFailure(true) }
  }
  async setChannelIntroduction(request: ChannelIntroductionEdit, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, doc: FirestoreDocument
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); doc = source()
    } catch { throw new ChannelIntroductionWriteFailure(false) }
    try { await writeChannelIntroduction(this.writing(), metadata(authorization), request, doc, bounded) }
    catch (error) { throw error instanceof ChannelIntroductionWriteFailure ? error : new ChannelIntroductionWriteFailure(true) }
  }
  async setSpaceNotePin(uid: string, request: NotePinRequest, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, doc: FirestoreDocument
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); doc = source()
    } catch { throw new NotePinFailure(false) }
    try { await writeSpaceNotePin(this.writing(), metadata(authorization), uid, request, doc, bounded) }
    catch (error) { throw error instanceof NotePinFailure ? error : new NotePinFailure(true) }
  }
  async setChannelPostLike(uid: string, request: ChannelPostLikeRequest, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, doc: FirestoreDocument
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); doc = source()
    } catch { throw new ChannelPostLikeFailure(false) }
    try { await writeChannelPostLike(this.writing(), metadata(authorization), uid, request, doc, bounded) }
    catch (error) { throw error instanceof ChannelPostLikeFailure ? error : new ChannelPostLikeFailure(true) }
  }
  async resolveChannelPostPin(uid: string, request: ChannelPostPinResolution, signal: AbortSignal, source: () => PinResolutionWriteSource): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, current: PinResolutionWriteSource
    try { bounded.throwIfAborted(); source(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); current = source() }
    catch { throw new ChannelPostPinResolutionFailure(false) }
    try { await writeChannelPostPinResolution(this.writing(), metadata(authorization), uid, request, current, bounded) }
    catch (error) { throw error instanceof ChannelPostPinResolutionFailure ? error : new ChannelPostPinResolutionFailure(true) }
  }
  async clearChannelPostExtraPin(uid: string, request: ChannelPostExtraPinRequest, signal: AbortSignal, source: () => ExtraPinWriteSource): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, current: ExtraPinWriteSource
    try { bounded.throwIfAborted(); source(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); current = source() }
    catch { throw new ChannelPostExtraPinFailure(false) }
    try { await writeChannelPostExtraPin(this.writing(), metadata(authorization), uid, request, current, bounded) }
    catch (error) { throw error instanceof ChannelPostExtraPinFailure ? error : new ChannelPostExtraPinFailure(true) }
  }
  async saveChannelPostPin(uid: string, request: ChannelPostPinEdit, signal: AbortSignal, source: () => ChannelPinWriteSource): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, current: ChannelPinWriteSource
    try { bounded.throwIfAborted(); source(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); current = source() }
    catch { throw new ChannelPostPinFailure(false) }
    try { await writeChannelPostPin(this.writing(), metadata(authorization), uid, request, current, bounded) }
    catch (error) { throw error instanceof ChannelPostPinFailure ? error : new ChannelPostPinFailure(true) }
  }
  async saveChannelPostText(uid: string, request: ChannelPostTextEdit, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, post: FirestoreDocument
    try { bounded.throwIfAborted(); source(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); post = source() }
    catch { throw new ChannelPostTextFailure(false) }
    try { await writeChannelPostText(this.writing(), metadata(authorization), uid, request, post, bounded) }
    catch (error) { throw error instanceof ChannelPostTextFailure ? error : new ChannelPostTextFailure(true) }
  }
  async setChannelPostVisibility(uid: string, request: PostVisibilityRequest, signal: AbortSignal, source: () => PostVisibilitySource): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, current: PostVisibilitySource
    try { bounded.throwIfAborted(); source(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); current = source() }
    catch { throw new ChannelPostVisibilityFailure(false) }
    try { await writeChannelPostVisibility(this.writing(), metadata(authorization), uid, request, current, bounded) }
    catch (error) { throw error instanceof ChannelPostVisibilityFailure ? error : new ChannelPostVisibilityFailure(true) }
  }
  async removeChannelPost(uid: string, request: PostRemovalTarget, signal: AbortSignal, source: () => PostRemovalSource): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, current: PostRemovalSource
    try { bounded.throwIfAborted(); source(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); current = source() }
    catch { throw new ChannelPostRemovalFailure(false) }
    try { await writeChannelPostRemoval(this.writing(), metadata(authorization), uid, request, current, bounded) }
    catch (error) { throw error instanceof ChannelPostRemovalFailure ? error : new ChannelPostRemovalFailure(true) }
  }
  async publishVideoStory(uid: string, request: StoryVideoPublicationCommitRequest, signal: AbortSignal, validate: () => void): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch { throw new StoryVideoPublicationFailure(false) }
    try { await writeStoryVideoPublication(this.writing(), metadata(authorization), uid, request, bounded) }
    catch (error) { throw error instanceof StoryVideoPublicationFailure ? error : new StoryVideoPublicationFailure(true) }
  }
  async publishStory(uid: string, request: StoryPublicationCommitRequest, signal: AbortSignal, validate: () => void): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch { throw new StoryPublicationFailure(false) }
    try { await writeStoryPublication(this.writing(), metadata(authorization), uid, request, bounded) }
    catch (error) { throw error instanceof StoryPublicationFailure ? error : new StoryPublicationFailure(true) }
  }
  async saveStoryCaption(uid: string, request: StoryCaptionSaveRequest, signal: AbortSignal, validate: () => void): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try {
      bounded.throwIfAborted(); validate()
      const doc = await this.getDocument(`${documents}/users/${uid}/${ownStoryCollections[request.privacy]}/${request.storyId}`, bounded, validate)
      bounded.throwIfAborted(); validate()
      if (!doc || request.ownerId !== uid) throw new Error('Current own story missing')
      const current = ownStoryFromDocument(doc, uid, request.privacy), expiresAt = positionMilliseconds(current.expires)
      if (current.version !== request.draft.baseVersion || current.caption !== request.draft.baseCaption || expiresAt <= serverNow()) throw new Error('Story changed or expired')
      authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate()
      if (expiresAt <= serverNow()) throw new Error('Story expired before commit')
    } catch { throw new StoryCaptionSaveFailure(false) }
    try { await writeStoryCaptionSave(this.writing(), metadata(authorization), uid, request, bounded) }
    catch (error) { throw error instanceof StoryCaptionSaveFailure ? error : new StoryCaptionSaveFailure(true) }
  }
  async saveSpaceNoteText(uid: string, request: NoteTextSaveRequest, signal: AbortSignal, validate: () => void): Promise<string> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch { throw new NoteTextSaveFailure('not-sent') }
    try { return await writeNoteTextSave(this.writing(), metadata(authorization), uid, request, bounded) }
    catch (error) { throw error instanceof NoteTextSaveFailure ? error : new NoteTextSaveFailure('unknown') }
  }
  async changeCloseFriend(uid: string, request: CloseFriendChangeRequest, signal: AbortSignal, validate: () => void): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch { throw new CloseFriendChangeFailure(false) }
    try { await writeCloseFriendChange(this.writing(), metadata(authorization), uid, request, bounded) }
    catch (error) { throw error instanceof CloseFriendChangeFailure ? error : new CloseFriendChangeFailure(true) }
  }
  // users/{uid}/stickerSets/{setId}: install or remove a sticker set for this account.
  async installStickerPack(uid: string, pack: StickerPack, signal: AbortSignal, validate: () => void): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch { throw new StickerPackInstallFailure(false) }
    try { await writeStickerPackInstall(this.writing(), metadata(authorization), uid, pack, bounded, validate) }
    catch (error) { throw error instanceof StickerPackInstallFailure ? error : new StickerPackInstallFailure(true) }
  }
  async uninstallStickerPack(uid: string, setId: string, signal: AbortSignal, validate: () => void): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch { throw new StickerPackInstallFailure(false) }
    try { await writeStickerPackUninstall(this.writing(), metadata(authorization), uid, setId, bounded, validate) }
    catch (error) { throw error instanceof StickerPackInstallFailure ? error : new StickerPackInstallFailure(true) }
  }
  // users/{uid}/settings/dialog_{chatId}: this account's chat mute/archive, read by the push functions.
  // backlog #255 · #338 ①: a secret chat's document — an earlier version's archive mark taken off; its mute stays (secretDialogForgetWrite).
  async forgetSecretDialogArchive(uid: string, chatId: string, signal: AbortSignal): Promise<void> {
    await this.commitWrites([secretDialogForgetWrite(uid, chatId)], signal)
  }
  async writeDialogPreference(uid: string, request: DialogPreferenceWrite, signal: AbortSignal, validate: () => void): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch { throw new DialogPreferenceWriteFailure(false) }
    try { await writeDialogPreference(this.writing(), metadata(authorization), uid, request, bounded, validate) }
    catch (error) { throw error instanceof DialogPreferenceWriteFailure ? error : new DialogPreferenceWriteFailure(true) }
  }
  // B530: users/{uid}/composerDrafts/{chatId}, the account's cloud copy of a chat's unsent text ('' deletes it).
  async writeComposerDraft(uid: string, chatId: string, text: string, signal: AbortSignal, validate: () => void, replyTo: string | null = null): Promise<CommitTime> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch { throw new ComposerDraftWriteFailure(true) }
    try { return await writeComposerDraft(this.writing(), metadata(authorization), uid, chatId, text, bounded, validate, replyTo) }
    catch (error) { throw error instanceof ComposerDraftWriteFailure ? error : new ComposerDraftWriteFailure(true) }
  }
  async changeStoryHiddenAudience(uid: string, request: StoryHiddenChangeRequest, signal: AbortSignal, validate: () => void): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, current: FirestoreDocument
    try {
      bounded.throwIfAborted(); validate()
      const doc = await this.getDocument(`${documents}/users/${uid}/${ownStoryCollections[request.privacy]}/${request.storyId}`, bounded, validate)
      bounded.throwIfAborted(); validate()
      if (!doc) throw new Error('Source story missing')
      current = doc; authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate()
    } catch { throw new StoryHiddenChangeFailure(false) }
    try { await writeStoryHiddenChange(this.writing(), metadata(authorization), uid, request, current, bounded) }
    catch (error) { throw error instanceof StoryHiddenChangeFailure ? error : new StoryHiddenChangeFailure(true) }
  }
  async moveStoryPrivacy(uid: string, request: StoryPrivacyMoveRequest, signal: AbortSignal, validate: () => void): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, current: FirestoreDocument
    try {
      bounded.throwIfAborted(); validate()
      const doc = await this.getDocument(`${documents}/users/${uid}/${ownStoryCollections[request.privacy]}/${request.storyId}`, bounded, validate)
      bounded.throwIfAborted(); validate()
      if (!doc) throw new Error('Source story missing')
      current = doc; authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate()
    } catch { throw new StoryPrivacyMoveFailure(false) }
    try { await writeStoryPrivacyMove(this.writing(), metadata(authorization), uid, request, current, bounded) }
    catch (error) { throw error instanceof StoryPrivacyMoveFailure ? error : new StoryPrivacyMoveFailure(true) }
  }
  async removeStory(uid: string, request: StoryRemovalRequest, signal: AbortSignal, validate: () => void): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch { throw new StoryRemovalFailure(false) }
    try { await writeStoryRemoval(this.writing(), metadata(authorization), uid, request, bounded) }
    catch (error) { throw error instanceof StoryRemovalFailure ? error : new StoryRemovalFailure(true) }
  }
  async createSpaceNote(uid: string, request: NoteCreationRequest, signal: AbortSignal, validate: () => void): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch { throw new NoteCreationFailure('not-sent') }
    try { await writeNoteCreation(this.writing(), metadata(authorization), uid, request, bounded) }
    catch (error) { throw error instanceof NoteCreationFailure ? error : new NoteCreationFailure('unknown') }
  }
  async createChannel(uid: string, request: ChannelCreationRequest, signal: AbortSignal, validate: () => void): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch { throw new ChannelCreationFailure(false) }
    try { await writeChannelCreation(this.writing(), metadata(authorization), uid, request, bounded) }
    catch (error) { throw error instanceof ChannelCreationFailure ? error : new ChannelCreationFailure(true) }
  }
  async createChannelPost(uid: string, request: PostCreationRequest, signal: AbortSignal, source: () => PostCreationSource): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, current: PostCreationSource
    // Nothing has left yet: a channel that no longer allows the post refuses it, anything else (the connection, the
    // account's proof) only holds it back.
    try { bounded.throwIfAborted(); source(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); current = source() }
    catch (error) { throw error instanceof ChannelPostCreationFailure ? error : new ChannelPostCreationFailure('not-sent') }
    try { await writeChannelPostCreation(this.writing(), metadata(authorization), uid, request, current, bounded) }
    catch (error) { throw error instanceof ChannelPostCreationFailure ? error : new ChannelPostCreationFailure('unknown') }
  }
  async createChannelComment(uid: string, request: CommentCreationRequest, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, post: FirestoreDocument
    // Nothing has left yet: a post that no longer takes the comment refuses it, anything else only holds it back.
    try { bounded.throwIfAborted(); source(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); post = source() }
    catch (error) { throw error instanceof ChannelCommentCreationFailure ? error : new ChannelCommentCreationFailure('not-sent') }
    // #564: in a channel that does not name me I comment as the channel, by its name and photo as they are now (firestore.rules commentNameOk).
    if (this.own && this.own.inChannel(request.channelId) !== uid) {
      try { await this.getDocument(`${documents}/channels/${request.channelId}`, bounded) } catch { throw new ChannelCommentCreationFailure('not-sent') }
      const card = this.own.card(request.channelId)
      if (card) request = { ...request, authorName: card.name, authorPhotoURL: card.photoURL || null }
    }
    try { await writeChannelCommentCreation(this.writing(), metadata(authorization), uid, request, post, bounded) }
    catch (error) { throw error instanceof ChannelCommentCreationFailure ? error : new ChannelCommentCreationFailure('unknown') }
  }
  async removeChannelComment(uid: string, request: ChannelCommentRemoval, signal: AbortSignal, source: () => CommentRemovalSource): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, doc: CommentRemovalSource
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); doc = source()
    } catch { throw new ChannelCommentRemovalFailure(false) }
    try { await writeChannelCommentRemoval(this.writing(), metadata(authorization), uid, request, doc, bounded) }
    catch (error) { throw error instanceof ChannelCommentRemovalFailure ? error : new ChannelCommentRemovalFailure(true) }
  }
  async setGroupAnnouncement(request: GroupAnnouncementEdit, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, doc: FirestoreDocument
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); doc = source()
    } catch { throw new GroupAnnouncementWriteFailure(false) }
    try { await writeGroupAnnouncement(this.writing(), metadata(authorization), request, doc, bounded) }
    catch (error) { throw error instanceof GroupAnnouncementWriteFailure ? error : new GroupAnnouncementWriteFailure(true) }
  }
  async setMemberRights(request: MemberRightsEdit, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, doc: FirestoreDocument
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); doc = source()
    } catch { throw new MemberRightsWriteFailure(false) }
    try { await writeMemberRights(this.writing(), metadata(authorization), request, doc, bounded) }
    catch (error) { throw error instanceof MemberRightsWriteFailure ? error : new MemberRightsWriteFailure(true) }
  }
  async setGroupName(request: GroupNameEdit, signal: AbortSignal, source: () => FirestoreDocument): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, doc: FirestoreDocument
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); doc = source()
    } catch { throw new GroupNameWriteFailure(false) }
    try { await writeGroupName(this.writing(), metadata(authorization), request, doc, bounded) }
    catch (error) { throw error instanceof GroupNameWriteFailure ? error : new GroupNameWriteFailure(true) }
  }
  async setDialogPin(uid: string, request: DialogPinRequest, rank: number, signal: AbortSignal, source: () => FirestoreDocument | undefined): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, doc: FirestoreDocument | undefined
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); doc = source()
    } catch { throw new DialogPinWriteFailure(false) }
    try { await writeDialogPin(this.writing(), metadata(authorization), uid, request, rank, doc, bounded) }
    catch (error) { throw error instanceof DialogPinWriteFailure ? error : new DialogPinWriteFailure(true) }
  }
  async setDialogPinOrder(uid: string, request: DialogPinOrderRequest, signal: AbortSignal, source: () => FirestoreDocument[]): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    let authorization: ReadAuthorization, docs: FirestoreDocument[]
    try {
      bounded.throwIfAborted(); source()
      authorization = await this.auth.authorize(bounded, false)
      bounded.throwIfAborted(); docs = source()
    } catch { throw new DialogPinWriteFailure(false) }
    try { await writeDialogPinOrder(this.writing(), metadata(authorization), uid, request, docs, bounded) }
    catch (error) { throw error instanceof DialogPinWriteFailure ? error : new DialogPinWriteFailure(true) }
  }
  async addParticipantContact(uid: string, chatId: string, peerUid: string, signal: AbortSignal, resolve: (doc?: FirestoreDocument) => ContactCreateFields): Promise<'added' | 'exists'> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(60000)])
    bounded.throwIfAborted(); resolve()
    const authorization = await this.auth.authorize(bounded, false)
    bounded.throwIfAborted(); resolve()
    return createParticipantContact(this.writing(), metadata(authorization), uid, chatId, peerUid, bounded, resolve)
  }
  async addContact(uid: string, peer: PublicContact, signal: AbortSignal): Promise<'added' | 'exists'> {
    const bounded = this.bounded(signal)
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted() }
    catch { throw new ContactWriteFailure(false) }
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (result?: 'added' | 'exists', error?: ContactWriteFailure): void => {
        if (settled) return
        settled = true; bounded.removeEventListener('abort', cancel)
        if (error) reject(error); else resolve(result!)
      }
      const cancel = (): void => { call.cancel(); finish(undefined, new ContactWriteFailure(true)) }
      const call = this.writing().commit({ database, writes: [{
        update: { name: `${documents}/users/${uid}/contacts/${peer.uid}`, fields: {
          userId: { stringValue: peer.userId }, displayName: { stringValue: peer.displayName }, photoURL: { stringValue: peer.photoURL }
        } }, updateTransforms: [{ fieldPath: 'addedAt', setToServerValue: 'REQUEST_TIME' }], currentDocument: { exists: false }
      }] }, metadata(authorization), { deadline: new Date(Date.now() + 30000) }, (error, response) => {
        if (error?.code === status.ALREADY_EXISTS) { finish('exists'); return }
        if (error) {
          finish(undefined, new ContactWriteFailure(![status.PERMISSION_DENIED, status.UNAUTHENTICATED, status.FAILED_PRECONDITION, status.INVALID_ARGUMENT].includes(error.code))); return
        }
        try {
          if (!Array.isArray(response.writeResults) || response.writeResults.length !== 1 || !response.commitTime) throw new Error('Invalid commit')
          timestamp(response.commitTime, ''); finish('added')
        } catch { finish(undefined, new ContactWriteFailure(true)) }
      })
      bounded.addEventListener('abort', cancel, { once: true }); if (bounded.aborted) cancel()
    })
  }
  // users/{uid}/channelReadMarks/{channelId}, as iOS MorseChannelPostReadMarks sets it: the furthest post read in the
  // channel, at the post's own createdAt. firestore.rules lets it move forward only.
  async writeChannelReadMark(uid: string, channelId: string, position: MessagePosition, postId: string, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/users/${uid}/channelReadMarks/${channelId}`, fields: {
      channelId: { stringValue: channelId }, maxReadCreatedAt: positionValue(position), maxReadPostId: { stringValue: postId }
    } }, updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }] }], signal)
  }
  // users/{uid}/blocked/{peer}: the same document the iOS app writes when blocking.
  // A11 §3: the name and note this account saved for a person, at users/{uid}/contactNames/{peer}, readable only by the
  // account itself. Both empty takes the document away.
  // B52 (Telegram R-64, the «unknown person» bar's close): users/{uid}/settings/peerBar_{peer} {hidden: true, at}, the
  // account's own setting, so every device of it stops offering the bar for this person.
  async hidePeerBar(uid: string, peer: string, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/users/${uid}/settings/peerBar_${peer}`, fields: { hidden: { booleanValue: true } } },
      updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }], signal)
  }
  async setContactName(uid: string, peer: string, value: { name: string; note: string; operationId: string }, signal: AbortSignal): Promise<void> {
    const name = `${documents}/users/${uid}/contactNames/${peer}`
    if (!value.name && !value.note) { await this.commitWrites([{ delete: name }], signal); return }
    await this.commitWrites([{ update: { name, fields: { name: { stringValue: value.name }, note: { stringValue: value.note }, clientOperationId: { stringValue: value.operationId } } },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }] }], signal)
  }
  async setBlockedUser(uid: string, peer: { uid: string; userId: string; displayName: string }, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/users/${uid}/blocked/${peer.uid}`, fields: {
      userId: { stringValue: peer.userId }, displayName: { stringValue: peer.displayName }, photoURL: { stringValue: '' }
    } }, updateTransforms: [{ fieldPath: 'blockedAt', setToServerValue: 'REQUEST_TIME' }] }], signal)
  }
  async deleteBlockedUser(uid: string, peerUid: string, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ delete: `${documents}/users/${uid}/blocked/${peerUid}` }], signal)
  }
  // #626: a channel takes no more inquiries from a person, or takes them again (its owner writes it; the same again is taken: a write whose answer was lost).
  async setInquiryBan(channelId: string, uid: string, on: boolean, signal: AbortSignal): Promise<void> {
    const name = inquiryBanPath(channelId, uid)
    await this.commitWrites([on ? { update: { name, fields: { uid: { stringValue: uid } } }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] } : { delete: name }], signal)
  }
  // #1214: channelInvites/{code}, as iOS ChannelService.createInvite; the rules take one from the channel's owner alone.
  async createChannelInvite(uid: string, channelId: string, code: string, asksOwner: boolean, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/channelInvites/${code}`, fields: { channelId: { stringValue: channelId }, creatorId: { stringValue: uid },
      usedCount: { integerValue: '0' }, isActive: { booleanValue: true }, requiresApproval: { booleanValue: asksOwner } } },
    updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }], currentDocument: { exists: false } }], signal)
  }
  // reports/{auto-id} with addDocument's 20-character id.
  async createReport(id: string, fields: Record<string, WireObject>, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/reports/${id}`, fields }, currentDocument: { exists: false } }], signal)
  }
  // users/{uid}/private/chatSettings: settings only the account itself may read or write (firestore.rules,
  // match /private/{privateDocId}). iOS keeps the new-chat auto-delete default here (MorseAccountAutoDeleteDefault),
  // where Telegram keeps its own default TTL on the account (messages.setDefaultHistoryTTL).
  async setAccountDefaultAutoDelete(uid: string, seconds: number, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/users/${uid}/private/chatSettings`,
      fields: { defaultAutoDeleteSeconds: { integerValue: String(seconds) } } },
      updateMask: { fieldPaths: ['defaultAutoDeleteSeconds'] } }], signal)
  }
  // #451: one hidden channel post in that same document, its own path only (hidden-post-write.ts).
  async changeHiddenPost(uid: string, change: HiddenPostChange, signal: AbortSignal): Promise<void> { await this.commitWrites([hidePostWrite(uid, change)], signal) }
  // D12 (contracts/quick-reaction.md): the account's quick reaction, the one field; null takes the field away (#925).
  async setAccountQuickReaction(uid: string, emoji: string | null, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/users/${uid}/private/chatSettings`,
      fields: emoji === null ? {} : { quickReaction: { stringValue: emoji } } },
      updateMask: { fieldPaths: ['quickReaction'] } }], signal)
  }
  // updateData on the account's own user document (the named fields only).
  async updateUserFields(uid: string, fields: Record<string, WireObject>, mask: string[], signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/users/${uid}`, fields }, updateMask: { fieldPaths: mask }, currentDocument: { exists: true } }], signal)
  }
  // updateData on the room document: the named fields only, and the document must exist. A field in the mask but
  // not in `fields` is deleted, as FieldValue.delete() does.
  async updateChatFields(chatId: string, fields: Record<string, WireObject>, mask: string[], signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/chats/${chatId}`, fields }, updateMask: { fieldPaths: mask }, currentDocument: { exists: true } }], signal)
  }
  // iOS ChatRoomView.updateTypingStateIfNeeded (886b1f49): the typing signal only updates the watcher document the
  // open room holds (accounts/room-presence.ts) and never creates one. A signal that finds none — the room was left,
  // its document deleted — is the expected answer, not a failure, as Telegram's setTyping is a one-shot request.
  async setChatWatcherTyping(chatId: string, uid: string, typing: boolean, signal: AbortSignal): Promise<void> {
    try {
      await this.commitWrites([{ update: { name: `${documents}/chats/${chatId}/watchers/${uid}`, fields: { uid: { stringValue: uid }, typing: { booleanValue: typing } } },
        updateMask: { fieldPaths: ['uid', 'typing'] }, currentDocument: { exists: true },
        updateTransforms: [{ fieldPath: 'enteredAt', setToServerValue: 'REQUEST_TIME' }, { fieldPath: 'typingAt', setToServerValue: 'REQUEST_TIME' }] }], signal)
    } catch (error) {
      if (error instanceof DocumentWriteFailure && error.code === status.NOT_FOUND) return
      throw error
    }
  }
  // AppState.commitActiveChatPresenceWritesIfNeeded / refreshActiveChatPresence: setData(merge) of uid and enteredAt.
  async enterChatWatcher(chatId: string, uid: string, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/chats/${chatId}/watchers/${uid}`, fields: { uid: { stringValue: uid } } },
      updateMask: { fieldPaths: ['uid'] }, updateTransforms: [{ fieldPath: 'enteredAt', setToServerValue: 'REQUEST_TIME' }] }], signal)
  }
  // #569: writing in a room this account is not marked in (its last seen is hidden from someone there): the writing alone, taken
  // back when it stops — no enteredAt, which is what the other apps read as «in this room».
  async setTypingUnmarked(chatId: string, uid: string, typing: boolean, signal: AbortSignal): Promise<void> {
    const name = `${documents}/chats/${chatId}/watchers/${uid}`
    await this.commitWrites([typing ? { update: { name, fields: { uid: { stringValue: uid }, typing: { booleanValue: true } } }, updateMask: { fieldPaths: ['uid', 'typing'] },
      updateTransforms: [{ fieldPath: 'typingAt', setToServerValue: 'REQUEST_TIME' }] } : { delete: name }], signal)
  }
  // AppState.setActiveChat(nil): the room was left.
  async leaveChatWatcher(chatId: string, uid: string, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ delete: `${documents}/chats/${chatId}/watchers/${uid}` }], signal)
  }
  async saveChatFolder(uid: string, folderId: string, fields: Record<string, WireObject>, mask: string[] | null, signal: AbortSignal): Promise<void> {
    const update = { name: `${documents}/users/${uid}/folders/${folderId}`, fields }
    await this.commitWrites([mask ? { update, updateMask: { fieldPaths: mask }, currentDocument: { exists: true } } : { update }], signal)
  }
  // stickerSets/{setId} and stickerIndex/{sha256} as the set's creator writes them (iOS MorseStickerSetStore).
  async commitStickerPackWrites(writes: WireObject[], signal: AbortSignal): Promise<void> {
    await this.commitWrites(writes, signal)
  }
  // channels/{channelId}/stories as StoryService writes them: the owner's new story (created once), a viewer's own
  // receipt and reaction, which storyViewerMutation allows.
  async createChannelStory(channelId: string, storyId: string, fields: Record<string, WireObject>, signal: AbortSignal): Promise<void> {
    await this.commitWrites([channelStoryCreateWrite(channelId, storyId, fields)], signal)
  }
  // B408 S2: a view record, a reaction or a read mark (story-views.ts), each its own commit.
  async commitStoryWrite(write: WireObject, signal: AbortSignal): Promise<void> { await this.commitWrites([write], signal) }
  async commitNoteWrites(writes: WireObject[], signal: AbortSignal): Promise<void> { await this.commitWrites(writes, signal) }
  async deleteChannelStory(channelId: string, storyId: string, signal: AbortSignal): Promise<void> {
    await this.commitWrites([channelStoryDeleteWrite(channelId, storyId)], signal)
  }
  async deleteChatFolder(uid: string, folderId: string, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ delete: `${documents}/users/${uid}/folders/${folderId}` }], signal)
  }
  async reorderChatFolders(uid: string, folderIds: string[], signal: AbortSignal): Promise<void> {
    await this.commitWrites(folderIds.map((id, index) => ({ update: { name: `${documents}/users/${uid}/folders/${id}`, fields: { order: { integerValue: String(index) } } },
      updateMask: { fieldPaths: ['order'] }, currentDocument: { exists: true } })), signal)
  }
  // AppState.updateChatAutoDeletePolicy: the policy fields and the actor in one update of an existing chat.
  async setChatAutoDelete(uid: string, chatId: string, seconds: number, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/chats/${chatId}`, fields: {
      autoDeleteSeconds: { integerValue: String(seconds) }, autoDeleteMyOnly: { booleanValue: false }, autoDeleteLastSetByUid: { stringValue: uid }
    } }, updateMask: { fieldPaths: ['autoDeleteSeconds', 'autoDeleteMyOnly', 'autoDeleteLastSetByUid'] }, currentDocument: { exists: true } }], signal)
  }
  // MorseDeferredOutgoingRequest.payload: a queue document the server sends at its time or when the peer comes online.
  async createDeferredMessage(collection: 'scheduledMessages' | 'pendingOnlineMessages', messageId: string, fields: Record<string, WireObject>, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/${collection}/${messageId}`, fields }, currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] }], signal)
  }
  // ChatRoomView.cancelPendingScheduledMessages: the sender deletes a queued document.
  // Telegram's "Delete chat" for everyone: the room document goes, which the rules allow a
  // participant of a 1:1 or memo chat and a group's own creator (firestore.rules chats delete).
  async deleteChatDocument(chatId: string, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ delete: `${documents}/chats/${chatId}`, currentDocument: { exists: true } }], signal)
  }
  async deleteDeferredMessage(collection: 'scheduledMessages' | 'pendingOnlineMessages', messageId: string, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ delete: `${documents}/${collection}/${messageId}`, currentDocument: { exists: true } }], signal)
  }
  // AppState.pinMessageForAll / unpinMessageForAll: arrayUnion / arrayRemove on the chat document.
  async setPinnedForAll(chatId: string, messageId: string, pinned: boolean, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/chats/${chatId}`, fields: {} }, updateMask: { fieldPaths: [] },
      updateTransforms: [{ fieldPath: 'pinnedForAllMessageIds', [pinned ? 'appendMissingElements' : 'removeAllFromArray']: { values: [{ stringValue: messageId }] } }],
      currentDocument: { exists: true } }], signal)
  }
  // ChannelInquiryService.createInquiry: the subscriber creates the room once.
  async createChannelInquiry(inquiryId: string, fields: Record<string, WireObject>, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/channelInquiries/${inquiryId}`, fields }, currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] }], signal)
  }
  // «모두에게 고정» in an inquiry room: channelInquiries/{id}.pinnedForAllMessageIds, the field a chat keeps,
  // written by either participant (firestore.rules allows a participant every field the server does not own).
  async setInquiryPinnedForAll(inquiryId: string, messageId: string, pinned: boolean, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/channelInquiries/${inquiryId}`, fields: {} }, updateMask: { fieldPaths: [] },
      updateTransforms: [{ fieldPath: 'pinnedForAllMessageIds', [pinned ? 'appendMissingElements' : 'removeAllFromArray']: { values: [{ stringValue: messageId }] } }],
      currentDocument: { exists: true } }], signal)
  }
  // The room's auto-delete policy, as a chat's (AppState.updateChatAutoDeletePolicy). firestore.rules
  // autoDeletePolicyActorOk: a change of the policy must name its actor, or the write is refused.
  async setInquiryAutoDelete(uid: string, inquiryId: string, seconds: number, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/channelInquiries/${inquiryId}`, fields: {
      autoDeleteSeconds: { integerValue: String(seconds) }, autoDeleteMyOnly: { booleanValue: false }, autoDeleteLastSetByUid: { stringValue: uid }
    } }, updateMask: { fieldPaths: ['autoDeleteSeconds', 'autoDeleteMyOnly', 'autoDeleteLastSetByUid'] }, currentDocument: { exists: true } }], signal)
  }
  // ChannelInquiryService.editMessage / deleteMessage on an existing message.
  // `held` (#626): one the server keeps for this account alone, where it is kept.
  async editInquiryMessage(inquiryId: string, messageId: string, text: string, signal: AbortSignal, held = false): Promise<void> {
    await this.commitWrites([{ update: { name: `${documents}/channelInquiries/${inquiryId}/${held ? 'senderOnly' : 'messages'}/${messageId}`, fields: { text: { stringValue: text }, isEdited: { booleanValue: true } } },
      updateMask: { fieldPaths: ['text', 'isEdited'] }, currentDocument: { exists: true } }], signal)
  }
  // The room itself. Both sides may remove it (firestore.rules channelInquiries delete), and it is one
  // document, so it goes for the other person too. #867: only as it was read; a message sent since has changed it.
  async deleteInquiryRoom(inquiryId: string, updateTime: WireObject, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ delete: `${documents}/channelInquiries/${inquiryId}`, currentDocument: { updateTime } }], signal)
  }
  async deleteInquiryMessage(inquiryId: string, messageId: string, signal: AbortSignal): Promise<void> {
    await this.commitWrites([{ delete: `${documents}/channelInquiries/${inquiryId}/messages/${messageId}`, currentDocument: { exists: true } }], signal)
  }
  private async commitWrites(writes: WireObject[], signal: AbortSignal): Promise<void> {
    const bounded = this.bounded(signal)
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted() }
    catch { throw new DocumentWriteFailure(false) }
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: DocumentWriteFailure): void => {
        if (settled) return
        settled = true; bounded.removeEventListener('abort', cancel)
        if (error) reject(error); else resolve()
      }
      const cancel = (): void => { call.cancel(); finish(new DocumentWriteFailure(true)) }
      const call = this.writing().commit({ database, writes }, metadata(authorization), { deadline: new Date(Date.now() + 30000) }, (error, response) => {
        if (error) {
          const definite = [status.PERMISSION_DENIED, status.UNAUTHENTICATED, status.FAILED_PRECONDITION, status.NOT_FOUND, status.INVALID_ARGUMENT].includes(error.code)
          finish(new DocumentWriteFailure(!definite, error.code, writeDetail(error))); return
        }
        try {
          if (!Array.isArray(response.writeResults) || response.writeResults.length !== writes.length || !response.commitTime) throw new Error('Invalid commit')
          timestamp(response.commitTime, ''); finish()
        } catch { finish(new DocumentWriteFailure(true)) }
      })
      bounded.addEventListener('abort', cancel, { once: true }); if (bounded.aborted) cancel()
    })
  }
  async saveBio(uid: string, doc: FirestoreDocument, bio: string, signal: AbortSignal, sending: () => void = () => {}): Promise<void> {
    if (!doc.updateTime || doc.name !== `${documents}/users/${uid}`) throw new ProfileWriteFailure(false)
    const bounded = this.bounded(signal)
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted() }
    catch { throw new ProfileWriteFailure(false) }
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: Error): void => {
        if (settled) return
        settled = true; bounded.removeEventListener('abort', cancel)
        if (error) reject(error); else resolve()
      }
      const cancel = (): void => { call.cancel(); finish(new ProfileWriteFailure(true)) }
      sending()
      const call = this.writing().commit({ database, writes: [{
        update: { name: doc.name, fields: { bio: { stringValue: bio } } },
        updateMask: { fieldPaths: ['bio'] }, currentDocument: { updateTime: doc.updateTime }
      }] }, metadata(authorization), { deadline: new Date(Date.now() + 30000) }, (error, response) => {
        if (error) {
          const definite = [status.PERMISSION_DENIED, status.UNAUTHENTICATED, status.FAILED_PRECONDITION, status.NOT_FOUND, status.INVALID_ARGUMENT].includes(error.code)
          finish(new ProfileWriteFailure(!definite)); return
        }
        try {
          if (!Array.isArray(response.writeResults) || response.writeResults.length !== 1 || !response.commitTime) throw new Error('Invalid commit')
          timestamp(response.commitTime, ''); finish()
        } catch { finish(new ProfileWriteFailure(true)) }
      })
      bounded.addEventListener('abort', cancel, { once: true })
      if (bounded.aborted) cancel()
    })
  }
  async saveProfileDisplay(uid: string, change: ProfileDisplayEdit, signal: AbortSignal, validate: () => void, beforeCommit?: () => Promise<void>): Promise<void> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(90000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch { throw new ProfileDisplayWriteFailure(false, tr('현재 계정과 프로필을 확인하지 못했습니다. 프로필 표시 정보는 변경하지 않았습니다.')) }
    return writeProfileDisplay(this.writing(), metadata(authorization), uid, change, bounded, validate, beforeCommit)
  }
  async deleteContact(uid: string, peerUid: string, doc: FirestoreDocument, signal: AbortSignal, validate: () => void = () => {}): Promise<void> {
    if (!doc.updateTime || doc.name !== `${documents}/users/${uid}/contacts/${peerUid}` || uid === peerUid) throw new ContactWriteFailure(false)
    const bounded = this.bounded(signal)
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch { throw new ContactWriteFailure(false) }
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: ContactWriteFailure): void => {
        if (settled) return
        settled = true; bounded.removeEventListener('abort', cancel)
        if (error) reject(error); else resolve()
      }
      const cancel = (): void => { call.cancel(); finish(new ContactWriteFailure(true)) }
      const call = this.writing().commit({ database, writes: [{ delete: doc.name, currentDocument: { updateTime: doc.updateTime } }] },
        metadata(authorization), { deadline: new Date(Date.now() + 30000) }, (error, response) => {
          if (error) {
            const definite = [status.PERMISSION_DENIED, status.UNAUTHENTICATED, status.FAILED_PRECONDITION, status.NOT_FOUND, status.INVALID_ARGUMENT].includes(error.code)
            finish(new ContactWriteFailure(!definite)); return
          }
          try {
            if (!Array.isArray(response.writeResults) || response.writeResults.length !== 1 || !response.commitTime) throw new Error('Invalid contact delete commit')
            timestamp(response.commitTime, ''); finish()
          } catch { finish(new ContactWriteFailure(true)) }
        })
      bounded.addEventListener('abort', cancel, { once: true }); if (bounded.aborted) cancel()
    })
  }
  async editText(doc: FirestoreDocument, text: string, signal: AbortSignal): Promise<void> {
    if (!doc.updateTime) throw new MessageMutationFailure(tr('메시지 버전을 확인하지 못했습니다.'), true)
    await this.commitMessage([{ update: { name: doc.name, fields: { text: { stringValue: text }, isEdited: { booleanValue: true } } },
      // Its time says that these are the newer words, also over ones kept for this account alone (#906).
      updateMask: { fieldPaths: ['text', 'isEdited'] }, updateTransforms: [{ fieldPath: 'editedAt', setToServerValue: 'REQUEST_TIME' }], currentDocument: { updateTime: doc.updateTime } }], signal)
  }
  private revoker(chatId: string, doc: FirestoreDocument, uid: string): string { return this.own?.revoker(chatId, stringField(doc.fields, 'senderId', 160)) ?? uid }
  async deleteMessage(doc: FirestoreDocument, chatId: string, messageId: string, uid: string, signal: AbortSignal): Promise<void> {
    if (!doc.updateTime || doc.name !== `${documents}/chats/${chatId}/messages/${messageId}`) throw new MessageMutationFailure(tr('메시지 버전을 확인하지 못했습니다.'), true)
    await this.commitMessage([
      { update: { name: `${documents}/chats/${chatId}/revokedForAll/${messageId}`, fields: {
        messageId: { stringValue: messageId }, deletedBy: { stringValue: this.revoker(chatId, doc, uid) } } },
        updateTransforms: [{ fieldPath: 'deletedAt', setToServerValue: 'REQUEST_TIME' }], currentDocument: { exists: false } },
      { delete: doc.name, currentDocument: { updateTime: doc.updateTime } },
    ], signal)
  }
  // #551: revoking a cancelled send — the revokedForAll marker, made only if absent (by which the socket server refuses a
  // late send), with the message's delete in the same commit when the server already holds it.
  async revokeSend(chatId: string, messageId: string, uid: string, message: FirestoreDocument | null, signal: AbortSignal): Promise<void> {
    if (message && (!message.updateTime || message.name !== `${documents}/chats/${chatId}/messages/${messageId}`)) throw new MessageMutationFailure(tr('메시지 버전을 확인하지 못했습니다.'), true)
    await this.commitMessage([
      { update: { name: `${documents}/chats/${chatId}/revokedForAll/${messageId}`, fields: {
        messageId: { stringValue: messageId }, deletedBy: { stringValue: uid } } },
        updateTransforms: [{ fieldPath: 'deletedAt', setToServerValue: 'REQUEST_TIME' }], currentDocument: { exists: false } },
      ...(message ? [{ delete: message.name, currentDocument: { updateTime: message.updateTime } }] : []),
    ], signal)
  }
  // #906: a message the server keeps for this account alone (held-messages.ts), taken away — one delete, for this account and for everyone alike: nobody
  // else had it, so nothing is left of it in the room. One that is gone already is no failure.
  async deleteHeld(chatId: string, messageId: string, signal: AbortSignal): Promise<void> {
    const inquiryId = inquiryOfQueueChatId(chatId), room = inquiryId ? `channelInquiries/${inquiryId}` : `chats/${identifier(chatId)}` // #626
    await this.commitMessage([{ delete: `${documents}/${room}/senderOnly/${identifier(messageId)}` }], signal)
  }
  // Several messages of one room in one commit, each as deleteMessage writes it. `tombstone` false only takes away
  // a message whose revokedForAll record is already there.
  async deleteMessages(chatId: string, docs: FirestoreDocument[], uid: string, tombstone: boolean, signal: AbortSignal): Promise<void> {
    const prefix = `${documents}/chats/${chatId}/messages/`
    if (!docs.length || docs.some(doc => !doc.updateTime || !doc.name.startsWith(prefix) || doc.name.slice(prefix.length).includes('/'))) throw new MessageMutationFailure(tr('메시지 버전을 확인하지 못했습니다.'), true)
    await this.commitMessage(docs.flatMap(doc => {
      const messageId = doc.name.slice(prefix.length)
      return [
        ...(tombstone ? [{ update: { name: `${documents}/chats/${chatId}/revokedForAll/${messageId}`, fields: {
          messageId: { stringValue: messageId }, deletedBy: { stringValue: this.revoker(chatId, doc, uid) } } },
          updateTransforms: [{ fieldPath: 'deletedAt', setToServerValue: 'REQUEST_TIME' }], currentDocument: { exists: false } }] : []),
        { delete: doc.name, currentDocument: { updateTime: doc.updateTime } },
      ]
    }), signal)
  }
  private async commitMessage(writes: WireObject[], signal: AbortSignal): Promise<void> {
    const bounded = this.bounded(signal)
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted() }
    catch { throw new NotEmitted(tr('계정 연결을 확인하지 못했습니다.')) }
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: Error): void => {
        if (settled) return
        settled = true; bounded.removeEventListener('abort', cancel)
        if (error) reject(error); else resolve()
      }
      const cancel = (): void => { call.cancel(); finish(new MessageMutationFailure(tr('됐는지 확인하지 못했어요. 다시 확인해 주세요.'))) }
      const call = this.writing().commit({ database, writes }, metadata(authorization), { deadline: new Date(Date.now() + 30000) }, (error, response) => {
        if (error) {
          const definitive = [status.PERMISSION_DENIED, status.UNAUTHENTICATED, status.FAILED_PRECONDITION, status.ALREADY_EXISTS, status.NOT_FOUND, status.INVALID_ARGUMENT].includes(error.code)
          finish(new MessageMutationFailure(definitive ? tr('메시지가 변경되었거나 작업 권한이 없습니다. 최신 메시지에서 다시 선택해 주세요.') : tr('됐는지 확인하지 못했어요. 다시 확인해 주세요.'), definitive, error.code === status.FAILED_PRECONDITION))
          return
        }
        try {
          if (!Array.isArray(response.writeResults) || response.writeResults.length !== writes.length || !response.commitTime) throw new Error('Invalid commit')
          timestamp(response.commitTime, ''); finish()
        } catch { finish(new MessageMutationFailure(tr('저장됐는지 확인하지 못했어요. 다시 열어 확인해 주세요.'))) }
      })
      bounded.addEventListener('abort', cancel, { once: true })
      if (bounded.aborted) cancel()
    })
  }
  async discoverChannels(query: DiscoveryQuery, kind: 'name' | 'tag', signal: AbortSignal, validate: () => void): Promise<FirestoreDocument[]> {
    const bounded = AbortSignal.any([this.bounded(signal), AbortSignal.timeout(35000)])
    let authorization: ReadAuthorization
    try { bounded.throwIfAborted(); validate(); authorization = await this.auth.authorize(bounded, false); bounded.throwIfAborted(); validate() }
    catch (error) { throw failure(error) }
    const found = await queryPublicChannels(this.writingLine(), metadata(authorization), query, kind, bounded, validate)
    return this.own ? Promise.all(found.map(doc => this.taken(this.own!.take(doc), bounded))) : found
  }
  // B546 ②: `readAt`, when given, hears the time the server read the result at (runQuery's readTime); other readers do
  // not ask for it.
  async query(parent: string, structuredQuery: WireObject, signal: AbortSignal, readAt?: (readTime: WatchReadTime) => void): Promise<FirestoreDocument[]> {
    const bounded = this.bounded(signal)
    // A page of no rows (pageQuery: up from a place at or before the account's own boundary) has nothing to ask.
    if ((structuredQuery.limit as { value?: unknown } | undefined)?.value === 0) { if (bounded.aborted) throw new ReadFailure('cancelled'); return [] }
    const found = await this.readOnce(bounded, () => {}, (authorization, client, asking) => new Promise<FirestoreDocument[]>((resolve, reject) => {
      const rows: FirestoreDocument[] = []
      // A page and one more; #932: as many as were asked for, when that is more (the read times of a group's 100).
      const asked = Number((structuredQuery.limit as { value?: unknown } | undefined)?.value), most = asked > 81 ? asked : 81
      let bytes = 0, settled = false, readTime: WatchReadTime | null = null
      const stream = client.runQuery({ parent, structuredQuery }, metadata(authorization), { deadline: new Date(Date.now() + 30000) })
      const done = (error?: unknown): void => {
        if (settled) return
        settled = true
        asking.removeEventListener('abort', cancel)
        if (error) { stream.cancel(); reject(error) }
        else { if (readAt && readTime) readAt(readTime); resolve(rows) }
      }
      const cancel = (): void => done(new ReadFailure('cancelled'))
      asking.addEventListener('abort', cancel, { once: true })
      stream.on('data', (raw: WireObject) => {
        heard.set(client, Date.now())
        if (settled) return
        try {
          if (readAt) readTime = readTimeOf(raw.readTime) ?? readTime
          if (raw.document) {
            bytes += JSON.stringify(raw.document).length
            if (rows.length >= most || bytes > 16 * 1024 * 1024) throw new ReadFailure('data')
            rows.push(this.take(raw.document))
          }
        } catch (error) { done(error) }
      })
      stream.on('error', done)
      stream.on('end', () => done())
      if (asking.aborted) cancel()
    }))
    const own = this.own, list = own && ownList({ parent, structuredQuery }, own.uid)
    if (!own) return found
    const rows = await Promise.all(found.map(doc => this.taken(doc, bounded)))
    if (list !== 'channels') return rows
    await own.ready(bounded)
    const names = new Set(rows.map(doc => doc.name))
    const more = await Promise.all(ownNames(list, own, name => names.has(name)).map(name => this.getDocument(name, bounded)))
    return [...rows, ...more.filter((doc): doc is FirestoreDocument => doc !== null && inOwnList(list, doc, own.uid))]
  }

  // shared (#294 first open, review 18:3x A): the target rides this reader's history stream (historyTargets) — an addTarget on
  // a stream already started, a removeTarget when stopped — instead of a stream of its own. A resume from a read time
  // (B546 ②) is a stream's own; a token resume rides the shared one.
  watch(target: WireObject, signal: AbortSignal, events: WatchEvents, maxDocuments: number, maxBytes = 32 * 1024 * 1024, resume?: WatchResume, options: { shared?: boolean } = {}): () => void {
    const own = this.own, list = own && !resume ? ownList(target, own.uid) : null
    if (own && list) {
      let main = true
      return watchOwnList(list, own, target, events, (wire, heeded) => { const shared = main ? options : { shared: true }; main = false; return this.listen(wire as WireObject, signal, heeded, maxDocuments, maxBytes, undefined, shared) })
    }
    // A page kept from another run may have been written before it was known which channels are this account's.
    const kept = own && resume?.documents ? { ...resume, documents: new Map([...resume.documents].map(([name, doc]) => [name, own.asMe(doc)] as const)) } : resume
    return this.listen(target, signal, events, maxDocuments, maxBytes, kept, options)
  }
  private listen(target: WireObject, signal: AbortSignal, events: WatchEvents, maxDocuments: number, maxBytes: number, resume: WatchResume | undefined, options: { shared?: boolean }): () => void {
    if (options.shared && !resume?.readTime && !signal.aborted && !this.closed) return this.ride(target, signal, events, maxDocuments, maxBytes, resume)
    const local = new AbortController(), bounded = this.bounded(AbortSignal.any([signal, local.signal]))
    let stream: ClientDuplexStream<WireObject, WireObject> | null = null
    let retry: ReturnType<typeof setTimeout> | undefined
    let timeout: ReturnType<typeof setTimeout> | undefined
    let renewal: ReturnType<typeof setTimeout> | undefined
    // A resumed listen has a snapshot already on screen: while it starts, or starts again, that snapshot stays
    // (reconnecting), as it does once a target has been current. Only the first listen resumes; whatever goes wrong
    // after it starts again from nothing.
    let generation = 0, attempt = 0, outage = 0, since = 0, force = false, everCurrent = Boolean(resume), lost = false
    let connected = (): void => {}
    let seed = resume
    // Review 12-01 14:5x (user «연결 중 칸이 중간중간 뜨는데 왜그래?»): the last consistent snapshot — its resume token and the
    // documents it had — so the planned renewal below resumes from it instead of reading everything again.
    let lastConsistent: WatchResume | undefined
    // The stream a planned renewal is handing over from: open until the new one is current, closed with any stop.
    let outgoing: ClientDuplexStream<WireObject, WireObject> | null = null
    const letGo = (): void => { outgoing?.cancel(); outgoing = null }
    // Its line was let go before it was current: it moves once it is.
    let onward = false
    let again = (): void => {}
    const relisten = (reason?: ReadFailure): void => { if (everCurrent && events.reconnecting) events.reconnecting(reason); else events.state('loading', reason) }
    const stopCycle = (): void => {
      generation++
      if (held(since)) { attempt = 0; outage = 0 }
      since = 0
      clearTimeout(timeout)
      clearTimeout(renewal)
      connected(); onward = false
      stream?.cancel(); stream = null
      letGo()
    }
    let waker: (() => void) | undefined
    // Resting (pause): no stream, no retry, nothing told to the watcher until the reader resumes.
    let resting = false
    const control = {
      // Review 12-03 18:1x ⓔ: a held or cancelled listen lets its last snapshot go (it starts from nothing again anyway).
      hold: (): void => { resting = true; lastConsistent = undefined; clearTimeout(retry); if (waker) { this.waiting.delete(waker); waker = undefined }; stopCycle() },
      release: (): void => { if (!resting) return; resting = false; attempt = 0; outage = 0; void run() },
      renew: (): boolean => { if (resting || !stream || !lastConsistent || seed) return false; void run(true); return true },
      later: (): void => { if (stream) onward = true },
      on: () => stream,
      again: () => again()
    }
    this.watches.add(control)
    const cancel = (): void => { lastConsistent = undefined; clearTimeout(retry); if (waker) this.waiting.delete(waker); this.watches.delete(control); stopCycle() }
    bounded.addEventListener('abort', cancel, { once: true })
    // planned: the renewal before the sign-in runs out. Telegram shows «Connecting» only while its main connection is
    // really down (tdesktop window_connecting_widget.cpp:307-345), not when it changes it on its own; so a planned renewal
    // is make-before-break — a new stream resumes from the last consistent snapshot while the old one stays open and
    // nothing is told to the watcher (no «reconnecting»: the list, its sends and reads go on); once the new one is current
    // the old one closes. If the new one fails or is not current within 45 s, it is the usual way (end: reconnecting, retry).
    const run = async (planned = false): Promise<void> => {
      if (bounded.aborted || this.closed) return
      if (this.resting) { control.hold(); return }
      const quiet = planned && !seed && Boolean(lastConsistent) && stream !== null
      if (quiet) { letGo(); outgoing = stream; generation++; clearTimeout(timeout); clearTimeout(renewal); connected(); stream = null } else stopCycle()
      const cycle = generation
      const active = (): boolean => !bounded.aborted && cycle === generation && !this.closed
      const from = seed ?? (quiet ? lastConsistent : undefined); seed = undefined
      const received = new Map<string, FirestoreDocument>(from?.documents ?? [])
      const sizes = new Map<string, number>([...received].map(([name, item]) => [name, JSON.stringify(item).length]))
      let current = false, ended = false, dirty = true, totalBytes = [...sizes.values()].reduce((sum, size) => sum + size, 0), at: WatchReadTime | undefined
      again = () => {
        if (!active() || ended || !this.own) return
        let changed = false
        for (const [name, item] of received) { const mine = this.own.asMe(item); if (mine !== item) { received.set(name, mine); changed = true } }
        if (!changed) return
        if (lastConsistent) lastConsistent = { ...lastConsistent, documents: new Map(received) }
        if (current && !dirty) try { events.snapshot(new Map(received), at) } catch (error) { end(error instanceof ReadFailure ? error : new ReadFailure('data')) }
      }
      const end = (error: unknown): void => {
        if (!active() || ended) return
        ended = true
        letGo()
        const reason = failure(error), away = unreached(error), again = current && held(since) && broke(error)
        // #458: what could not be reached said nothing against the snapshot it was to go on from, so the next try goes on from it — as
        // Firestore's own clients do — and reads only what changed; anything else reads everything again, as before.
        if (away || again) seed = lastConsistent ?? from; else lastConsistent = undefined
        if ((error as { code?: number } | null)?.code === status.UNAUTHENTICATED && !force) force = true
        else if (!away && from?.readTime && !current) {
          // B546 ②: a listen started from a query's read time that the server ends before it is current listens once
          // more from nothing — the documents stay on screen meanwhile (reconnecting) — rather than failing the reader.
          stopCycle(); events.readTimeRefused?.(reason); relisten(reason); void run(); return
        } else if (['permission', 'index', 'data'].includes(reason.code)) {
          stopCycle(); events.state('error', reason); return
        }
        stopCycle()
        relisten(reason)
        if (bounded.aborted || this.closed) return
        const wait = again ? 0 : away ? outageRetryDelay(outage++) : Math.min(30000, 1000 * 2 ** Math.min(attempt++, 5)) * (0.8 + Math.random() * 0.4)
        recordWatch(error, wait, this.where()); lost = true
        observe(error as { code?: number; details?: string } | null)
        const wake = (): void => { if (waker === wake) waker = undefined; this.waiting.delete(wake); clearTimeout(retry); attempt = 0; outage = 0; void run() }
        waker = wake; this.waitFor(wake)
        retry = setTimeout(() => { if (waker === wake) waker = undefined; this.waiting.delete(wake); void run() }, wait)
      }
      try {
        if (!quiet) relisten()
        const authorization = await this.auth.authorize(bounded, force)
        if (!active()) return
        const lifetime = authorization.expiresAt - serverNow() - 30000
        if (lifetime < 1000) throw new ReadFailure('permission')
        const renewAfter = Math.min(lifetime, 45 * 60000)
        this.freshen()
        const line = this.client
        stream = line.listen(metadata(authorization), { deadline: new Date(Date.now() + renewAfter + 30000) })
        connected = this.connecting(() => end(new ReadFailure('network', connectTimedOut)))
        renewal = setTimeout(() => { void run(true) }, renewAfter)
        const currentStream = stream
        timeout = setTimeout(() => end(new ReadFailure('network')), 45000)
        let answered = false
        currentStream.on('data', (raw: WireObject) => {
          heard.set(line, Date.now())
          if (!active() || ended) return
          // The server has answered on this line: it was connected, whatever its channel says from now on.
          if (!answered) { answered = true; connected(); this.follow(line) }
          try {
            if (raw.documentChange) {
              const change = object(raw.documentChange)
              const item = this.take(change.document)
              const targets = Array.isArray(change.targetIds) ? change.targetIds : []
              const removed = Array.isArray(change.removedTargetIds) ? change.removedTargetIds : []
              if (targets.includes(1)) {
                const bytes = JSON.stringify(item).length
                totalBytes += bytes - (sizes.get(item.name) ?? 0)
                received.set(item.name, item); sizes.set(item.name, bytes); dirty = true
                if (totalBytes > maxBytes) throw new ReadFailure('data')
              } else if (removed.includes(1)) { totalBytes -= sizes.get(item.name) ?? 0; received.delete(item.name); sizes.delete(item.name); dirty = true }
            } else if (raw.documentDelete || raw.documentRemove) {
              const change = object(raw.documentDelete ?? raw.documentRemove)
              if (typeof change.document !== 'string') throw new ReadFailure('data')
              totalBytes -= sizes.get(change.document) ?? 0
              received.delete(change.document); sizes.delete(change.document); dirty = true
            } else if (raw.filter) {
              const filter = object(raw.filter)
              if (filter.targetId === 1 && Number(filter.count ?? 0) !== received.size) { end(new ReadFailure('network')); return }
            } else if (raw.targetChange) {
              const change = object(raw.targetChange)
              const ids = Array.isArray(change.targetIds) ? change.targetIds : []
              if (ids.length && !ids.includes(1)) return
              const type = change.targetChangeType ?? 'NO_CHANGE'
              if (type === 'REMOVE') { end(change.cause ?? new ReadFailure('permission')); return }
              if (type === 'RESET') {
                current = false; received.clear(); sizes.clear(); totalBytes = 0; dirty = true
                clearTimeout(timeout); timeout = setTimeout(() => end(new ReadFailure('network')), 45000)
                relisten()
              }
              if (type === 'CURRENT') current = true
              // Publish only at a server snapshot boundary, never midway through
              // a batch of removals/additions or before a fresh target is current.
              if (current && change.readTime) {
                clearTimeout(timeout)
                // An added row may arrive before the matching removal from a
                // limited query. Cardinality applies to a consistent boundary.
                if (received.size > maxDocuments) throw new ReadFailure('data')
                at = readTimeOf(change.readTime) ?? undefined
                if (dirty) { events.snapshot(new Map(received), at); dirty = false }
                if (!active()) return
                letGo()
                if (change.resumeToken) lastConsistent = { token: change.resumeToken as WatchResumeToken, documents: new Map(received) }
                if (lost) recordWatch(null, undefined, this.where())
                lost = false
                reachability.reached('firestore')
                since ||= Date.now(); force = false; everCurrent = true; events.state('ready')
                if (active() && change.resumeToken) events.resumeToken?.(change.resumeToken as WatchResumeToken)
                if (active() && onward) { onward = false; void run(true) }
              }
            }
          } catch (error) { end(error instanceof ReadFailure ? error : new ReadFailure('data')) }
        })
        currentStream.on('error', end)
        currentStream.on('end', () => end(new ReadFailure('network')))
        currentStream.write({ database, addTarget: { ...target, targetId: 1, ...(from?.readTime ? { readTime: from.readTime } : from ? { resumeToken: from.token } : {}) } })
      } catch (error) { end(error) }
    }
    if (!bounded.aborted) void run()
    return () => { local.abort(); bounded.removeEventListener('abort', cancel); cancel() }
  }
  // The stream is the one the account's lists keep open for rooms, for a reader that keeps none itself: a list a person opens (the notes, who saw a
  // story, a public channel, the channels tab) made a line and a stream on it, 0.9 s and 1.7 s. It rests, wakes and closes with this reader as
  // its own do; the lists' reader closing (they are begun anew), it goes on from its last snapshot on a stream of this one.
  private ride(target: WireObject, signal: AbortSignal, events: WatchEvents, maxDocuments: number, maxBytes: number, resume?: WatchResume): () => void {
    let documents = resume?.documents, from = resume?.token ? { token: resume.token, documents: resume.documents } : undefined
    let host: FirestoreReader | null = null, remove = (): void => {}
    const heeded: WatchEvents = { ...events, state: (state, error) => { if (state === 'error') stop(); events.state(state, error) },
      snapshot: (rows, at) => { documents = rows; events.snapshot(rows, at) }, resumeToken: token => { if (documents) from = { token, documents }; events.resumeToken?.(token) } }
    const leave = (): void => { host?.abort.signal.removeEventListener('abort', go); host = null; remove(); remove = () => {} }
    const go = (): void => {
      leave()
      if (this.closed || signal.aborted) return
      if (!this.resting && !this.history) for (const reader of live) if (reader.auth === this.auth && reader.warmed && !reader.resting && up(reader.client)) { host = reader; break }
      remove = (host ?? this).historyTargets().add(target, heeded, maxDocuments, maxBytes, from)
      host?.abort.signal.addEventListener('abort', go, { once: true })
    }
    // On this reader's own stream its targets rest and wake with that (listenTargets).
    let rested = false
    const control: ListenControl = { hold: () => { if (host) { rested = true; leave() } }, release: () => { if (rested) { rested = false; go() } }, renew: () => true, later: () => {}, on: () => null }
    const stop = (): void => { signal.removeEventListener('abort', stop); this.abort.signal.removeEventListener('abort', stop); this.watches.delete(control); rested = false; leave() }
    signal.addEventListener('abort', stop, { once: true }); this.abort.signal.addEventListener('abort', stop, { once: true }); this.watches.add(control)
    go()
    return stop
  }
  // B277 ②: many targets over one Listen stream, each added and removed on its own (firestore-listen.ts). It rests,
  // wakes and closes with this reader as its watches do.
  listenTargets(signal: AbortSignal, options: ListenOptions = {}): ListenTargets {
    return new ListenTargets({
      bounded: signal => this.bounded(signal),
      open: async (signal, force) => {
        const authorization = await this.auth.authorize(signal, force)
        signal.throwIfAborted()
        const lifetime = authorization.expiresAt - serverNow() - 30000
        if (lifetime < 1000) throw new ReadFailure('permission')
        const renewAfter = Math.min(lifetime, 45 * 60000)
        this.freshen()
        const line = this.client
        return { stream: line.listen(metadata(authorization), { deadline: new Date(Date.now() + renewAfter + 30000) }), renewAfter, answered: () => this.follow(line), came: () => { heard.set(line, Date.now()) } }
      },
      closed: () => this.closed,
      resting: () => this.resting,
      register: control => { this.watches.add(control); return () => { this.watches.delete(control) } },
      waitFor: wake => this.waitFor(wake),
      connecting: gaveUp => this.connecting(gaveUp),
      failure,
      observe: error => observe(error as { code?: number; details?: string } | null),
      where: () => this.where(),
      document: raw => this.take(raw),
      mine: doc => this.own?.asMe(doc) ?? doc,
    }, signal, options)
  }
  // #294 first open (review 18:3x A, reports/desktop/2026-12-14-first-open-ms): rooms' histories ride one Listen stream of
  // this reader, kept open while it lives — a room is an addTarget on a stream the server has started (first documents
  // ≈0.35 s) rather than a new stream (≈1.7 s); leaving it is a removeTarget. tdesktop asks for a room's history over its
  // one connection (history_widget.cpp:4988- getHistory).
  private history: ListenTargets | null = null
  historyTargets(): ListenTargets {
    if (!this.history) this.history = this.listenTargets(this.abort.signal, { keepOpen: true })
    return this.history
  }
  // Opens that stream before any room is opened (no target: no reads), so the first room of a run is quick too.
  private warmed = false
  warmHistory(): void { if (!this.closed) { this.warmed = true; this.historyTargets().warm() } }
  close(): void { if (!this.closed) { this.closed = true; live.delete(this); this.unhear(); this.waiting.clear(); this.watches.clear(); clearTimeout(this.moving); this.abort.abort(); this.client.close() } }
  // Which reader, how old, and its gRPC channel's state: numbers and a state name only.
  private where(): string {
    let state = 'UNKNOWN'
    try { state = channelStates[this.client.getChannel().getConnectivityState(false)] ?? 'UNKNOWN' } catch { /* closed */ }
    return `#${this.serial} age=${Math.round((Date.now() - this.born) / 1000)}s ${state}`
  }
}
