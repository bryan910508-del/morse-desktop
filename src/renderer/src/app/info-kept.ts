// P2 gaps-14 ★4 (tdesktop thirdSectionInfoEnabled): the info panel the person keeps open opens with each chat while the window has
// three columns. Set when the person shows info in three columns and cleared when they close it there (mainwidget.cpp:3008-3009 ·
// :3044-3047); a narrow window, or a search over the info, leaves the choice as it was. Kept on this device (core_settings.cpp:408);
// storage out of reach keeps it for this run only.
type Kept = Pick<Storage, 'getItem' | 'setItem'>
const key = 'morse.infoPanel'
const store = (): Kept | null => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } }
export function readInfoWanted(storage: Kept | null = store()): boolean {
  try { return storage?.getItem(key) === '1' } catch { return false }
}
export function writeInfoWanted(storage: Kept | null | undefined = store(), value: boolean): void {
  try { storage?.setItem(key, value ? '1' : '0') } catch { /* this run only */ }
}
export function nextInfoWanted(wanted: boolean, from: string | null, to: string | null, threeColumns: boolean): boolean {
  if (!threeColumns) return wanted
  if (to === 'info') return true
  if (from === 'info' && to === null) return false
  return wanted
}
