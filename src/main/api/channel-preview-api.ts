import { callMorseFunction, MorseCallableFailure, noSuchFunction } from '../network/morse-callable'
import type { ReadCredentials } from '../network/firestore-rpc'
import type { PublicChannelMetadata } from '../../shared/channel-public-preview'
import { tr } from '../../shared/i18n'

// Review 11-30 21:0x C (A8 S-a, contracts/A8-stage3-private-channel-doc.md §3–§4): what a channel is before joining it,
// from the server's previewMorseChannel (2-02, fe137a3c) — answered for a public channel, a member, its owner or admins.
// It carries no ownerInfo and no adminIds. Telegram asks messages.checkChatInvite the same way (TelegramCore
// JoinLink.swift:174-192): chatInvite before joining, chatInviteAlready once in.
export interface ChannelPreviewAnswer {
  channelId: string; title: string; about: string; photoURL: string; subscriberCount: number | null
  isPublic: boolean; requestNeeded: boolean; joined: boolean
}

export function channelPreviewAnswer(raw: Record<string, unknown>, channelId: string): ChannelPreviewAnswer {
  const text = (key: string, max: number): string => typeof raw[key] === 'string' ? (raw[key] as string).slice(0, max) : ''
  const flag = (key: string): boolean => { if (typeof raw[key] !== 'boolean') throw new Error(tr('채널을 찾지 못했습니다.')); return raw[key] as boolean }
  const title = text('title', 512)
  if (raw.channelId !== channelId || !title.trim()) throw new Error(tr('채널을 찾지 못했습니다.'))
  const count = raw.subscriberCount
  return {
    channelId, title, about: text('about', 10000), photoURL: text('photoURL', 10000),
    subscriberCount: typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null,
    isPublic: flag('isPublic'), requestNeeded: flag('requestNeeded'), joined: flag('joined')
  }
}

// A closed channel shown from the answer alone: no tags, no creation time and no posts, which only members read; joining
// it sends a request when the answer says one is needed (joinMorseChannel answers «pending»).
export function closedChannelMetadata(answer: ChannelPreviewAnswer): PublicChannelMetadata {
  return { id: answer.channelId, version: '0:0', name: answer.title, description: answer.about, tags: null, subscriberCount: answer.subscriberCount,
    created: { seconds: 0, nanoseconds: 0, id: answer.channelId }, storedPostCount: null, access: answer.requestNeeded ? 'private' : 'invite' }
}

// One refusal, `not-found`, for a channel that is missing, closed without a way in, or whose invite ended (the server does
// not tell them apart).
export function previewMorseChannelFailure(error: unknown): Error {
  if (error instanceof MorseCallableFailure && error.delivery === 'answered') {
    // notFound: the one refusal, which a profile's channel card answers by hiding itself (review 12-01 02:1x ②).
    if (error.status === 'NOT_FOUND' || error.status === 'PERMISSION_DENIED' || error.status === 'INVALID_ARGUMENT') return Object.assign(new Error(tr('채널을 찾지 못했습니다.')), { notFound: true as const })
    if (error.status === 'RESOURCE_EXHAUSTED') return new Error(tr('잠시 후 다시 시도해 주세요.'))
  }
  return new Error(tr('채널 링크를 열지 못했습니다.'))
}

// #590: an invitation's code goes with the question, or the server answers a closed channel as one that is not there (tdesktop
// asks messages.checkChatInvite by the link's hash, api_chat_invite.cpp CheckChatInvite).
// null: the server has no such function yet (0.241.63 comes out before 2-02) — the caller reads the channel's document as it did before.
export async function previewMorseChannel(auth: ReadCredentials, channelId: string, signal: AbortSignal, inviteCode?: string): Promise<ChannelPreviewAnswer | null> {
  let raw: Record<string, unknown>
  try { raw = await callMorseFunction(auth, 'previewMorseChannel', { channelId, ...(inviteCode ? { inviteCode } : {}) }, signal) }
  catch (error) { if (noSuchFunction(error)) return null; throw previewMorseChannelFailure(error) }
  return channelPreviewAnswer(raw, channelId)
}
