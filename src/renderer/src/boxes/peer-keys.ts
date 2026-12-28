// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// P2 gaps-67 F1: a chooser box's search field keys, as tdesktop's PeerListBox (boxes/peer_list_box.cpp): ↑↓ choose a row
// (:230-238 selectSkip); Enter takes the chosen row, else — only while searching — the first row drawn (:2540-2554); Backspace
// in an empty field takes the last chip off (ui/widgets/multi_select.cpp:910-913 · :923-924). `order` is the rows' keys as drawn.
export type PeerKeyAction = { kind: 'step'; step: 1 | -1 } | { kind: 'remove-last' } | { kind: 'choose'; key: string } | null
export function peerSearchKey(key: string, query: string, picked: string | null, order: readonly string[], chips: number, composing: boolean): PeerKeyAction {
  // While letters are being put together the keys are the input method's (its list of choices moves with ↑↓).
  if (composing) return null
  if (key === 'ArrowDown' || key === 'ArrowUp') return { kind: 'step', step: key === 'ArrowDown' ? 1 : -1 }
  if (key === 'Backspace') return !query && chips > 0 ? { kind: 'remove-last' } : null
  if (key !== 'Enter') return null
  const chosen = picked && order.includes(picked) ? picked : query.trim() ? order[0] ?? null : null
  return chosen ? { kind: 'choose', key: chosen } : null
}
