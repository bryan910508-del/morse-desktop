import type { ReadCredentials } from '../network/firestore-rpc'
import { callMorseFunction, MorseCallableFailure } from '../network/morse-callable'
import { lineSoon } from '../network/storage-line'
import { placeAddress, splitPlace } from './storage-place'

// B585 (A), receiving (contract B585-forward-media-copy.md «검토 정함 5», iOS server report 2026-11-18-b585-server.md §1):
// a forwarded copy may name the original's object in another room's folder, as gs://<bucket>/<path>. Storage lets only
// that room's members read it, so a member of the copy's room asks authorizeMorseMediaRead({resourceURL, chatId,
// messageId}) — the message that carries it — for a signed URL of ten minutes, and reads that. A photo's size copy
// (B364 @m · @x) is asked for with the same message: the server judges it by the original it is a copy of.
export interface SharedObjectGrant { chatId: string; messageId: string }

// The answer's address is taken only when it is a signed read of that very object: https, storage.googleapis.com, the
// default port, the bucket and the path of the object, a signature (Android signedFor).
export function signedReadValid(raw: string, path: string): boolean {
  try {
    const url = new URL(raw), object = splitPlace(path)
    return url.protocol === 'https:' && url.hostname === 'storage.googleapis.com' && !url.port && !url.username && !url.password && !url.hash &&
      decodeURIComponent(url.pathname) === `/${object.bucket}/${object.path}` && Boolean(url.searchParams.get('X-Goog-Signature'))
  } catch { return false }
}

type Call = (auth: ReadCredentials, name: string, data: Record<string, unknown>, signal: AbortSignal, options?: { validate?: () => void; limit?: number; timeout?: number }) => Promise<Record<string, unknown>>
// A signed URL is a bearer for its ten minutes: it is kept here, in memory, and nowhere else — not on disk, not in a log
// (contract «검토 정함 5» 덧). One is used again until a minute before it ends; a refused one is asked for again.
export class ChatMediaGrants {
  private readonly held = new WeakMap<ReadCredentials, Map<string, { url: string; until: number }>>()
  constructor(private readonly call: Call = callMorseFunction, private readonly now: () => number = Date.now) {}
  async url(auth: ReadCredentials, path: string, grant: SharedObjectGrant, signal: AbortSignal, fresh = false): Promise<string> {
    let held = this.held.get(auth)
    if (!held) { held = new Map(); this.held.set(auth, held) }
    const key = `${path}\0${grant.chatId}\0${grant.messageId}`, known = held.get(key)
    if (known && !fresh && known.until - this.now() > 60_000) return known.url
    held.delete(key)
    const resourceURL = placeAddress(path)
    lineSoon('storage.googleapis.com')
    const answer = await this.call(auth, 'authorizeMorseMediaRead', { resourceURL, chatId: grant.chatId, messageId: grant.messageId }, signal, { limit: 64 * 1024 })
      .catch(error => { throw grantFailure(error) })
    const url = typeof answer.downloadURL === 'string' ? answer.downloadURL : '', until = Number(answer.expiresAtMs)
    if (answer.ok !== true || answer.resourceURL !== resourceURL || !signedReadValid(url, path) || !Number.isFinite(until)) throw new GrantRefused(0)
    held.set(key, { url, until })
    if (held.size > 500) held.delete(held.keys().next().value!)
    return url
  }
}
// The read's answer, as the downloader tells them apart: a refusal (403) or an object the server no longer has (404).
export class GrantRefused extends Error { constructor(readonly status: 403 | 404 | 0) { super('Shared media read refused') } }
function grantFailure(error: unknown): Error {
  if (error instanceof MorseCallableFailure && error.delivery === 'answered') return new GrantRefused(error.status === 'NOT_FOUND' ? 404 : error.status === 'PERMISSION_DENIED' ? 403 : 0)
  return error instanceof Error ? error : new Error(String(error))
}
export const chatMediaGrants = new ChatMediaGrants()

// A signed read: no token goes with it (the signature is the permission). A signed URL the server answers 400, 401 or
// 403 (ended) is asked for once more (contract «검토 정함 5»: 403 → 다시 허가).
export async function grantedFetch(auth: ReadCredentials, path: string, grant: SharedObjectGrant, signal: AbortSignal, grants: ChatMediaGrants,
  fetchOnce: (url: string) => Promise<Response>): Promise<Response> {
  let response = await fetchOnce(await grants.url(auth, path, grant, signal))
  if ([400, 401, 403].includes(response.status)) {
    await response.body?.cancel().catch(() => {})
    response = await fetchOnce(await grants.url(auth, path, grant, signal, true))
  }
  return response
}
