import { useEffect, type RefObject } from 'react'

// #619 S12: the open channel's posts on screen, and one screen above and below, told to main, which reads their pictures
// (channel-posts.ts showPictures) — as every photo tdesktop paints asks for itself (history_view_photo.cpp:354-355). A grid
// tile draws one picture of its post; a card, the pinned post and an opened post draw them all.
export function useShownPosts(accountUid: string, requestId: string, container: RefObject<HTMLElement | null>, ready: boolean, opened: string | null): void {
  useEffect(() => {
    if (ready && opened) void window.morse.showChannelPostPictures(accountUid, requestId, [{ id: opened, all: true }]).catch(() => {})
  }, [accountUid, requestId, ready, opened])
  useEffect(() => {
    const element = container.current
    if (!element || !ready) return
    const visible = new Map<Element, { id: string; all: boolean }>()
    let timer: ReturnType<typeof setTimeout> | undefined
    const tell = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => { if (visible.size) void window.morse.showChannelPostPictures(accountUid, requestId, [...visible.values()].slice(0, 200)).catch(() => {}) }, 80)
    }
    const observer = new IntersectionObserver(entries => {
      let more = false
      for (const entry of entries) {
        const node = entry.target as HTMLElement, id = node.dataset.postId
        if (entry.isIntersecting && id) { visible.set(node, { id, all: !node.classList.contains('channel-tile') }); more = true } else visible.delete(node)
      }
      if (more) tell()
    }, { root: element, rootMargin: '100% 0px' })
    const watch = (): void => { element.querySelectorAll('[data-post-id]').forEach(node => observer.observe(node)) }
    watch()
    const mutations = new MutationObserver(() => {
      for (const node of [...visible.keys()]) if (!node.isConnected) { visible.delete(node); observer.unobserve(node) }
      watch()
    })
    mutations.observe(element, { childList: true, subtree: true })
    return () => { clearTimeout(timer); observer.disconnect(); mutations.disconnect() }
  }, [accountUid, requestId, container, ready])
}
