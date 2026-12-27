// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// Review 12-02 17:3x (backlog #161 step 1, contracts/cache-limits.md): the account cache's size and how long it keeps what
// is not used, chosen by the person, as tdesktop's «Manage local storage» (settings/sections/settings_local_storage.cpp,
// the bars setupLimits :2047-2091, applied at once applyLimits :2093-). One size for the whole cache — Desktop keeps no
// separate big-file cache, so tdesktop's media bar has no counterpart — and one time. No imports: the preferences'
// defaults (model.ts) read the same value.
export interface CacheLimits { bytes: number; days: number }

const MB = 1024 * 1024
// TotalSizeLimitInMB (:83-88): 200 … 900 MB, then 1 … 10 GB.
export const cacheSizeSteps: readonly number[] = Array.from({ length: 18 }, (_, index) => (index < 8 ? (index + 2) * 100 : (index - 7) * 1024) * MB)
// TimeLimitInDays (:113-130): one to three weeks, one to twelve months (30 days each, give or take), then never (0, :132-137).
export const cacheDaySteps: readonly number[] = [
  ...Array.from({ length: 3 }, (_, index) => (index + 1) * 7),
  ...Array.from({ length: 12 }, (_, index) => {
    const month = index + 1
    return month * 30 + (month >= 12 ? 5 : month >= 10 ? 4 : month >= 8 ? 3 : month >= 7 ? 2 : month >= 5 ? 1 : month >= 3 ? 0 : month >= 2 ? -1 : 1)
  }),
  0,
]
// What Desktop kept until now (Storage::Cache::Database::Settings: 1 GB, a month — media-cache-table.ts).
export const cacheLimitsDefaults: CacheLimits = { bytes: 1024 * MB, days: 31 }

// A stored or sent setting: an object with both numbers; a value off the steps is the default (as #163 reads a size).
// The refusal is the words' key — validation.ts says it in the app's language.
export function cacheLimits(raw: unknown): CacheLimits {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('캐시 설정을 다시 선택해 주세요.')
  const { bytes, days } = raw as Record<string, unknown>
  if (typeof bytes !== 'number' || typeof days !== 'number') throw new Error('캐시 설정을 다시 선택해 주세요.')
  return { bytes: cacheSizeSteps.includes(bytes) ? bytes : cacheLimitsDefaults.bytes, days: cacheDaySteps.includes(days) ? days : cacheLimitsDefaults.days }
}
// The store's age limit; «never» is no age (only the size removes).
export function cacheAgeMs(limits: CacheLimits): number {
  return limits.days > 0 ? limits.days * 24 * 60 * 60 * 1000 : Number.MAX_SAFE_INTEGER
}
// TimeLimitText (:139-148): months when there is one (days / 29), else weeks, else «Never».
export function cacheTimeUnit(days: number): { unit: 'weeks' | 'months' | 'never'; count: number } {
  if (days <= 0) return { unit: 'never', count: 0 }
  const months = Math.floor(days / 29)
  return months > 0 ? { unit: 'months', count: months } : { unit: 'weeks', count: Math.floor(days / 7) }
}
// SizeLimitText (:105-111).
export function cacheSizeLabel(bytes: number): string {
  const mb = Math.floor(bytes / MB), gb = Math.floor(mb / 1024)
  return gb > 0 ? `${gb} GB` : `${mb} MB`
}
