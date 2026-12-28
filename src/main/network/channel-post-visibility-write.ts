import type { ClientUnaryCall, Metadata, ServiceError } from '@grpc/grpc-js'
import { status } from '@grpc/grpc-js'
import { postVisibilityRequest, type PostVisibilityRequest } from '../../shared/channel-post-visibility'
import { channelPostRevision } from '../media/channel-post-media-document'
import { editablePostText } from './channel-post-text-write'
import { database, documents, documentVersion, stringField, timestamp, type FirestoreDocument, type WireObject } from './firestore-values'
import { object } from '../../shared/validation'
import { storedAudience } from '../../shared/post-audience'
import { tr } from '../../shared/i18n'
export interface PostVisibilitySource { channel: FirestoreDocument; post: FirestoreDocument }
export class ChannelPostVisibilityFailure extends Error {
  constructor(readonly uncertain: boolean) { super(uncertain ? tr('저장됐는지 확인하지 못했어요. 다시 열어 확인해 주세요.') : tr('저장하지 못했어요. 그사이 바뀌었거나 권한이 없어졌을 수 있어요. 다시 열어 확인해 주세요.')) }
}
export function validatePostVisibility(uid: string, request: PostVisibilityRequest, source: PostVisibilitySource): void {
  const { channel, post } = source
  if (channel.name !== `${documents}/channels/${request.channelId}` || !channel.updateTime || documentVersion(channel) !== request.channelVersion || stringField(channel.fields, 'ownerId', 160) !== uid || channel.fields.isPublic?.booleanValue !== request.publicChannel ||
    post.name !== `${channel.name}/posts/${request.postId}` || !post.updateTime || channelPostRevision(post) !== request.revision || stringField(post.fields, 'channelId', 160) !== request.channelId || stringField(post.fields, 'authorId', 160) !== uid || !['public', 'subscribers'].includes(post.fields.visibility?.stringValue as string) || storedAudience({ visibility: post.fields.visibility!.stringValue as 'public' | 'subscribers', openToAll: post.fields.openToAll?.booleanValue === true }) !== request.previous || editablePostText(post) === null) throw new ChannelPostVisibilityFailure(false)
}
interface CommitClient { commit(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall }
export async function writeChannelPostVisibility(client: CommitClient, auth: Metadata, uid: string, input: PostVisibilityRequest, source: PostVisibilitySource, signal: AbortSignal): Promise<void> {
  const request = postVisibilityRequest(input)
  if (signal.aborted) throw new ChannelPostVisibilityFailure(false)
  validatePostVisibility(uid, request, source)
  const { channel, post } = source
  // #993 (contract, last part): only a post whose author was asked is opened to everyone. The file of one from before may say where and with what it was
  // taken, and a share copies it as it is.
  if (request.next === 'open' && typeof post.fields.openToAll?.booleanValue !== 'boolean') throw new ChannelPostVisibilityFailure(false)
  // #77 (review 11-27 20:5x): who sees the post changes, not what it says — no `editedAt`, so it does not read «수정됨»
  // (Telegram marks an edit of the words or media, history_view_bottom_info.cpp:486-500, and has no audience to change).
  // #993: the choice is written with it, and taken back with it.
  const chosen = request.next === 'open' ? { openToAll: { booleanValue: true } } : request.previous === 'open' && request.next === 'subscribers' ? { openToAll: { booleanValue: false } } : {}
  const fields = { visibility: { stringValue: request.next === 'subscribers' ? 'subscribers' : 'public' }, ...chosen }
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: ChannelPostVisibilityFailure): void => { if (settled) return; settled = true; signal.removeEventListener('abort', cancel); if (error) reject(error); else resolve() }
    const cancel = (): void => { call.cancel(); finish(new ChannelPostVisibilityFailure(true)) }
    const call = client.commit({ database, writes: [
      { update: { name: post.name, fields }, updateMask: { fieldPaths: Object.keys(fields) }, currentDocument: { updateTime: post.updateTime } },
      { update: { name: channel.name, fields: { isPublic: channel.fields.isPublic } }, updateMask: { fieldPaths: ['isPublic'] }, currentDocument: { updateTime: channel.updateTime } }
    ] }, auth, { deadline: new Date(Date.now() + 30000) }, (error, response) => {
      if (error) { finish(new ChannelPostVisibilityFailure(![status.ABORTED, status.ALREADY_EXISTS, status.FAILED_PRECONDITION, status.INVALID_ARGUMENT, status.NOT_FOUND, status.PERMISSION_DENIED, status.UNAUTHENTICATED].includes(error.code))); return }
      try {
        if (!Array.isArray(response.writeResults) || response.writeResults.length !== 2 || !response.commitTime) throw new Error('Incomplete visibility commit')
        timestamp(response.commitTime, ''); for (const result of response.writeResults) timestamp(object(object(result).updateTime), ''); finish()
      } catch { finish(new ChannelPostVisibilityFailure(true)) }
    })
    signal.addEventListener('abort', cancel, { once: true }); if (signal.aborted) cancel()
  })
}
