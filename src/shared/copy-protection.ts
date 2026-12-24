// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// Backlog #80: one value leaves a surface out of screenshots and keeps its words from being copied, as tdesktop's screenshot
// protection follows the open chat's AllowsForwardingValue (window/window_session_controller.cpp:1930-1938) and its history's
// copy restriction is the same !allowsForwarding() (history/history_inner_widget.cpp:3913-3915). Here that value is iOS's
// Channel.requiresContentProtection: a channel that is not public — or not yet known to be — with its comments and its
// discussion group (DialogSummary.contentProtected, from the channel's type in the session).
export function channelContentProtected(type: string | null | undefined): boolean { return type !== 'public' }
// #574: the channels tab shows the newest posts of every channel this account reads; one of a channel that is not public leaves
// the tab out of screenshots as that channel's own screen is. A post of a channel not in this account's list is one shown to all.
export function channelFeedProtected(home: { posts: readonly { channelId: string }[]; channels: readonly { id: string; listed: boolean }[] } | null | undefined, items: readonly { id: string; type?: string }[] | undefined): boolean {
  if (!home) return false
  const listed = new Set(home.channels.filter(channel => channel.listed).map(channel => channel.id))
  return home.posts.some(post => listed.has(post.channelId) && channelContentProtected(items?.find(item => item.id === post.channelId)?.type))
}

// A protected surface carries this mark; the page refuses a copy or a drag of what lies in it (content-protection.ts), as
// tdesktop's copySelectedText (:3971) and prepareDrag (:2349) do. A field's own text — the composer, a search — copies as usual.
export const copyProtectedSelector = '[data-copy-protected]'
const editableSelector = 'input, textarea, [contenteditable="true"]'

interface Element { closest(selector: string): unknown }
interface Page { querySelectorAll(selector: string): ArrayLike<unknown>; getSelection(): { containsNode(node: never, partly: boolean): boolean } | null }

// The event's target, or a text node's parent element.
function elementOf(target: unknown): Element | null {
  if (!target || typeof target !== 'object') return null
  if (typeof (target as Element).closest === 'function') return target as Element
  return elementOf((target as { parentElement?: unknown }).parentElement)
}

export function copyRefused(page: Page, target: unknown): boolean {
  const element = elementOf(target)
  if (element?.closest(editableSelector)) return false
  if (element?.closest(copyProtectedSelector)) return true
  const selection = page.getSelection()
  if (!selection) return false
  return Array.from(page.querySelectorAll(copyProtectedSelector)).some(node => selection.containsNode(node as never, true))
}
