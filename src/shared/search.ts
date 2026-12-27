import type { MessageKind, MessagePosition } from './model'
import { tr } from './i18n'

// senderId: a chat's result only (gaps-11 #13 — its sender's picture); an inquiry's carries none.
export interface SearchHit { id: string; position: MessagePosition; sender: string; senderId?: string; kind: MessageKind; snippet: string; message?: import('./model').ChatMessage }
// Telegram's shared media filters (InputMessagesFilterPhotoVideo / Document / Url / RoundVoice) and iOS ProfileView's
// 미디어·파일·링크 tabs; #81 ⓓ adds tdesktop's voice tab (Type::RoundVoiceFile — voice and round video messages).
export type SharedMediaFilter = 'media' | 'files' | 'links' | 'voice'
export function sharedMediaFilter(value: unknown): SharedMediaFilter {
  if (value !== 'media' && value !== 'files' && value !== 'links' && value !== 'voice') throw new Error(tr('보기를 다시 선택해 주세요.'))
  return value
}
export interface SearchSnapshot {
  id: string
  query: string
  revision: number
  status: 'loading' | 'ready' | 'error' | 'closed'
  hits: SearchHit[]
  scanned: number
  hasMore: boolean
  limited: boolean
  message: string
}
export function searchText(value: string): string { return value.normalize('NFC').replace(/\s+/gu, ' ').trim() }
export function searchFold(value: string): string { return searchText(value).toLowerCase() }
export function searchQuery(value: unknown): string {
  if (typeof value !== 'string' || value.length > 200) throw new Error(tr('검색어는 200자까지 입력할 수 있습니다.'))
  const query = searchText(value)
  if (!query) throw new Error(tr('검색어를 입력해 주세요.'))
  return query
}
// backlog #77: the files and links tabs take a search, the photos and videos do not (tdesktop data_shared_media.cpp:88-96
// SharedMediaAllowSearch: File, Link). Their words may be empty — the whole tab — and are kept as a chat search's.
// tdesktop SharedMediaAllowSearch (data_shared_media.cpp:88-96): files, music, links and polls take a search; photos and the
// voice list (RoundVoiceFile) do not — so #81 ⓓ's «음성» tab has no search field (2-04 rehearsal merge fit).
export function sharedMediaSearchable(filter: SharedMediaFilter): boolean { return filter === 'files' || filter === 'links' }
export function sharedMediaQuery(value: unknown): string {
  if (value === undefined || value === '') return ''
  if (typeof value !== 'string' || value.length > 200) throw new Error(tr('검색어는 200자까지 입력할 수 있습니다.'))
  return searchText(value)
}
