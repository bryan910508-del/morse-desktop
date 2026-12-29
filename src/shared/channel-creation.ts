import { backgroundPhotoId } from './chat-background'
import { validChatTitle } from './chat-title'
import { identifier, object } from './validation'
import { tr } from './i18n'
// joinPolicy (#1215): only where the owner asks to be asked first; without it people join at once.
export interface ChannelCreationPrepare { id: string; name: string; description: string; joinPolicy?: 'approval' }
export interface ChannelCreationOwner { ownerId: string; profileVersion: string; ownerInfo: { userId: string; displayName: string; photoURL: string; publicKey: string } }
// command (#564): asked of the server's createMorseChannel, `id` its requestId; the server gives the channel its id.
export interface ChannelCreationRequest extends ChannelCreationPrepare, ChannelCreationOwner { command?: true }
// earlier: the one an unanswered press had asked for, not as it is written now.
export interface MadeChannel { channelId: string; earlier: boolean }
export type ChannelCreationState = 'prepared' | 'submitted' | 'confirmed' | 'rejected'
export interface PendingChannelCreation extends ChannelCreationRequest { state: ChannelCreationState }
export interface ChannelCreationObservation { outcome: 'matching' | 'different' | 'absent' | 'unavailable'; discussion: 'none' | 'known' | 'unknown' | 'unobserved'; observedAt: number }
export interface ChannelCreationSnapshot {
  observation: ChannelCreationObservation | null; canCheck: boolean
  status: 'loading' | 'ready' | 'error'; busy: boolean; canPrepare: boolean; canSend: boolean; message: string
  pending: (ChannelCreationPrepare & { state: ChannelCreationState; ownerName: string }) | null
}
export interface ChannelCreationAction { id: string; state: ChannelCreationState; action: 'send' | 'dismiss' | 'check' }
const fail = (): never => { throw new Error(tr('채널 이름은 1~128자, 소개는 500자 이내로 입력하고 현재 소유자 정보를 확인해 주세요.')) }
export function channelCreationPrepare(raw: unknown): ChannelCreationPrepare {
  const v = object(raw)
  if (Object.keys(v).some(k => !['id', 'name', 'description', 'joinPolicy'].includes(k)) || (v.joinPolicy !== undefined && v.joinPolicy !== 'approval') || !validChatTitle(v.name) || typeof v.description !== 'string' || v.description.length > 500) return fail()
  return { id: backgroundPhotoId(v.id), name: v.name, description: v.description, ...(v.joinPolicy ? { joinPolicy: 'approval' as const } : {}) }
}
export function channelCreationRequest(raw: unknown): ChannelCreationRequest {
  const v = object(raw), owner = object(v.ownerInfo)
  if (Object.keys(v).some(k => !['id', 'name', 'description', 'ownerId', 'profileVersion', 'ownerInfo', 'command', 'joinPolicy'].includes(k)) || (v.command !== undefined && v.command !== true) ||
    typeof v.profileVersion !== 'string' || !/^\d+:\d{1,9}$/.test(v.profileVersion) ||
    Object.keys(owner).some(k => !['userId', 'displayName', 'photoURL', 'publicKey'].includes(k))) return fail()
  for (const [key, max] of [['userId', 160], ['displayName', 512], ['photoURL', 10000], ['publicKey', 16000]] as const) if (typeof owner[key] !== 'string' || owner[key].length > max) return fail()
  if (!owner.userId || !(owner.displayName as string).trim()) return fail()
  return { ...channelCreationPrepare({ id: v.id, name: v.name, description: v.description, ...(v.joinPolicy === undefined ? {} : { joinPolicy: v.joinPolicy }) }), ownerId: identifier(v.ownerId), profileVersion: v.profileVersion,
    ownerInfo: { userId: owner.userId as string, displayName: owner.displayName as string, photoURL: owner.photoURL as string, publicKey: owner.publicKey as string }, ...(v.command ? { command: true as const } : {}) }
}
export function channelCreationAction(raw: unknown): ChannelCreationAction {
  const v = object(raw)
  if (Object.keys(v).some(k => !['id', 'state', 'action'].includes(k)) || !['prepared', 'submitted', 'confirmed', 'rejected'].includes(String(v.state)) || (v.action !== 'send' && v.action !== 'dismiss' && v.action !== 'check')) return fail()
  return { id: backgroundPhotoId(v.id), state: v.state as ChannelCreationState, action: v.action }
}
