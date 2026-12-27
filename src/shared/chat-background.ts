import { identifier, object } from './validation'
import { tr } from './i18n'
import { isChatThemeId, type ChatThemeId } from './chat-themes'

export const backgroundPresets = [
  { id: 'theme', label: tr('화면 테마'), group: tr('기본') },
  { id: 'morse', label: tr('Morse 글로우'), group: tr('기본') },
  { id: 'deep-blue', label: tr('딥 블루'), group: tr('단색') },
  { id: 'cipher', label: tr('사이퍼'), group: tr('단색') },
  { id: 'midnight', label: tr('미드나이트'), group: tr('단색') },
  { id: 'dark-teal', label: tr('다크 틸'), group: tr('단색') },
  { id: 'purple-night', label: tr('퍼플 나이트'), group: tr('단색') },
  { id: 'slate', label: tr('슬레이트'), group: tr('단색') },
  { id: 'deep-dive', label: tr('딥다이브'), group: tr('그라데이션') },
  { id: 'night-sky', label: tr('나이트스카이'), group: tr('그라데이션') },
  { id: 'ocean', label: tr('오션'), group: tr('그라데이션') },
  { id: 'sunset', label: tr('선셋'), group: tr('그라데이션') },
  { id: 'mocha', label: tr('모카'), group: tr('그라데이션') },
  { id: 'emerald', label: tr('에메랄드'), group: tr('그라데이션') }
] as const
export type ChatBackground = { preset: typeof backgroundPresets[number]['id']; brightness: number } |
  // P2 gaps-20 #4 (tdesktop «Blurred», background_preview_box.cpp:536-552): `blur` — the photo drawn blurred.
  { preset: 'photo'; photoId: string; brightness: number; positionX: number; positionY: number; blur?: true }
export type BackgroundPhotoScope = { kind: 'device' } | { kind: 'chat'; accountUid: string; chatId: string }
export function backgroundPhotoScope(value: unknown): BackgroundPhotoScope {
  const record = object(value)
  if (record.kind === 'device' && Object.keys(record).length === 1) return { kind: 'device' }
  if (record.kind === 'chat' && Object.keys(record).every(key => ['kind', 'accountUid', 'chatId'].includes(key))) {
    return { kind: 'chat', accountUid: identifier(record.accountUid), chatId: identifier(record.chatId) }
  }
  throw new Error(tr('배경을 적용할 화면을 다시 선택해 주세요.'))
}
export function backgroundPhotoId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)) throw new Error(tr('사진을 다시 선택해 주세요.'))
  return value
}
export const defaultChatBackground: ChatBackground = { preset: 'theme', brightness: 0 }
// #259 (user 12-07 11:1x · 11:2x): a room's own chat theme, kept with its background on this device — null follows the app's
// («전체 테마 따름»). An edit without it keeps the room's as it is (a background-only change).
export interface ChatBackgroundRecord { value: ChatBackground | null; theme: ChatThemeId | null; version: string }
export interface ChatBackgroundEdit { operationId: string; expectedVersion: string; value: ChatBackground | null; theme?: ChatThemeId | null }
export const roomTheme = (value: unknown): ChatThemeId | null => isChatThemeId(value) ? value : null

export function chatBackground(value: unknown): ChatBackground {
  const record = object(value)
  if (typeof record.brightness !== 'number' ||
    !Number.isInteger(record.brightness) || record.brightness < -100 || record.brightness > 100) throw new Error(tr('배경과 밝기를 다시 선택해 주세요.'))
  if (record.preset === 'photo') {
    if (Object.keys(record).some(key => !['preset', 'brightness', 'photoId', 'positionX', 'positionY', 'blur'].includes(key)) || (record.blur !== undefined && record.blur !== true) ||
      ![record.positionX, record.positionY].every(position => typeof position === 'number' && Number.isInteger(position) && position >= 0 && position <= 100)) throw new Error(tr('사진 위치를 다시 선택해 주세요.'))
    return { preset: 'photo', brightness: record.brightness, photoId: backgroundPhotoId(record.photoId), positionX: record.positionX as number, positionY: record.positionY as number, ...(record.blur === true ? { blur: true as const } : {}) }
  }
  if (Object.keys(record).some(key => !['preset', 'brightness'].includes(key)) || !backgroundPresets.some(preset => preset.id === record.preset)) throw new Error(tr('배경을 다시 선택해 주세요.'))
  return { preset: record.preset as typeof backgroundPresets[number]['id'], brightness: record.brightness }
}
export function chatBackgroundEdit(value: unknown): ChatBackgroundEdit {
  const record = object(value)
  if (record.theme !== undefined && record.theme !== null && !isChatThemeId(record.theme)) throw new Error(tr('테마를 다시 선택해 주세요.'))
  return { operationId: identifier(record.operationId), expectedVersion: record.expectedVersion === '' ? '' : identifier(record.expectedVersion),
    value: record.value === null ? null : chatBackground(record.value), ...(record.theme === undefined ? {} : { theme: record.theme as ChatThemeId | null }) }
}
// The user on Desktop 12-07 17:0x: a photo is placed by dragging it in the preview. object-position shows the photo's left
// (top) edge at 0 % and its right (bottom) edge at 100 %, so dragging right (down) shows more of its left (top) — the
// position goes down by the share of the preview dragged. Whole percents, kept within 0–100; no size, no move.
export function dragPosition(start: { x: number; y: number }, dx: number, dy: number, width: number, height: number): { x: number; y: number } {
  const clamp = (value: number): number => Math.max(0, Math.min(100, Math.round(value)))
  return { x: width > 0 ? clamp(start.x - dx / width * 100) : start.x, y: height > 0 ? clamp(start.y - dy / height * 100) : start.y }
}
export function sameBackground(a: ChatBackground | null, b: ChatBackground | null): boolean {
  return a === null || b === null ? a === b : a.preset === b.preset && a.brightness === b.brightness &&
    (a.preset !== 'photo' || (b.preset === 'photo' && a.photoId === b.photoId && a.positionX === b.positionX && a.positionY === b.positionY && Boolean(a.blur) === Boolean(b.blur)))
}
