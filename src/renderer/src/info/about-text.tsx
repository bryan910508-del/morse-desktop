import type { MouseEvent as ReactMouseEvent } from 'react'
import { Copy, Link as LinkIcon } from 'lucide-react'
import { tr } from '../../../shared/i18n'
import { copyText } from '../app/clipboard'
import { controller } from '../app/ui'
import { LinkedText } from '../history/linked-text'
import { popupMenu, pointFor } from '../ui/popup-menu'

// #927 C14 (tdesktop info_profile_actions.cpp:1484-1525 @be80088b6, the phones since 12-25): what a person or a group says about itself has its
// links pressable, and the right button copies it — the link it was pressed on first.
export function AboutText({ accountUid, text }: { accountUid: string; text: string }) {
  return <LinkedText accountUid={accountUid} text={text} />
}
const copy = (value: string): void => {
  const copied = copyText(value)
  controller.toast(copied ? tr('복사했습니다.') : tr('복사하지 못했습니다.'), copied ? 'default' : 'error')
}
export function aboutMenuRows(text: string, link: { url: string; email: boolean } | null) {
  return [
    ...(link ? [{ label: link.email ? tr('이메일 복사') : tr('링크 복사'), icon: <LinkIcon size={18} />, onSelect: () => copy(link.email ? link.url.replace(/^mailto:/, '') : link.url) }] : []),
    { label: tr('텍스트 복사'), icon: <Copy size={18} />, onSelect: () => copy(text) }
  ]
}
export function aboutMenu(text: string) {
  return (event: ReactMouseEvent<HTMLElement>): void => {
    // Words chosen in it are copied by the window's own menu (main index.ts 'context-menu').
    const chosen = window.getSelection()
    if (chosen && !chosen.isCollapsed && chosen.containsNode(event.currentTarget, true)) return
    event.preventDefault()
    const anchor = (event.target as Element).closest<HTMLElement>('[data-link]')
    popupMenu.open(pointFor(event, event.currentTarget), aboutMenuRows(text, anchor?.dataset.link ? { url: anchor.dataset.link, email: anchor.dataset.email !== undefined } : null))
  }
}
