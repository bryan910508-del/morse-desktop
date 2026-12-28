// #1096: data at its ends, one set for the three apps (reports/desktop/2026-12-27-extreme-data.md).
//   ?far=long    names of 128 letters      ?far=word   one word of 128 letters, no space to break at
//   ?far=emoji   names of emoji only       ?far=arabic names written from right to left
//   ?far=mixed   each name one of the four, by what it was; what is told of oneself empty there
// Every one of them has 12,345 unread, 1,234,567 subscribers and a channel's text with a long address.
const fill = (part: string, length = 128): string => part.repeat(Math.ceil(length / part.length)).slice(0, length).trim()
export const farNames = {
  long: fill('이름이 아주 길어서 한 줄에 다 들어가지 않는 사람과 채널 '),
  word: fill('Donaudampfschifffahrtselektrizitaetenhauptbetriebswerkbauunterbeamtengesellschaft'),
  emoji: '👨‍👩‍👧‍👦🏳️‍🌈👩🏽‍🚀🇰🇷❤️‍🔥🧑🏿‍🤝‍🧑🏻👁️‍🗨️🫱🏻‍🫲🏿',
  arabic: 'محمد عبد الرحمن بن خالد الشريف'
} as const
export type FarKind = keyof typeof farNames | 'mixed'
export const farAddress = `https://example.com/${fill('path-without-any-space/', 220)}?q=${fill('0123456789', 60)}`
export const farUnread = 12_345, farSubscribers = 1_234_567
const names = /^(name|title|displayName|originalName|senderName|authorName|peerName|channelName|groupName|forwardedFrom|fromName|parentAuthorName)$/
const kinds = Object.keys(farNames) as (keyof typeof farNames)[]
const pick = (kind: FarKind, was: string): string => farNames[kind === 'mixed' ? kinds[[...was].reduce((sum, letter) => sum + letter.codePointAt(0)!, 0) % 4]! : kind]
// A category's name is short by itself. The room that is opened has nothing unread: the mock has no place to open it at.
export function far<T>(value: T, kind: FarKind, key = ''): T {
  if (typeof value === 'string') {
    if (names.test(key) && value && value.length < 60 && !/^(data|blob|https?):/.test(value)) return (/\.\w{2,4}$/.test(value) ? `${pick(kind, value).slice(0, 100)}${/\.\w{2,4}$/.exec(value)![0]}` : pick(kind, value)) as T
    if (key === 'text' && value.includes('example.com/docs')) return `자료는 ${farAddress} 에 있어요` as T
    if (key === 'description' && value) return (kind === 'mixed' ? '' : `${pick(kind, value)}\n${farAddress}`) as T
    return value
  }
  if (typeof value === 'number') return ((key === 'unreadCount' || key === 'unread') && value >= 0 ? farUnread : key === 'subscriberCount' || key === 'memberCount' ? farSubscribers : /^(likeCount|storedCount|commentCount|viewCount|postCount)$/.test(key) ? farSubscribers : value) as T
  if (Array.isArray(value)) return value.map(each => far(each, kind)) as T
  if (value && Object.getPrototypeOf(value) === Object.prototype) return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, name === 'media' || name === 'attachments' || name === 'categories' || (name === 'unreadCount' && (value as { id?: unknown }).id === 'harness-chat') ? each : far(each, kind, name)])) as T
  return value
}
