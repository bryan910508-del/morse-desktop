import { useEffect, type RefObject } from 'react'
import type { ChannelHomeSnapshot } from '../../../shared/channel-home'

// #891: the next posts are asked for when the third card from the end is on screen or has been passed.
export const cardsBeforeEnd = 3
export function reached(entry: { boundingClientRect: { top: number }; rootBounds: { bottom: number } | null }): boolean {
  return entry.rootBounds !== null && entry.boundingClientRect.top < entry.rootBounds.bottom
}
// `count`: a list that grew (or lost a post) is looked at anew. The end itself stands in where there are fewer cards.
export function useFeedMore(accountUid: string, container: RefObject<HTMLElement | null>, more: ChannelHomeSnapshot['more'], count: number): void {
  useEffect(() => {
    const element = container.current
    if (!element || more !== 'ready') return
    const cards = element.querySelectorAll('[data-post-id]'), mark = cards[cards.length - cardsBeforeEnd] ?? element.querySelector('[data-feed-end]')
    if (!mark) return
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(reached)) return
      observer.disconnect()
      void window.morse.moreChannelHome(accountUid).catch(() => {})
    }, { root: element.closest('.channel-home') })
    observer.observe(mark)
    return () => observer.disconnect()
  }, [accountUid, container, more, count])
}
