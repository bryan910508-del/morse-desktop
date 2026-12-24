import type { ClientUnaryCall, Metadata, ServiceError } from '@grpc/grpc-js'
import { status } from '@grpc/grpc-js'
import type { ReactionSettingsPatch } from '../../shared/reaction-settings'
import { database, documents, timestamp, type FirestoreDocument, type WireObject } from './firestore-values'
import { notifyChangeWrite, notifyDocumentName, notifyNeedsProfile } from './notify-document'
import { tr } from '../../shared/i18n'

export class ReactionSettingsWriteFailure extends Error {
  constructor(readonly uncertain: boolean) { super(uncertain ? tr('반응 알림 설정 저장 결과를 확인하지 못했습니다. 잠시 후 다시 확인해 주세요.') : tr('반응 알림 설정을 저장하지 못했습니다.')) }
}
interface CommitClient {
  commit(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall
}
// B545 §5: only the changed fields of users/{uid}/settings/notify.reactions, as the phones merge them (iOS
// MorseNotifySettingsStore.set(["reactions.messages": …])): one commit with an update mask, the document made when there
// is none, nothing else of it touched — no transaction (this project's database refuses them).
export function reactionSettingsWrite(uid: string, patch: ReactionSettingsPatch): WireObject {
  const fields: Record<string, WireObject> = {}
  for (const [key, value] of Object.entries(patch)) fields[key] = typeof value === 'boolean' ? { booleanValue: value } : { stringValue: value }
  return { update: { name: `${documents}/users/${uid}/settings/notify`, fields: { reactions: { mapValue: { fields } } } },
    updateMask: { fieldPaths: Object.keys(fields).map(key => `reactions.${key}`) } }
}
export async function writeReactionSettings(client: CommitClient, auth: Metadata, uid: string, patch: ReactionSettingsPatch, signal: AbortSignal,
  read: (path: string) => Promise<FirestoreDocument | null>): Promise<void> {
  if (signal.aborted || !Object.keys(patch).length) throw new ReactionSettingsWriteFailure(false)
  await writeNotifyChange(client, auth, uid, reactionSettingsWrite(uid, patch), signal, read, uncertain => new ReactionSettingsWriteFailure(uncertain))
}
// Backlog #338 ② (notify-document.ts): the notify document read first — made whole where there is none, filled where an earlier
// Desktop made it in part, else the change alone — and written with that state as its precondition (no transaction: this
// database refuses them). A precondition another device beat is read and written once more. Reads that fail write nothing.
export async function writeNotifyChange(client: CommitClient, auth: Metadata, uid: string, change: WireObject, signal: AbortSignal,
  read: (path: string) => Promise<FirestoreDocument | null>, failure: (uncertain: boolean) => Error): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    let write: WireObject | null
    try {
      const existing = await read(notifyDocumentName(uid))
      const user = notifyNeedsProfile(existing) ? await read(`${documents}/users/${uid}`) : null
      write = notifyChangeWrite(change, existing, user)
    } catch { throw failure(false) }
    if (!write) throw failure(false)
    try { await commitNotifyWrite(client, auth, write, signal, failure); return }
    catch (error) {
      const code = (error as { grpcCode?: number }).grpcCode
      if (attempt === 0 && (code === status.ALREADY_EXISTS || code === status.FAILED_PRECONDITION || code === status.NOT_FOUND)) continue
      throw error
    }
  }
}
// One write to users/{uid}/settings/notify in one commit. A refusal the server gave for certain is not uncertain (its code is
// kept, grpcCode); anything else (cancelled, cut off, an odd answer) may have been written.
export async function commitNotifyWrite(client: CommitClient, auth: Metadata, write: WireObject, signal: AbortSignal, failure: (uncertain: boolean) => Error): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true; signal.removeEventListener('abort', cancel)
      if (error) reject(error); else resolve()
    }
    const cancel = (): void => { call.cancel(); finish(failure(true)) }
    const call = client.commit({ database, writes: [write] }, auth, { deadline: new Date(Date.now() + 30000) }, (error, response) => {
      if (error) {
        const definite = [status.ABORTED, status.ALREADY_EXISTS, status.FAILED_PRECONDITION, status.INVALID_ARGUMENT, status.NOT_FOUND, status.PERMISSION_DENIED, status.UNAUTHENTICATED].includes(error.code)
        finish(Object.assign(failure(!definite), { grpcCode: error.code })); return
      }
      try {
        if (!Array.isArray(response.writeResults) || response.writeResults.length !== 1 || !response.commitTime) throw new Error('Invalid notify settings commit')
        timestamp(response.commitTime, ''); finish()
      } catch { finish(failure(true)) }
    })
    signal.addEventListener('abort', cancel, { once: true }); if (signal.aborted) cancel()
  })
}
// #113 ② (contracts/invite-mutual-contact.md §3): users/{uid}/settings/notify.contactJoined.muted alone — whether the
// phones' «… joined by your invite» notice (inviteJoined) is off. Written as every notify change is (#338 ②, writeNotifyChange):
// read first, so a document there is none of is made whole, never holding contactJoined alone.
export class ContactJoinedWriteFailure extends Error {
  constructor(readonly uncertain: boolean) { super(uncertain ? tr('초대 알림 설정 저장 결과를 확인하지 못했습니다. 잠시 후 다시 확인해 주세요.') : tr('초대 알림 설정을 저장하지 못했습니다.')) }
}
export function contactJoinedWrite(uid: string, muted: boolean): WireObject {
  return { update: { name: `${documents}/users/${uid}/settings/notify`, fields: { contactJoined: { mapValue: { fields: { muted: { booleanValue: muted } } } } } },
    updateMask: { fieldPaths: ['contactJoined.muted'] } }
}
export async function writeContactJoined(client: CommitClient, auth: Metadata, uid: string, muted: boolean, signal: AbortSignal,
  read: (path: string) => Promise<FirestoreDocument | null>): Promise<void> {
  if (signal.aborted) throw new ContactJoinedWriteFailure(false)
  await writeNotifyChange(client, auth, uid, contactJoinedWrite(uid, muted), signal, read, uncertain => new ContactJoinedWriteFailure(uncertain))
}
