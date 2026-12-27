// P2 gaps-14 ★5 (tdesktop TabbedSelector, chat_helpers/tabbed_selector.cpp:419-420 · :1399-1401): the emoji and sticker panel opens
// on the tab last used. Kept on this device; storage out of reach, or a value this build does not know, opens «이모지».
export type EntityTab = 'emoji' | 'stickers'
type Kept = Pick<Storage, 'getItem' | 'setItem'>
const key = 'morse.entityTab'
const store = (): Kept | null => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }
export function readEntityTab(storage: Kept | null = store()): EntityTab {
  try { return storage?.getItem(key) === 'stickers' ? 'stickers' : 'emoji' } catch { return 'emoji' }
}
export function writeEntityTab(storage: Kept | null | undefined = store(), tab: EntityTab): void {
  try { storage?.setItem(key, tab) } catch { /* not kept: the next panel opens on «이모지» */ }
}
