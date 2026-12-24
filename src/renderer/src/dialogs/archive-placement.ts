// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useSyncExternalStore } from 'react'
import type { InquiryRow } from '../../../shared/channel-inquiries'
import { effectiveUnreadCount } from '../../../shared/manual-unread'
import { positionMilliseconds, type DialogSummary } from '../../../shared/model'
import { tr } from '../../../shared/i18n'
import type { InquiryRowState } from './inquiry-row-state'

// B594 (contract B594-desktop-archive-placement §4): the archive is a row at the top of «전체», or — moved there from
// the row's menu — an item of the main menu, as tdesktop's Main::SessionSettings::archiveInMainMenu
// (main_session_settings.h:227): one choice per account, kept on this device only, off at first, never sent anywhere.
// The archived flags themselves stay where they are (chat flags and the server's dialog preferences).

// The archive's line: what it holds and how many of its chats are unread, the same number in the row and in the
// menu. Telegram counts the archive's unread chats, muted ones too, in a grey badge (data_folder.cpp:385-397); the
// row's own count already did (dialogs-widget, before B594). Hidden stories alone keep it (B482).
export interface ArchiveLine { count: number; unread: number }
export function archiveLine(dialogs: readonly DialogSummary[], inquiries: readonly InquiryRow[], rowState: (id: string) => InquiryRowState,
  hiddenStories: number, unreadOf: (dialog: DialogSummary) => number = effectiveUnreadCount): ArchiveLine | null {
  const stored = dialogs.filter(dialog => dialog.archived)
  const storedInquiries = inquiries.filter(row => rowState(row.id).archived)
  if (!stored.length && !storedInquiries.length && !hiddenStories) return null
  return { count: stored.length + storedInquiries.length,
    unread: stored.filter(dialog => unreadOf(dialog) > 0).length + storedInquiries.filter(row => row.unread > 0 || rowState(row.id).unread).length }
}

const key = (accountUid: string): string => `morse.archiveInMainMenu.${accountUid}`
const listeners = new Set<() => void>()
const held = new Map<string, boolean>()
const emit = (): void => { for (const listener of [...listeners]) listener() }
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export function archiveInMainMenu(accountUid: string): boolean {
  const cached = held.get(accountUid)
  if (cached !== undefined) return cached
  let value = false
  try { value = localStorage.getItem(key(accountUid)) === '1' } catch { /* A window with no storage keeps the row. */ }
  held.set(accountUid, value)
  return value
}
// tdesktop setArchiveInMainMenu + saveSettingsDelayed (window_peer_menu.cpp:2073-2074). A value this device could not
// keep is not shown either: the caller says so, and the archive stays where it was.
export function setArchiveInMainMenu(accountUid: string, inMainMenu: boolean): boolean {
  if (archiveInMainMenu(accountUid) === inMainMenu) return true
  try {
    if (inMainMenu) localStorage.setItem(key(accountUid), '1')
    else localStorage.removeItem(key(accountUid))
  } catch { return false }
  held.set(accountUid, inMainMenu)
  emit()
  return true
}
// B594 덧: the account left this Desktop for good (account-window-values.ts) — its choice goes with it.
export function forgetArchivePlacement(accountUid: string): void {
  try { localStorage.removeItem(key(accountUid)); localStorage.removeItem(collapsedKey(accountUid)) } catch { /* nothing kept, nothing to forget */ }
  held.delete(accountUid); lines.delete(accountUid); collapsedHeld.delete(accountUid)
  emit()
}
export function useArchiveInMainMenu(accountUid: string): boolean {
  return useSyncExternalStore(subscribe, () => archiveInMainMenu(accountUid))
}

// The chat list works the line out (it holds the chats, the inquiry rows and the hidden stories) and leaves it here for
// the main menu, which only opens from that list's top bar.
const lines = new Map<string, ArchiveLine | null>()
export function publishArchiveLine(accountUid: string, line: ArchiveLine | null): void {
  const current = lines.get(accountUid) ?? null
  if (current === line || (current && line && current.count === line.count && current.unread === line.unread)) return
  lines.set(accountUid, line)
  emit()
}
export function shownArchiveLine(accountUid: string): ArchiveLine | null { return lines.get(accountUid) ?? null }
export function useArchiveLine(accountUid: string): ArchiveLine | null {
  return useSyncExternalStore(subscribe, () => shownArchiveLine(accountUid))
}
// tdesktop MainMenu::setupArchive checkArchive (window_main_menu.cpp:511-516): moved to the menu, and something to show.
export function archiveMenuShown(inMainMenu: boolean, line: ArchiveLine | null): boolean { return inMainMenu && line !== null }

// P2 gaps 3 #1: the archive row names the chats it holds, newest first — up to eight, an unread one marked — and how many
// more, as tdesktop's ComposeFolderListEntryText (data/data_folder.cpp:36-108, ordered by Folder::reorderLastHistories
// :185-223): two left over read «and 2 more», never «and 1 more» (throwAwayLastName :63-64).
export interface ArchiveNames { names: { name: string; unread: boolean }[]; more: number }
export const archiveNamesShown = 8
export function archiveNames(dialogs: readonly DialogSummary[], inquiries: readonly InquiryRow[], rowState: (id: string) => InquiryRowState, accountUid: string): ArchiveNames {
  const chats = [
    ...dialogs.filter(dialog => dialog.archived).map(dialog => ({ name: dialog.id === `memo_${accountUid}` ? tr('저장한 메시지') : dialog.title,
      unread: effectiveUnreadCount(dialog) > 0, at: dialog.top ? positionMilliseconds(dialog.top) : 0 })),
    ...inquiries.filter(row => rowState(row.id).archived).map(row => ({ name: row.title, unread: row.unread > 0 || rowState(row.id).unread, at: row.lastMessageAt ?? 0 }))
  ].sort((a, b) => b.at - a.at)
  let shown = Math.min(archiveNamesShown, chats.length)
  if (shown > 1 && chats.length === shown + 1) shown -= 1
  return { names: chats.slice(0, shown).map(({ name, unread }) => ({ name, unread })), more: chats.length - shown }
}

// gaps-3 #6: the archive row folded thin — tdesktop's Main::SessionSettings::archiveCollapsed, set from the archive's
// «Collapse» / «Expand» (window_peer_menu.cpp:2046-2058): one choice per account, kept on this device only, off at first.
// Folded, the list draws it as a collapsed row of dialogsImportantBarHeight (dialogs.style:212; dialogs_inner_widget.cpp
// refreshWithCollapsedRows :655-682 · :706), its name and unread counter only (paintCollapsedRow :1823-1839).
export const collapsedArchiveHeight = 37
const collapsedKey = (accountUid: string): string => `morse.archiveCollapsed.${accountUid}`
const collapsedHeld = new Map<string, boolean>()
export function archiveCollapsed(accountUid: string): boolean {
  const cached = collapsedHeld.get(accountUid)
  if (cached !== undefined) return cached
  let value = false
  try { value = localStorage.getItem(collapsedKey(accountUid)) === '1' } catch { /* A window with no storage keeps the row open. */ }
  collapsedHeld.set(accountUid, value)
  return value
}
// A choice this device could not keep is not shown either: the caller says so, and the row stays as it was.
export function setArchiveCollapsed(accountUid: string, collapsed: boolean): boolean {
  if (archiveCollapsed(accountUid) === collapsed) return true
  try {
    if (collapsed) localStorage.setItem(collapsedKey(accountUid), '1')
    else localStorage.removeItem(collapsedKey(accountUid))
  } catch { return false }
  collapsedHeld.set(accountUid, collapsed)
  emit()
  return true
}
export function useArchiveCollapsed(accountUid: string): boolean {
  return useSyncExternalStore(subscribe, () => archiveCollapsed(accountUid))
}
export const archiveRowHeight = (collapsed: boolean, rowHeight: number): number => collapsed ? collapsedArchiveHeight : rowHeight
