// #161 stage 2 (plan reports/desktop/2026-12-03-plan-161-stage2-desktop.md): what each cached object is, so the cache is
// told and cleared by type as tdesktop's local storage box does (settings_local_storage.cpp:1911-1918) — its size and time
// stay one (contracts/cache-limits.md). Rows written before this are «other».
export type MediaCacheType = 'photo' | 'video' | 'voice' | 'file' | 'sticker' | 'channel' | 'story' | 'other'
export const mediaCacheTypes: readonly MediaCacheType[] = ['photo', 'video', 'voice', 'file', 'sticker', 'channel', 'story', 'other']
export function isMediaCacheType(value: unknown): value is MediaCacheType { return typeof value === 'string' && (mediaCacheTypes as readonly string[]).includes(value) }
// An attachment's kind (shared/media.ts AttachmentKind) as a cache type.
export function cacheTypeOf(kind: string | undefined): MediaCacheType {
  return kind === 'image' ? 'photo' : kind === 'video' || kind === 'voice' || kind === 'file' || kind === 'sticker' ? kind : 'other'
}
