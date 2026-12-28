import type { ContactProfileSnapshot } from '../../../shared/contacts'
import type { ParticipantsSnapshot } from '../../../shared/participants'
import type { SearchSnapshot } from '../../../shared/search'

// #1195 (the user, 12-28: «정보 켜고 앱 늘렸다 켜면 계속 사진 로딩되는데»): what the info column showed of a person, a group and a room's shared media, so the
// column opened again is drawn whole in the frame it opens, as kept-views.ts does for a room and tdesktop for the Info::Memento it holds; main's answer is
// applied over it. In memory only, the last few; the lock and an account change forget them.
const most = 12
class Kept<T> {
  private readonly items = new Map<string, T>()
  keep(key: string, value: T): void {
    this.items.delete(key); this.items.set(key, value)
    for (const oldest of this.items.keys()) { if (this.items.size <= most) break; this.items.delete(oldest) }
  }
  drop(key: string): void { this.items.delete(key) }
  get(key: string): T | null { return this.items.get(key) ?? null }
  clear(): void { this.items.clear() }
}
// `pictures` are images of their own (kept-channels.ts shownPictures): while one is held, the same address drawn again is there at once.
type Pictures = readonly { src: string }[]
export interface KeptProfile { profile: ContactProfileSnapshot; photo: string | null; pictures: Pictures }
export interface KeptGroup { group: ParticipantsSnapshot; cover: string | null; pictures: Pictures }
export interface KeptShared { snapshot: SearchSnapshot; pictures: Pictures }
export const keptProfiles = new Kept<KeptProfile>(), keptGroups = new Kept<KeptGroup>(), keptShared = new Kept<KeptShared>()
export const panelKey = (accountUid: string, id: string): string => `${accountUid}\n${id}`
export function forgetKeptPanels(): void { keptProfiles.clear(); keptGroups.clear(); keptShared.clear() }

export function heldPicture(src: string | null, before?: Pictures): Pictures { if (src && before?.[0]?.src === src) return before; if (!src || typeof Image === 'undefined') return []; const held = new Image(); held.src = src; return [held] }

// What a cover draws while its picture is on its way: the one it drew last, unless there is none any more.
export function coverWhile(url: string | null, coming: boolean, last: string | null): string | null { return url ?? (coming ? last : null) }
