import type { ClientUnaryCall, Metadata, ServiceError } from '@grpc/grpc-js'
import { status } from '@grpc/grpc-js'
import { randomUUID } from 'node:crypto'
import { identifier } from '../../shared/validation'
import { database, documents, type WireObject } from './firestore-values'
import { tr } from '../../shared/i18n'

// This account's «알림 끄기» / «보관» for a chat, in the document iOS MorseDialogMuteSync and Android
// AccountDialogPreferenceSync write: users/{uid}/settings/dialog_{chatId} with kind, chatId, isMuted, isArchived,
// operationId and updatedAt. The push functions (onChatMessageCreated) read isMuted before notifying this account,
// so the mute reaches the phone's notifications too; the room document everyone shares is not touched
// (Telegram: peer notification settings belong to the account, `updatePeerMuteSetting`).
export class DialogPreferenceWriteFailure extends Error {
  constructor(readonly uncertain: boolean) { super(uncertain ? tr('알림 설정 저장 결과를 확인하지 못했습니다.') : tr('알림 설정을 저장하지 못했습니다.')) }
}
interface CommitClient {
  commit(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall
}
// Backlog #82 (review 11-28 12:3x · 12:4x): the document is the phones' as much as this device's — muteUntil (seconds; 0x7fffffff
// for ever, iOS MorseNotifySettings.muteForever, Android NotifySettings.MUTE_FOREVER), sound and showPreviews are theirs —
// so Desktop writes only what it changed, through an updateMask over a document that exists: kind, chatId and operationId
// every time (the three apps listen by kind; the echo is matched by operationId), updatedAt by the server, and
// isArchived for an archive change, isMuted with muteUntil for a mute change (for ever when muting; deleted when unmuting,
// so the server, which reads muteUntil before isMuted, stops holding the pushes back). Where there is no document yet the
// masked write is NOT_FOUND and a whole one is made instead, only if still absent — with the five fields Android needs to
// read it at all (AccountDialogPreferenceSync.kt decode :194-196 · :222-226); made meanwhile by another device
// (ALREADY_EXISTS), the masked write goes once more.
const definite = new Set([status.PERMISSION_DENIED, status.UNAUTHENTICATED, status.FAILED_PRECONDITION, status.INVALID_ARGUMENT, status.NOT_FOUND, status.ALREADY_EXISTS])
export const muteForever = 0x7fffffff
// gaps-3 #10: a mute for a while carries its muteUntil (seconds, as the phones write a period); the chat's own sound off is
// sound "none" and on again removes it (iOS soundToggle, Sound.silent = "none"; Android Sound.NONE).
export type DialogPreferenceChange = 'archived' | 'muted' | 'sound'
export interface DialogPreferenceWrite { chatId: string; muted: boolean; archived: boolean; operationId?: string; changed: readonly DialogPreferenceChange[]; muteUntil?: number; silent?: boolean }
// What a chat's settings are, for the whole document made where there is none yet: the mute's end with it whatever was changed (review 12-24: an archive
// made there wrote an hour's mute as one for ever).
export const preferenceState = (flags: { muted: boolean; archived: boolean; mutedUntil?: number; silent?: boolean }): Pick<DialogPreferenceWrite, 'muted' | 'archived' | 'muteUntil' | 'silent'> =>
  ({ muted: flags.muted, archived: flags.archived, ...(flags.muted && flags.mutedUntil ? { muteUntil: flags.mutedUntil } : {}),
    // #1147: a sound chosen in an earlier run is told as it is now; written only when the sound is what changed.
    ...(flags.silent === undefined ? {} : { silent: flags.silent }) })
const stamp = [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]

// The masked write of what changed, and the whole document made when there is none.
export function dialogPreferenceWrites(name: string, chatId: string, input: Required<Pick<DialogPreferenceWrite, 'muted' | 'archived' | 'operationId' | 'changed'>> & Pick<DialogPreferenceWrite, 'muteUntil' | 'silent'>): { masked: WireObject; create: WireObject } {
  const until = input.muted ? input.muteUntil ?? muteForever : 0
  const common: Record<string, WireObject> = { kind: { stringValue: 'dialogPreference' }, chatId: { stringValue: chatId }, operationId: { stringValue: input.operationId } }
  const fields: Record<string, WireObject> = { ...common }, paths = Object.keys(common)
  if (input.changed.includes('archived')) { fields.isArchived = { booleanValue: input.archived }; paths.push('isArchived') }
  if (input.changed.includes('muted')) {
    fields.isMuted = { booleanValue: input.muted }; paths.push('isMuted', 'muteUntil')
    // In the mask and not in the fields: deleted.
    if (input.muted) fields.muteUntil = { integerValue: String(until) }
  }
  if (input.changed.includes('sound')) { paths.push('sound'); if (input.silent) fields.sound = { stringValue: 'none' } }
  const whole: Record<string, WireObject> = { ...common, isMuted: { booleanValue: input.muted }, isArchived: { booleanValue: input.archived },
    ...(input.muted ? { muteUntil: { integerValue: String(until) } } : {}), ...(input.changed.includes('sound') && input.silent ? { sound: { stringValue: 'none' } } : {}) }
  return {
    masked: { update: { name, fields }, updateMask: { fieldPaths: paths }, currentDocument: { exists: true }, updateTransforms: stamp },
    create: { update: { name, fields: whole }, currentDocument: { exists: false }, updateTransforms: stamp }
  }
}

export async function writeDialogPreference(client: CommitClient, auth: Metadata, uid: string, input: DialogPreferenceWrite, signal: AbortSignal, validate: () => void): Promise<void> {
  const chatId = identifier(input.chatId)
  identifier(uid)
  if (typeof input.muted !== 'boolean' || typeof input.archived !== 'boolean' || !Array.isArray(input.changed) || !input.changed.length
    || input.changed.some(item => item !== 'archived' && item !== 'muted' && item !== 'sound')
    || (input.muteUntil !== undefined && (!Number.isInteger(input.muteUntil) || input.muteUntil < 0 || input.muteUntil > muteForever))
    || (input.silent !== undefined && typeof input.silent !== 'boolean')) throw new DialogPreferenceWriteFailure(false)
  const name = `${documents}/users/${uid}/settings/dialog_${chatId}`
  const writes = dialogPreferenceWrites(name, chatId, { muted: input.muted, archived: input.archived, operationId: input.operationId ?? randomUUID(), changed: input.changed,
    ...(input.muteUntil !== undefined ? { muteUntil: input.muteUntil } : {}), ...(input.silent !== undefined ? { silent: input.silent } : {}) })
  const send = (write: WireObject): Promise<void> => {
    signal.throwIfAborted(); validate()
    return new Promise((done, reject) => {
      let settled = false
      const finish = (error: unknown): void => {
        if (settled) return
        settled = true; signal.removeEventListener('abort', cancel)
        if (error) reject(error); else done()
      }
      const cancel = (): void => { call.cancel(); finish(new DialogPreferenceWriteFailure(true)) }
      const call = client.commit({ database, writes: [write] }, auth, { deadline: new Date(Date.now() + 30000) }, error => finish(error))
      signal.addEventListener('abort', cancel, { once: true }); if (signal.aborted) cancel()
    })
  }
  const codeOf = (error: unknown): number | undefined => error && typeof error === 'object' ? (error as { code?: number }).code : undefined
  try {
    try { await send(writes.masked) }
    catch (error) {
      if (codeOf(error) !== status.NOT_FOUND) throw error
      try { await send(writes.create) }
      catch (made) { if (codeOf(made) !== status.ALREADY_EXISTS) throw made; await send(writes.masked) }
    }
  } catch (error) {
    if (error instanceof DialogPreferenceWriteFailure) throw error
    const code = codeOf(error)
    throw new DialogPreferenceWriteFailure(!(typeof code === 'number' && definite.has(code)))
  }
}
