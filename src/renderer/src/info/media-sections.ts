import { locale } from '../../../shared/i18n'
import type { SharedMediaFilter } from '../../../shared/search'

// P2 gaps-7 ★3 (tdesktop Info::Media::Provider::sectionTitle, info/media/info_media_provider.cpp:147-160 @42f8a36d4): the
// shared media list in sections — photos and videos, files and voice messages by month («2026년 11월»), links by day — each
// section where the list's next item falls in another month or day (this computer's time), in the list's own order.
export type SectionKind = 'month' | 'day'
export function sectionKindFor(filter: SharedMediaFilter): SectionKind {
  return filter === 'links' ? 'day' : 'month'
}
const keyOf = (time: number, kind: SectionKind): string => {
  const date = new Date(time)
  return kind === 'month' ? `${date.getFullYear()}-${date.getMonth()}` : `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}
export function sectionsOf<T>(items: readonly T[], time: (item: T) => number, kind: SectionKind): { key: string; at: number; items: T[] }[] {
  const out: { key: string; at: number; items: T[] }[] = []
  for (const item of items) {
    const at = time(item), key = keyOf(at, kind)
    const last = out.at(-1)
    if (last && last.key === key) last.items.push(item)
    else out.push({ key, at, items: [item] })
  }
  return out
}
const month = new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'long' })
const day = new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'long', day: 'numeric' })
export function sectionTitle(kind: SectionKind, at: number): string { return (kind === 'month' ? month : day).format(at) }
