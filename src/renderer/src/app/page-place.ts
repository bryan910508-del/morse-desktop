import { useLayoutEffect, useRef, type RefObject } from 'react'

// #983: pages that take each other's place inside one rolling body (the settings, the info panel and its shared media). A page opens at its top;
// gone back to, it stands where it was left — tdesktop saves a section's place in its memento (info_content_widget.cpp scrollTopSave) and shows it
// again from its stack (info_wrap_widget.cpp showBackFromStackInternal). `of`: whose pages they are; another one's begin anew.
export function usePagePlace(page: string, of = ''): { ref: RefObject<HTMLDivElement | null>; onScroll(): void } {
  const ref = useRef<HTMLDivElement>(null), pages = useRef({ of, open: [{ page, top: 0 }] })
  useLayoutEffect(() => {
    if (pages.current.of !== of) pages.current = { of, open: [{ page, top: 0 }] }
    const { open } = pages.current, at = open.findIndex(one => one.page === page)
    if (at < 0) open.push({ page, top: 0 }); else open.length = at + 1
    if (ref.current) ref.current.scrollTop = open.at(-1)!.top
  }, [page, of])
  return { ref, onScroll: () => { if (ref.current) pages.current.open.at(-1)!.top = ref.current.scrollTop } }
}
