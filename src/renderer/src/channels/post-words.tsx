import { useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react'
import { tr } from '../../../shared/i18n'
import { LinkedText } from '../history/linked-text'

// #992 (the user, 12-26: long words covered the film; contracts/987-channel-post-viewer.md §6): the words of a post seen whole are one
// line, with «더 보기» at its end when there is more of them. Pressed, all of them stand over the foot of the picture, no higher than 40 %
// of the window; «접기», or a press on the picture or the film, makes them one line again. Neither the picture nor the film moves for it.
export function wordsCut(line: { scrollHeight: number; clientHeight: number }): boolean { return line.scrollHeight > line.clientHeight + 1 }
export function PostWords({ accountUid, text, open, setOpen }: { accountUid: string; text: string; open: boolean; setOpen(open: boolean): void }) {
  const row = useRef<HTMLDivElement>(null), words = useRef<HTMLParagraphElement>(null)
  const [cut, setCut] = useState(false)
  useLayoutEffect(() => {
    const element = row.current, line = words.current
    if (!element || !line || open) return
    // Rolled down while they were open, the one line would be a later one.
    line.scrollTop = 0
    // Measured as the words alone stand in the row: «더 보기» beside them would take from their width.
    const measure = (): void => {
      element.classList.remove('cut')
      const next = wordsCut(line)
      element.classList.toggle('cut', next)
      setCut(next)
    }
    measure()
    const watch = new ResizeObserver(measure); watch.observe(element)
    return () => watch.disconnect()
  }, [text, open])
  return <div ref={row} className={`media-viewer-post-words${cut ? ' cut' : ''}${open ? ' open' : ''}`} onWheel={event => { if (open) event.stopPropagation() }}
    onClick={event => { if (cut && !open && event.currentTarget.ownerDocument.getSelection()?.isCollapsed !== false) setOpen(true) }}>
    <p ref={words} className="media-viewer-post-text selectable"><LinkedText accountUid={accountUid} text={text} /></p>
    {(cut || open) && <button type="button" className="media-viewer-post-more" aria-expanded={open} onClick={event => { event.stopPropagation(); setOpen(!open) }}>{open ? tr('접기') : tr('더 보기')}</button>}
  </div>
}
// The press that folds the words does nothing else: the film goes on, the picture does not grow, the viewer does not close.
export function foldingPress(held: { current: boolean }, open: boolean, fold: () => void) {
  const take = (event: SyntheticEvent): void => { if (held.current) { event.preventDefault(); event.stopPropagation() } }
  return {
    onPointerDownCapture: (event: SyntheticEvent): void => { held.current = open; if (open) { event.stopPropagation(); fold() } },
    onMouseDownCapture: take, onClickCapture: take
  }
}
