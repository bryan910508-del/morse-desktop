import { searchFold } from './search'
// B49 (Telegram: a contact whose chat left the list goes to contactsNoChatsList, data_session.cpp:5771-5775, and the
// chat-list search shows that list too, dialogs_inner_widget.cpp:4335): searching the chat list also finds the people
// with no row in it — a 1:1 that left the list (nothing left after a delete for everyone, or hidden here), contact or
// not, and a contact with no 1:1 at all. Each person once; a row of the list or a new chat already shown wins.
export interface UnlistedDirect { chatId: string; peerUid: string; title: string }
export interface NoChatPerson { uid: string; title: string; chatId: string | null; official?: import('./model').OfficialKind }
export function peopleWithoutRows(input: {
  matches(title: string): boolean
  query: string
  listedPeers: ReadonlySet<string>
  pendingPeers: ReadonlySet<string>
  unlisted: readonly UnlistedDirect[]
  contacts: readonly { uid: string; name: string; originalName?: string; userId?: string; idShown?: boolean; official?: import('./model').OfficialKind }[]
  self: string
}, limit = 50): NoChatPerson[] {
  const out: NoChatPerson[] = [], seen = new Set<string>([...input.listedPeers, ...input.pendingPeers, input.self])
  for (const room of input.unlisted) {
    if (seen.has(room.peerUid) || !input.matches(room.title)) continue
    seen.add(room.peerUid); out.push({ uid: room.peerUid, title: room.title, chatId: room.chatId })
  }
  for (const contact of input.contacts) {
    if (seen.has(contact.uid) || !contact.name || !peerSearchWords(contact.name, contact, input.query).some(input.matches)) continue
    seen.add(contact.uid); out.push({ uid: contact.uid, title: contact.name, chatId: null, ...(contact.official ? { official: contact.official } : {}) })
  }
  return out.slice(0, limit)
}

// P2 gaps 11-27 second round ⑥: the words a person is found by in the chat list — the name the row shows (this account's
// name for them), their own name when that differs, and their Morse ID with and without «@», as tdesktop indexes a user
// under name(), nameOrPhone when renamed and username() (data/data_peer.cpp:1081-1103 PeerData::fillNames).
// #595 (iOS 428c08204 MorseShownUserId): an ID the person's row masks is found by the whole of it only, which tells no more than a
// look-up by ID does; found by a part of it, it could be read out letter by letter. Telegram has no such case: a username is public.
export function peerSearchWords(title: string, person: { originalName?: string; userId?: string; idShown?: boolean } | undefined, query: string): string[] {
  const words = [title]
  const own = person?.originalName?.trim()
  if (own && own !== title) words.push(own)
  const id = person?.userId?.trim().replace(/^@+/, '')
  if (id && (person!.idShown || searchFold(id) === searchFold(query).replace(/^@+/, ''))) words.push(id, `@${id}`)
  return words
}

// P2 gaps-41 C1 (data/data_peer.cpp:1081-1103 fillNames): a contact in a box that lists contacts is found as in the chat list — by
// the name shown, their own name and their Morse ID (peerSearchWords); nothing typed, every contact.
export function contactMatches(contact: { displayName: string; originalName?: string; userId?: string; idShown?: boolean }, query: string): boolean {
  return peerSearchWords(contact.displayName, contact, query).some(word => wordsMatch(word, query))
}
// P2 gaps-66 S3 (dialogs_indexed_list.cpp:259-270): each word of the query on its own, in any order, anywhere in the text (gaps-10
// kept «anywhere» on purpose); nothing typed matches everything.
export function wordsMatch(text: string, query: string): boolean {
  const words = searchFold(query).split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const folded = searchFold(text)
  return words.every(word => folded.includes(word))
}
