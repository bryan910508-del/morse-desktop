import { fileOwner } from './own-channels'
import type { ReadCredentials } from './firestore-rpc'
import { callMorseFunction, MorseCallableFailure, transientAnswers, callableWaitMs } from './morse-callable'
import type { UploadDescriptor } from '../storage/upload-protocol'
import { uploadBucket } from '../media/storage-place'
import { object } from '../../shared/validation'
import { recordConnectionStep, recordRetry } from '../platform/connection-diagnostics'
import { morseFetch } from './client-agent'

// #835 (server 2-02): prepareMorseChatMedia names its refusal in details.reason with the socket's words, so a refused attachment says what a refused
// text says (text-identity.ts deliveryReason). A name not here, or none — a server before that —, is 'upload-permission', as it was.
const namedRefusals = ['MESSAGE_PRIVACY', 'BLOCKED', 'PEER_GONE', 'NOT_PARTICIPANT', 'POSTING_RESTRICTED', 'ACCOUNT_BANNED', 'ACCOUNT_RESTRICTED', 'CHAT_RESTRICTED', 'READ_ONLY_CHAT', 'SUSPENDED'] as const
type NamedRefusal = typeof namedRefusals[number]
export class UploadFailure extends Error {
  // waitMs: how long the server said to wait before this upload goes again (a FLOOD_WAIT from the prepare); 0 = the queue's own backoff.
  constructor(readonly reason: 'upload-network' | 'upload-permission' | 'upload-busy' | 'upload-conflict' | 'upload-expired' | 'upload-metadata' | NamedRefusal,
    readonly waitMs = 0) { super(reason) }
}
async function json(response: Response): Promise<Record<string, unknown>> {
  if (!response.body) throw new UploadFailure('upload-metadata')
  const reader = response.body.getReader(), chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      // backlog #274: the connection cut off while the answer is read refuses nothing — the attachment waits with the clock and
      // goes on when it is back, as one cut off at any other step does (outbox.ts waitingUpload).
      const chunk = await reader.read().catch((): never => { throw new UploadFailure('upload-network') })
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > 2 * 1024 * 1024) throw new UploadFailure('upload-metadata')
      chunks.push(chunk.value)
    }
    return object(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  } catch (error) { throw error instanceof UploadFailure ? error : new UploadFailure('upload-metadata') }
  finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}
function sessionURL(raw: string, upload: UploadDescriptor): string {
  try {
    const url = new URL(raw)
    if (url.protocol === 'https:' && url.host === 'firebasestorage.googleapis.com' && !url.username && !url.password && !url.hash &&
        url.pathname === `/v0/b/${uploadBucket(upload.bucket)}/o` && url.searchParams.get('upload_id') &&
        (!url.searchParams.has('name') || url.searchParams.get('name') === upload.path)) return url.href
  } catch { /* reject before supplying credentials */ }
  throw new UploadFailure('upload-metadata')
}
// Review 11-30 21:0x E (#10, contracts/chat-media-token.md §3): 'gs' names the object by its gs:// address, read by the
// room's participants through Storage with their sign-in (storage.rules isChatParticipant) — no download token, which
// anyone holding the link could read. Telegram has no portable file link (upload.getFile by a signed-in session).
export type ChatMediaAddress = 'gs' | 'token'
function confirmedURL(raw: Record<string, unknown>, upload: UploadDescriptor, owner: string, address: ChatMediaAddress): string {
  const metadata = object(raw.metadata ?? {}), bucket = uploadBucket(upload.bucket)
  if (raw.bucket !== bucket || raw.name !== upload.path || Number(raw.size) !== upload.size ||
      raw.contentType !== upload.contentType || raw.md5Hash !== upload.md5 || metadata.ownerUid !== owner ||
      metadata.morseUploadId !== upload.id || metadata.morseSourceSHA256 !== upload.sha256 || typeof raw.generation !== 'string') throw new UploadFailure('upload-conflict')
  if (address === 'gs') return `gs://${bucket}/${upload.path}`
  // Same downloadURL contract used by the existing iOS sender. Never mint a
  // token or weaken Storage rules when the server omits it.
  const token = typeof raw.downloadTokens === 'string' ? raw.downloadTokens.split(',')[0]?.trim() : ''
  if (!token || token.length > 4096) throw new UploadFailure('upload-metadata')
  return `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(upload.path)}?alt=media&token=${encodeURIComponent(token)}`
}

// B185: a picture of up to this size goes in one request (the resumable protocol's last chunk may be any size); a larger
// file keeps 1 MiB chunks, so its progress moves and a lost connection resumes near where it stopped.
export const singleRequestBytes = 8 * 1024 * 1024
// #465: a request has 65 s, so a picture that did not get through whole goes on in parts a slow line can carry (tdesktop kMaxUploadPartSize, 512 KB).
export const resumedPartBytes = 512 * 1024
// B185 A5: how long each step of one upload took, one line in connection-check.log — no path, chat or token.
export function uploadTimingLine(steps: readonly [string, number][], size: number, requests: number): string {
  return `${steps.map(([name, ms]) => `${name}=${ms}`).join(' ')} total=${steps.reduce((sum, [, ms]) => sum + ms, 0)} kb=${Math.round(size / 1024)} req=${requests}`
}

// B548: `create` names the peer of a new 1:1 not made yet — prepareMorseChatMedia makes the room before any byte goes up
// (iOS MorsePendingMediaUploadManager.swift:314-336, Android AccountMediaUploads.kt:521-541; the function makes a missing
// direct or secret room only from peerUid and chatType, morse-release-authority.js:597-613), since Storage takes chat files
// only from the room's participants (storage.rules isChatParticipant).
export function prepareChatMediaRequest(chatId: string, uid: string, create?: { peerUid: string; autoDeleteSeconds?: number }): Record<string, unknown> {
  const request: Record<string, unknown> = { chatId, expectedUid: uid }
  if (create) {
    request.peerUid = create.peerUid; request.chatType = 'direct'
    if (create.autoDeleteSeconds) { request.autoDeleteSeconds = create.autoDeleteSeconds; request.autoDeleteMyOnly = false }
  }
  return request
}
// prepareMorseChatMedia checks the room and this account before a message with a file may go. One that never left or whose
// outcome is unknown is a network failure the queue resumes, and so is an answer that only puts it off (#274: the proof had
// just expired, the server is busy — transientAnswers, B40); any other answer from the function is a refusal.
export async function prepareChatMedia(auth: ReadCredentials, uid: string, chatId: string, ownerSignal: AbortSignal, create?: { peerUid: string; autoDeleteSeconds?: number }): Promise<void> {
  let prepared: Record<string, unknown>
  try { prepared = await callMorseFunction(auth, 'prepareMorseChatMedia', prepareChatMediaRequest(chatId, uid, create), AbortSignal.any([ownerSignal, auth.signal]), { limit: 2 * 1024 * 1024, refreshUnauthenticated: true }) }
  catch (error) {
    const reason = uploadRefusalOf(error)
    // The message says only that it was not sent (#906), so what the answer was is written down here: its status, and a name this build does not know.
    if (reason === 'upload-permission' && error instanceof MorseCallableFailure) recordRetry('upload', 'prepare', { delivery: error.delivery, code: `callable/${error.status}${/^[A-Z][A-Z_]{0,39}$/.test(error.reason) ? `/${error.reason}` : ''}` })
    throw new UploadFailure(reason, callableWaitMs(error))
  }
  if (prepared.ok !== true || prepared.chatId !== chatId) throw new UploadFailure('upload-permission')
}
// `ready`: that check, one for all the files of a send. `beside`: the chat list has the room, so the files go up while it is asked — it took 0.5–3.5 s
// of the 3–6 s of a photo (upload-timing, 12-25) — and only the message waits for it, as tdesktop learns of a refusal at the send (apiwrap.cpp
// sendMedia) and as iOS does (MorseChatMediaPreparation.swift). A room not made yet has no place for files before it (storage.rules isChatParticipant).
export interface RoomCheck { ready: Promise<void>; beside: boolean }
type Lap = (name: string) => void
export async function uploadAttachment(auth: ReadCredentials, uid: string, upload: UploadDescriptor, bytes: Buffer,
  saveSession: (url: string) => Promise<void>, progress: (loaded: number) => void, ownerSignal: AbortSignal, wasConfirmed = false,
  address: ChatMediaAddress | Promise<ChatMediaAddress> = 'token', room: RoomCheck = { ready: prepareChatMedia(auth, uid, upload.chatId, ownerSignal), beside: false }): Promise<string> {
  const signal = AbortSignal.any([ownerSignal, auth.signal]), steps: [string, number][] = [], count = { requests: 0 }
  let mark = Date.now()
  const lap: Lap = name => { const now = Date.now(); steps.push([name, now - mark]); mark = now }
  const put = (stop: AbortSignal): Promise<string> => putObject(auth, uid, upload, bytes, saveSession, progress, stop, wasConfirmed, address, lap, count)
  let url: string
  if (!room.beside) { await room.ready; lap('prepare'); url = await put(signal) }
  else {
    const refused = new AbortController()
    room.ready.catch(() => refused.abort())
    try { url = await put(AbortSignal.any([signal, refused.signal])) }
    catch (error) {
      if (!refused.signal.aborted && !(error instanceof UploadFailure && error.reason === 'upload-permission')) throw error
      // The check says why, where Storage says only no; when it says yes, Storage did not know the room yet.
      await room.ready
      lap('prepare'); url = await put(signal)
    }
    await room.ready
    lap('prepare')
  }
  signal.throwIfAborted()
  recordConnectionStep('upload-timing', uploadTimingLine(steps, upload.size, count.requests))
  return url
}
async function putObject(auth: ReadCredentials, uid: string, upload: UploadDescriptor, bytes: Buffer, saveSession: (url: string) => Promise<void>,
  progress: (loaded: number) => void, signal: AbortSignal, wasConfirmed: boolean, address: ChatMediaAddress | Promise<ChatMediaAddress>, lap: Lap, count: { requests: number }): Promise<string> {
  const request = async (url: string, init: { method: string; headers?: Record<string, string>; body?: string | Uint8Array }): Promise<Response> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const bounded = AbortSignal.any([signal, AbortSignal.timeout(65000)])
      const authorization = await auth.authorize(bounded, attempt > 0)
      bounded.throwIfAborted()
      const response = await morseFetch(url, { ...init, body: typeof init.body === 'string' ? init.body : init.body ? new Uint8Array(init.body) : undefined,
        signal: bounded, redirect: 'error', credentials: 'omit', cache: 'no-store',
        headers: { ...init.headers, Authorization: `Firebase ${authorization.idToken}`, 'X-Firebase-AppCheck': authorization.appCheckToken } })
      if (response.status === 401 && attempt === 0) { await response.body?.cancel(); continue }
      if ([401, 403].includes(response.status)) { await response.body?.cancel(); recordRetry('upload', 'storage', { delivery: 'answered', code: `http/${response.status}` }); throw new UploadFailure('upload-permission') }
      count.requests++
      return response
    }
    throw new UploadFailure('upload-network')
  }
  const bucket = uploadBucket(upload.bucket), objectURL = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(upload.path)}`
  const owner = fileOwner(auth, uid, `chats/${upload.chatId}`) // #564
  const metadata = async (): Promise<string | null> => {
    const response = await request(objectURL, { method: 'GET' })
    if (response.status === 404) { await response.body?.cancel(); return null }
    if (response.status !== 200) { await response.body?.cancel(); throw new UploadFailure('upload-network') }
    return confirmedURL(await json(response), upload, owner.ownerUid, await address)
  }
  // B185 A3: a send that has never started an upload session has put no byte up (the session is saved before the first
  // byte), so there is nothing to look for first; only a resumed one asks what is already there.
  const fresh = !upload.session && !wasConfirmed
  if (!fresh) {
    const existing = await metadata()
    lap('get')
    if (existing) { progress(upload.size); return existing }
    if (wasConfirmed) throw new UploadFailure('upload-conflict')
  }
  const begin = async (): Promise<string> => {
    const start = await request(`https://firebasestorage.googleapis.com/v0/b/${bucket}/o?name=${encodeURIComponent(upload.path)}`, {
      method: 'POST', headers: { 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(upload.size), 'X-Goog-Upload-Header-Content-Type': upload.contentType, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ name: upload.path, contentType: upload.contentType,
        metadata: { ...owner, morseUploadId: upload.id, morseSourceSHA256: upload.sha256, ...(upload.kind === 'file' ? { fileName: upload.name } : {}) } })
    })
    const raw = start.headers.get('X-Goog-Upload-URL')
    await start.body?.cancel()
    if (start.status !== 200 || start.headers.get('X-Goog-Upload-Status') !== 'active' || !raw) throw new UploadFailure('upload-network')
    const place = sessionURL(raw, upload)
    // No bytes are issued until the resumable identity is durably committed.
    await saveSession(place)
    lap('start')
    return place
  }
  let url = upload.session ? sessionURL(upload.session, upload) : await begin()
  signal.throwIfAborted()
  // A session just started has received nothing; only one saved by an earlier attempt is asked how far it got.
  let status: string | null = 'active', received: string | null = '0'
  if (!fresh) {
    const query = await request(url, { method: 'POST', headers: { 'X-Goog-Upload-Command': 'query' } })
    status = query.headers.get('X-Goog-Upload-Status'); received = query.headers.get('X-Goog-Upload-Size-Received')
    await query.body?.cancel()
    // #587: a place lives about a week. One that has ended is left for a new one, once, and the bytes — still in the queue —
    // go up from the start (nothing is at the path: metadata() above).
    const ended = query.status === 404 || query.status === 410
    if (ended) { url = await begin(); status = 'active'; received = '0' }
    else if (query.status !== 200 || !['active', 'final'].includes(status ?? '') || received === null || !/^\d+$/.test(received)) throw new UploadFailure('upload-network')
    lap('query')
  }
  let offset = Number(received)
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > bytes.length || (status !== 'final' && offset !== bytes.length && offset % (256 * 1024) !== 0)) throw new UploadFailure('upload-conflict')
  progress(offset)
  // The finishing request answers with the object's own metadata, its download token among them (the Storage REST
  // answer — what the iOS SDK reads too): checked as a separate read would be. Without it, the separate read.
  let confirmed: string | null = null
  if (status !== 'final') {
    const chunk = !fresh ? resumedPartBytes : bytes.length <= singleRequestBytes ? bytes.length : 1024 * 1024
    while (true) {
      signal.throwIfAborted()
      const end = Math.min(bytes.length, offset + chunk), final = end === bytes.length
      const part = await request(url, { method: 'POST', headers: { 'X-Goog-Upload-Offset': String(offset),
        'X-Goog-Upload-Command': end === offset ? 'finalize' : final ? 'upload, finalize' : 'upload' }, body: bytes.subarray(offset, end) })
      const uploadStatus = part.headers.get('X-Goog-Upload-Status')
      if (part.status === 404 || part.status === 410) { await part.body?.cancel(); throw new UploadFailure('upload-expired') }
      if (part.status !== 200 || uploadStatus !== (final ? 'final' : 'active')) { await part.body?.cancel(); throw new UploadFailure('upload-network') }
      if (final) {
        // Anything short of a full match — no token, or a field this answer leaves out — is settled by the separate read.
        try { confirmed = confirmedURL(await json(part), upload, owner.ownerUid, await address) } catch { confirmed = null }
      } else await part.body?.cancel()
      offset = end; progress(offset)
      if (final) break
    }
    lap('bytes')
  } else if (offset !== bytes.length) throw new UploadFailure('upload-conflict')
  if (!confirmed) {
    confirmed = await metadata()
    lap('meta')
  }
  if (!confirmed) throw new UploadFailure('upload-metadata')
  return confirmed
}

// #173: what a refused prepareMorseChatMedia says — the rule of the person a first media would open a 1:1 with
// (MESSAGE_PRIVACY, contracts/message-privacy.md §3) by its own name, any other answer as before, no answer a network failure.
// Review 12-04 16:3x ④ (server #2's pair): a FLOOD_WAIT the queue can wait out (callableWaitMs) is a wait, not a refusal —
// the upload goes again by itself after that time (UploadFailure.waitMs, outbox.ts uploadRetryAfter), as iOS and Android
// do. Any other resource-exhausted (no reason, or a wait longer than that) stops as before, as the server being busy.
export function uploadRefusalOf(error: unknown): UploadFailure['reason'] {
  if (!(error instanceof MorseCallableFailure) || error.delivery !== 'answered' || callableWaitMs(error) > 0) return 'upload-network'
  const named = namedRefusals.find(name => name === error.reason)
  if (named) return named
  // B40: a token just expired, or the server busy with the same thing — tried again like a lost connection.
  if (error.status !== 'RESOURCE_EXHAUSTED' && transientAnswers.has(error.status)) return 'upload-network'
  return error.status === 'RESOURCE_EXHAUSTED' ? 'upload-busy' : 'upload-permission'
}
