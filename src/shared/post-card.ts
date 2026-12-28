import { backgroundImageInfo } from './background-photo-bytes'
import type { ChannelHomeImage } from './channel-home'
import type { GroupPhotoImage } from './group-photo'
import { tr } from './i18n'

// #993 (contracts/993-share-channel-post.md ㉡): a channel's post for its subscribers only, shared into a chat. The message is an ordinary text —
// the channel's name and the post's address, which older apps, the chat list and notifications show — and the server alone writes `postCard`
// beside it: no words of the post, no address of its picture, only a picture of at most 24 pixels, blurred already.
export type PostCardKind = 'image' | 'video' | 'audio' | 'text'
// `photo` is the channel's own photo as the server names it, '' without one; `blur` a JPEG in base64, '' for a post with no picture.
export interface PostCard { channelId: string; postId: string; channelName: string; photo: string; isPublic: boolean; kind: PostCardKind; blur: string }
const kinds: readonly unknown[] = ['image', 'video', 'audio', 'text']
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value)
const maxBlur = 1500, maxPhoto = 2048

// The card, or null: another version, or a shape that does not fit, leaves the message the text it carries.
export function postCardFrom(raw: unknown): PostCard | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const card = raw as Record<string, unknown>, { channelId, postId, channelName, isPublic, kind, channelPhoto, blur } = card
  if (card.v !== 1 || !id(channelId) || !id(postId) || typeof channelName !== 'string' || !channelName.trim() || channelName.length > 512 || typeof isPublic !== 'boolean' || !kinds.includes(kind)) return null
  return { channelId, postId, channelName: channelName.trim(), photo: typeof channelPhoto === 'string' && channelPhoto.length <= maxPhoto ? channelPhoto : '', isPublic, kind: kind as PostCardKind,
    blur: typeof blur === 'string' && blur.length <= maxBlur && /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(blur) ? blur : '' }
}
// Width over height of the blurred picture, read from the JPEG itself so that its place is right before it is drawn; null without one.
export function postCardRatio(blur: string): number | null {
  try { const { width, height } = backgroundImageInfo(Uint8Array.from(atob(blur), char => char.charCodeAt(0))); return width / height } catch { return null }
}
export const postCardText = (): string => tr('채널에서 공유한 게시물')

// How this account stands with the channel of a card on screen (contracts/993 ㉢). `unknown` until the server has said.
export type PostCardStanding = 'unknown' | 'none' | 'requested' | 'subscriber'
export interface PostCardView {
  channelId: string; postId: string; standing: PostCardStanding
  // The channel's photo, and for a subscriber the post itself: its first picture and its words, or that it is gone.
  avatar: GroupPhotoImage | null; gone: boolean; picture: ChannelHomeImage | null; text: string
}
export const postCardKey = (card: { channelId: string; postId: string }): string => `${card.channelId}/${card.postId}`
// The cards on screen, as the window names them; the photo's address goes back to be read by the main process, which checks whose it is. `own` is one
// this account sent: it stays as the friend sees it, so the post is not read for it.
export interface ShownPostCard { channelId: string; postId: string; photo: string; own: boolean }
export const maxShownPostCards = 24
export function shownPostCards(raw: unknown): ShownPostCard[] {
  if (!Array.isArray(raw) || raw.length > maxShownPostCards) throw new Error(tr('잘못된 요청입니다.'))
  return raw.map(item => {
    const card = item as Partial<ShownPostCard> | null
    if (!card || !id(card.channelId) || !id(card.postId) || typeof card.photo !== 'string' || card.photo.length > maxPhoto || typeof card.own !== 'boolean') throw new Error(tr('잘못된 요청입니다.'))
    return { channelId: card.channelId, postId: card.postId, photo: card.photo, own: card.own }
  })
}
