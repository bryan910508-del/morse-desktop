import { withFolderChange, type ChatFolder, type FolderChange } from '../../shared/chat-folders'
import type { FolderChangeCommand } from '../storage/folder-change-table'
import { ChangeQueue, changeSettleMs, type StoredChange } from './change-queue'

// #1079 (review 12-27 11:46): a chat folder made, changed, moved or deleted without a line was refused and went back on screen, where the phones
// keep it and send it later. A folder as it is to be, a deletion, an order: each may be sent twice.
export interface FolderChangesPort {
  store<T>(command: FolderChangeCommand): Promise<T>
  ready(): boolean
  write(change: FolderChange): Promise<void>
  changed(): void
  refused(change: FolderChange): void
}
export const folderSettleMs = changeSettleMs
const looks = (folders: readonly ChatFolder[]): string => JSON.stringify(folders.map(folder => Object.entries(folder).sort(([a], [b]) => a < b ? -1 : 1)))

export class FolderChanges extends ChangeQueue<FolderChange, ChatFolder[]> {
  constructor(port: FolderChangesPort, now = Date.now) {
    super({ read: () => port.store<StoredChange<FolderChange>[]>({ kind: 'folder-changes-read' }), keep: change => port.store<number>({ kind: 'folder-change-add', change }), over: seq => port.store({ kind: 'folder-change-over', seq }),
      ready: () => port.ready(), write: change => port.write(change), changed: () => { port.changed() }, refused: change => { port.refused(change) }, apply: withFolderChange, looks }, now)
  }
}
