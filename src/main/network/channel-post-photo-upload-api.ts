import type { ReadCredentials } from './firestore-rpc'
import { storageBucket } from '../media/media-document'
import { object } from '../../shared/validation'
import { channelPostUploadPath } from '../../shared/channel-post-photo'
import { channelPostPhotoSession, type PostPhotoRecord } from '../storage/channel-post-creation-table'
import { UploadRefused } from './upload-refused'
import { tr } from '../../shared/i18n'
import { morseFetch } from './client-agent'

const chunkBytes = 256 * 1024
// #664: a piece this size asks and waits 800 times for a 200 MB video. Each that went quickly makes the next twice as long, one that
// was slow half, so a slow line still answers well within a request's time and how far it is keeps moving.
const mostBytes = 4 * 1024 * 1024, quickMs = 2000, slowMs = 10000
async function json(response: Response): Promise<Record<string, unknown>> {
  if (!response.body) throw new Error(tr('사진을 올리지 못했어요. 연결을 확인하고 다시 시도해 주세요.'))
  const reader = response.body.getReader(), parts: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      if (size > 64 * 1024) throw new Error(tr('사진을 올리지 못했어요. 연결을 확인하고 다시 시도해 주세요.'))
      parts.push(part.value)
    }
    return object(JSON.parse(Buffer.concat(parts).toString('utf8')))
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}

// ChannelService.createPost uploads each image with ownerUid and postId metadata. Reading
// channel_posts needs a read grant, so the object is checked through the upload response;
// a repeated upload to the same path is the same image under the storage update rule.
// #545: a video's MP4 (channel_videos, video/mp4) and its picture (channel_video_thumbs) go the same way.
export async function uploadChannelPostPhoto(auth: ReadCredentials, uid: string, target: { channelId: string; postId: string; sha256: string; md5: string },
  photo: PostPhotoRecord, signal: AbortSignal, saveSession: (session: string) => Promise<void>, validate: () => void, moved: (bytes: number) => void = () => {}, allowed: () => Promise<void> = async () => {}): Promise<void> {
  const path = channelPostUploadPath(target.channelId, photo), size = photo.bytes.byteLength, type = photo.contentType
  const request = async (url: string, init: { method: string; headers?: Record<string, string>; body?: string | Uint8Array }): Promise<Response> => {
    validate(); signal.throwIfAborted(); await allowed()
    const bounded = AbortSignal.any([signal, auth.signal, AbortSignal.timeout(65000)])
    const credentials = await auth.authorize(bounded, false)
    validate(); bounded.throwIfAborted()
    const response = await morseFetch(url, { ...init, body: typeof init.body === 'string' ? init.body : init.body ? new Uint8Array(init.body) : undefined,
      signal: bounded, redirect: 'error', credentials: 'omit', cache: 'no-store', headers: { ...init.headers,
        Authorization: `Firebase ${credentials.idToken}`, 'X-Firebase-AppCheck': credentials.appCheckToken } })
    if ([401, 403].includes(response.status)) { await response.body?.cancel(); throw new UploadRefused(tr('사진 업로드 권한을 확인하지 못했습니다. 채널 권한과 연결을 확인해 주세요.')) }
    return response
  }
  let session = photo.session ? channelPostPhotoSession(photo.session, target.channelId, photo) : '', offset = 0
  if (session) {
    const query = await request(session, { method: 'POST', headers: { 'X-Goog-Upload-Command': 'query' } })
    const state = query.headers.get('X-Goog-Upload-Status'), received = query.headers.get('X-Goog-Upload-Size-Received')
    await query.body?.cancel()
    if ([404, 410].includes(query.status)) session = ''
    else {
      if (query.status !== 200 || !['active', 'final'].includes(state ?? '') || !received || !/^\d+$/.test(received)) throw new Error(tr('사진 업로드 위치를 확인하지 못했습니다.'))
      offset = Number(received)
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > size || (state !== 'final' && offset !== size && offset % chunkBytes)) throw new Error(tr('사진을 올리지 못했어요. 연결을 확인하고 다시 시도해 주세요.'))
      if (state === 'final') {
        if (offset !== size) throw new Error(tr('사진을 올리지 못했어요. 연결을 확인하고 다시 시도해 주세요.'))
        return
      }
    }
  }
  if (!session) {
    const start = await request(`https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o?name=${encodeURIComponent(path)}`, {
      method: 'POST', headers: { 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(size), 'X-Goog-Upload-Header-Content-Type': type, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ name: path, contentType: type, metadata: { ownerUid: uid, postId: target.postId, channelId: target.channelId, morseUploadId: photo.id, morseSourceSHA256: target.sha256 } })
    })
    const raw = start.headers.get('X-Goog-Upload-URL')
    await start.body?.cancel()
    if (start.status !== 200 || start.headers.get('X-Goog-Upload-Status') !== 'active' || !raw) throw new Error(tr('사진 업로드를 시작하지 못했습니다.'))
    session = channelPostPhotoSession(raw, target.channelId, photo)
    await saveSession(session) // No bytes before the resumable identity is stored.
    offset = 0
  }
  for (let piece = chunkBytes; ;) {
    moved(offset)
    const end = Math.min(size, offset + piece), final = end === size, began = performance.now()
    const part = await request(session, { method: 'POST', headers: { 'X-Goog-Upload-Offset': String(offset),
      'X-Goog-Upload-Command': end === offset ? 'finalize' : final ? 'upload, finalize' : 'upload' }, body: photo.bytes.subarray(offset, end) })
    const uploaded = part.headers.get('X-Goog-Upload-Status')
    if (part.status !== 200 || uploaded !== (final ? 'final' : 'active')) { await part.body?.cancel(); throw new Error(tr('사진 업로드가 중단되었습니다. 연결을 확인한 뒤 다시 게시해 주세요.')) }
    if (!final) {
      await part.body?.cancel(); offset = end
      const took = performance.now() - began
      piece = took < quickMs ? Math.min(mostBytes, piece * 2) : took > slowMs ? Math.max(chunkBytes, piece / 2) : piece
      continue
    }
    const stored = await json(part), custom = object(stored.metadata ?? {})
    if (stored.bucket !== storageBucket || stored.name !== path || stored.contentType !== type || Number(stored.size) !== size || stored.md5Hash !== target.md5 ||
      custom.ownerUid !== uid || custom.postId !== target.postId) throw new UploadRefused(tr('올린 사진의 내용이나 소유 정보가 다릅니다. 게시 기록을 닫고 다시 시도해 주세요.'))
    break
  }
  validate(); signal.throwIfAborted()
}
