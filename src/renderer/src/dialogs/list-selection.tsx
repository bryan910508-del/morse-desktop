// #1189: the list while chats of it are being chosen — the line over it and the bar under it (the user's picture, 12-28; the phones' five buttons).
import { Archive, ArchiveRestore, Folder as FolderIcon, FolderMinus, Mail, MailOpen, Pin, PinOff, Trash2 } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import type { ListActions } from '../../../shared/list-selection'
import { tr } from '../../../shared/i18n'

// The room the list keeps at its end: the bar (64 high, 12 below it) and 8 above.
export const selectBarRoom = 84

export function ListSelectTop({ count, every, onCancel, onEvery }: { count: number; every: boolean; onCancel(): void; onEvery(): void }) {
  return <div className="top-bar list-select-top" role="toolbar" aria-label={tr('선택')}>
    <button type="button" className="button flat" onClick={onCancel}>{tr('취소')}</button>
    <strong aria-live="polite">{tr('{0}개 선택', [count])}</strong>
    {/* Pressed with all of them chosen it lets them go, as the phones' does. */}
    <button type="button" className="button flat" aria-pressed={every} onClick={onEvery}>{tr('모두')}</button>
  </div>
}

// How wide a word is that cannot be broken, in its own letter size: the narrowest list (260) gives a button 47, and a long word is drawn smaller there.
export function widestWord(text: string): number {
  return Math.max(...text.split(/[\s\u3040-\u30ff\u4e00-\u9fff]+/).map(word => [...word].reduce((sum, letter) => sum + (letter > '\u1100' ? 1 : .62), 0)), 1)
}
function BarButton({ icon, label, off, danger, onPress }: { icon: ReactNode; label: string; off: boolean; danger?: boolean; onPress(at: Element): void }) {
  return <button type="button" className={`list-select-button${danger ? ' danger' : ''}`} disabled={off} title={label} onClick={event => onPress(event.currentTarget)}>
    {icon}<span>{label}</span>
  </button>
}
// folder: none — the account has no folder; 'put' — the folders to choose from; 'take' — out of the one that is open.
export function ListSelectBar({ actions, folder, onRead, onPin, onFolder, onArchive, onRemove }: {
  actions: ListActions; folder: 'none' | 'put' | 'take'; onRead(): void; onPin(): void; onFolder(at: Element): void; onArchive(): void; onRemove(): void
}) {
  const { read, pin, archive, remove } = actions, size = 21
  const words = [read.all ? tr('모두 읽음') : read.to === 'read' ? tr('읽음') : tr('읽지 않음', [], 'bar'), pin.pins ? tr('고정') : tr('고정 해제'), folder === 'put' ? tr('폴더') : tr('빼기'),
    archive.archives ? tr('보관') : tr('보관 해제'), tr('삭제')] as const
  // All five in one size: the one the longest of them has room for.
  return <div className="list-select-bar" role="toolbar" aria-label={tr('선택')} style={{ '--word': Math.max(...words.map(widestWord)) } as CSSProperties}>
    <BarButton icon={read.to === 'read' ? <MailOpen size={size} /> : <Mail size={size} />} label={words[0]} off={!read.ids.length} onPress={onRead} />
    <BarButton icon={pin.pins ? <Pin size={size} /> : <PinOff size={size} />} label={words[1]} off={!pin.ids.length} onPress={onPin} />
    {folder !== 'none' && <BarButton icon={folder === 'put' ? <FolderIcon size={size} /> : <FolderMinus size={size} />} label={words[2]} off={!actions.folder.ids.length} onPress={onFolder} />}
    <BarButton icon={archive.archives ? <Archive size={size} /> : <ArchiveRestore size={size} />} label={words[3]} off={!archive.ids.length} onPress={onArchive} />
    <BarButton danger icon={<Trash2 size={size} />} label={words[4]} off={!remove.ids.length} onPress={onRemove} />
  </div>
}
