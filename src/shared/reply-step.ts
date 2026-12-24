// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { composingKey, type ShortcutInput, type ShortcutPlatform } from './shortcuts'

// P2 gaps-4 #3: tdesktop's Ctrl+↑/↓ in the field (history_widget.cpp:6768-6792): Qt's Control is ⌘ on macOS, and there it
// gives way to moving in the field while the field has text (Cmd+↑/↓ are Home/End).
export function replyStepKey(input: ShortcutInput, platform: ShortcutPlatform, text: string): boolean {
  if (composingKey(input) || (input.key !== 'ArrowUp' && input.key !== 'ArrowDown') || input.shiftKey || input.altKey) return false
  if (platform === 'macOS') return input.metaKey && !input.ctrlKey && !text
  return input.ctrlKey && !input.metaKey
}
// replyToPreviousMessage (:9373-9416): from no reply (or one to a message not loaded here) the last message; otherwise the
// one before. replyToNextMessage (:9418-9451): the one after; past the last the reply goes ('clear'). ids: the messages
// that can be replied to, oldest first.
export function replyStep(ids: readonly string[], current: string | null, direction: -1 | 1): string | 'clear' | null {
  if (!ids.length) return null
  const at = current === null ? -1 : ids.indexOf(current)
  if (at < 0) return direction === -1 ? ids[ids.length - 1]! : null
  const next = at + direction
  if (next < 0) return null
  return next >= ids.length ? 'clear' : ids[next]!
}
