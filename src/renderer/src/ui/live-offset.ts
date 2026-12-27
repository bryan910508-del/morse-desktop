import { observeElementOffset, type Virtualizer } from '@tanstack/react-virtual'

// A list says «stopped» 150 ms after the last scroll it heard of, with the offset it heard then (virtual-core observeOffset). A list put somewhere in
// between — a room at its end once its rows are measured — whose own scroll the window had no frame to tell yet, was taken for being where it had been:
// the rows there were drawn and measured, and each one's correction moved the list there. Seen in the browser: a room opened beside the info panel stood
// 1568 px above its last message. The offset told is always the one the list stands at.
export function observeLiveOffset<Item extends Element>(instance: Virtualizer<HTMLDivElement, Item>, told: (offset: number, scrolling: boolean) => void): void | (() => void) {
  return observeElementOffset(instance, (offset, scrolling) => told(instance.scrollElement?.scrollTop ?? offset, scrolling))
}
