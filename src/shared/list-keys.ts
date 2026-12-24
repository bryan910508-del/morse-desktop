// P2 gaps-26 ★ (tdesktop dialogs_inner_widget.cpp:6618-6650, cited only): the row a key moves a list's focus to — ↑↓ a row,
// PageUp/PageDown a page (the rows that fit), Home/End the ends — clamped to the list; null for any other key or an empty list.
// `index` is the focused row (−1 when none: a step down or End starts from the top or the end).
export function listKeyTarget(key: string, index: number, count: number, page: number): number | null {
  if (count <= 0) return null
  const clamp = (value: number): number => Math.max(0, Math.min(count - 1, value))
  switch (key) {
    case 'ArrowDown': return clamp(index + 1)
    case 'ArrowUp': return clamp(index - 1)
    case 'PageDown': return clamp(index + Math.max(1, page))
    case 'PageUp': return clamp(index - Math.max(1, page))
    case 'Home': return 0
    case 'End': return count - 1
    default: return null
  }
}
