// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { positionMilliseconds, type MessagePosition } from '../../../shared/model'
import { isKey, locale, tr } from '../../../shared/i18n'
import { ownText, ownWordsName } from '../../../shared/own-words'
import type { NoteGroupName } from '../../../shared/space-notes-list'

const clock = new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' })
const weekday = new Intl.DateTimeFormat(locale(), { weekday: 'short' })
const shortDate = new Intl.DateTimeFormat(locale(), { year: '2-digit', month: 'numeric', day: 'numeric' })
const dayThisYear = new Intl.DateTimeFormat(locale(), { month: 'long', day: 'numeric' })
const dayOtherYear = new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'long', day: 'numeric' })
const monthName = new Intl.DateTimeFormat(locale(), { month: 'long' })
const yearName = new Intl.DateTimeFormat(locale(), { year: 'numeric' })
const full = new Intl.DateTimeFormat(locale(), { dateStyle: 'full', timeStyle: 'short' })

function startOfDay(time: number): number { const date = new Date(time); date.setHours(0, 0, 0, 0); return date.getTime() }

export function positionTime(position: MessagePosition | null | undefined): number | null {
  return position ? positionMilliseconds(position) : null
}
// Dialogs::Ui row date (Ui::FormatDialogsDate, ui/text/format_values.cpp:709-726 @42f8a36d4): today, or anything in the
// last 20 hours (kRecentlyInSeconds), → time; within the week → weekday; older → date. Backlog #63: the 20 hours.
const recentMs = 20 * 3600 * 1000
export function dialogTime(time: number | null, now = Date.now()): string {
  if (time === null) return ''
  const today = startOfDay(now)
  if (time >= today || Math.abs(now - time) < recentMs) return clock.format(time)
  if (time >= today - 6 * 86400000) return weekday.format(time)
  return shortDate.format(time)
}
// #1148: what a part of the notes' list is called (space-notes-list.ts).
export function noteGroupName(name: Exclude<NoteGroupName, null>): string {
  if (typeof name !== 'string') { const text = 'month' in name ? monthName.format(new Date(2026, name.month, 1)) : yearName.format(new Date(name.year, 6, 1)); return text.charAt(0).toLocaleUpperCase(locale()) + text.slice(1) }
  return { pinned: tr('고정됨'), today: tr('오늘'), yesterday: tr('어제'), week: tr('지난 7일'), month: tr('지난 30일') }[name]
}
// Api::Authorizations::ActiveDateString (tdesktop api_authorizations.cpp): a session's last activity — today → time,
// this calendar week → weekday, older → date.
export function sessionActiveTime(time: number, now = Date.now()): string {
  if (sameDay(time, now)) return clock.format(time)
  const week = (value: number): number => { const date = new Date(startOfDay(value)); date.setDate(date.getDate() - (date.getDay() + 6) % 7); return date.getTime() }
  return week(time) === week(now) ? weekday.format(time) : shortDate.format(time)
}
export function messageTime(time: number): string { return clock.format(time) }
// P2 gaps-17 #8 (Ui::FormatDateTimeSavedFrom, ui/text/format_values.cpp:106-125): a message kept in Saved Messages, at its original's
// time — today «오늘 …», yesterday «어제 …», within a year the month and day with the time, older with the year.
const monthDayTime = new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const yearDayTime = new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
export function savedFromTime(time: number, now = Date.now()): string {
  if (sameDay(time, now)) return tr('오늘 {0}', [clock.format(time)])
  if (sameDay(time, startOfDay(now) - 1)) return tr('어제 {0}', [clock.format(time)])
  return Math.abs(now - time) < 365 * 86400000 ? monthDayTime.format(time) : yearDayTime.format(time)
}
// Backlog #63: an unread count as a whole number (Ui::FormatUnreadCounter, ui/unread_counter_format.cpp @42f8a36d4) — on a room's ↓.
export function unreadCounterText(count: number): string { return count > 0 ? String(count) : '' }
// #1096 (the user 12-27 14:24, 2026-12-27-big-count-ask.png): the number of a row in a list, as iPhone MorseListUnreadBadgeNode draws it — thousands and
// millions with one decimal, cut rather than rounded and left out when it is 0. What is read aloud stays the whole number.
const decimalMark = new Intl.NumberFormat(locale()).formatToParts(1.2).find(part => part.type === 'decimal')?.value ?? '.'
export function rowUnreadText(count: number, mark = decimalMark): string {
  for (const [unit, suffix] of [[1_000_000, 'M'], [1_000, 'K']] as const) if (count >= unit) {
    const tenth = Math.floor(count % unit / (unit / 10)); return `${Math.floor(count / unit)}${tenth ? `${mark}${tenth}` : ''}${suffix}`
  }
  return unreadCounterText(count)
}
// #898: a button's name is read in place of what stands in it, so the number it shows is in the name too (Telegram iOS names ↓ and
// gives it «N unread messages» as its value, ChatHistoryNavigationButtons.swift:200-204).
export function withUnread(name: string, count: number): string { return count > 0 ? `${name}, ${tr('읽지 않은 메시지 {0}개', [count])}` : name }
export function fullTime(time: number): string { return full.format(time) }
// HistoryView service date: current year omits the year.
export function serviceDate(time: number, now = Date.now()): string {
  return new Date(time).getFullYear() === new Date(now).getFullYear() ? dayThisYear.format(time) : dayOtherYear.format(time)
}
export function sameDay(a: number, b: number): boolean { return startOfDay(a) === startOfDay(b) }
export function duration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds)), minutes = Math.floor(total / 60)
  return `${minutes}:${String(total % 60).padStart(2, '0')}`
}
// #1077 (review 12-27 11:21): one way in the three apps, Android's (TransferBytes.size, AndroidUtilities.formatFileSize) —
// 1,024 to a unit, under 1 KB in bytes, then one decimal, rounded, after the decimal point of the app's language («471.0 KB»,
// Russian «471,0 KB»). tdesktop's FormatSizeText cuts instead, so one file read 2.0 MB here and 2.1 MB on the phone.
// Nothing yet is «0 KB»; GB is for the cache.
export function bytes(size: number): string {
  const whole = Math.max(0, Math.floor(size))
  if (whole > 0 && whole < 1024) return `${whole} B`
  const [unit, name] = whole >= 1024 ** 3 ? [1024 ** 3, 'GB'] : whole >= 1024 ** 2 ? [1024 ** 2, 'MB'] : [1024, 'KB']
  return `${whole ? (whole / unit).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false }) : 0} ${name}`
}
// Morse iOS AvatarView: the first character of the name, uppercased — a whole one, as it is seen (#1096): a family of four or a flag is several code
// points, and so is a 정 written by a Mac.
const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export function initials(name: string): string {
  return ([...letters.segment(name.trim())][0]?.segment ?? '?').toUpperCase()
}
export function errorText(error: unknown, fallback: string): string {
  // Electron prefixes invoke errors with the IPC channel; keep the product message.
  // A silent error already told the user what happened (see offerRecovery).
  if (error instanceof Error && error.name === 'SilentError') return ''
  if (!(error instanceof Error)) return fallback
  // #476: only this app's own words are shown; anyone else's (fetch's, an abort's, Electron's, our own English for the
  // log) is the caller's words. What comes from main says which it is by its name (main/platform/window-errors.ts).
  const crossed = /^Error invoking remote method '[^']+': (?:([A-Za-z]+): )?/u.exec(error.message)
  if (crossed) return crossed[1] === ownWordsName ? error.message.slice(crossed[0].length) || fallback : fallback
  // A message worded in Korean by a worker or the preload is shown in the app's language; the bridge may put «Uncaught» before it.
  const message = error.message.replace(/^Uncaught (?:[A-Za-z]+: )?/u, '')
  return isKey(message) ? tr(message) : ownText(error) ?? fallback
}
