import type { FirestoreDocument, ReadDialog } from '../network/firestore-values'
import type { SharedMediaFilter } from '../../shared/search'
import type { ScanPlace } from './message-search'

// #288 (review 14:2x): the last rows of a few rooms' shared media tabs, held in memory for this session only so the tab is
// drawn at once when it opens again (tdesktop keeps the slices it read, data_shared_media.cpp:187-195). A room whose kind,
// history access or cutoff changed starts again from nothing; the lock and the session's close forget everything.
// #479 ⑤: per room, every tab (media · files · links), as tdesktop keeps a list per kind for each peer (storage_shared_media.h:271-304).
// #507: with the rows, how far they were read — a tab with none in the pages it read keeps that too, and is not read from nothing again.
const keptRooms = 4, keptTabs = 3

interface KeptRows { chatId: string; filter: SharedMediaFilter; gate: string; docs: FirestoreDocument[]; place: ScanPlace | null }
const gateOf = (dialog: ReadDialog): string => `${dialog.summary.kind}|${dialog.summary.historyAccess ?? ''}|${JSON.stringify(dialog.cutoff ?? null)}`

export class KeptSharedMedia {
  private entries: KeptRows[] = []
  keep(dialog: ReadDialog, filter: SharedMediaFilter, docs: FirestoreDocument[], place: ScanPlace | null = null): void {
    this.entries = [{ chatId: dialog.summary.id, filter, gate: gateOf(dialog), docs, place },
      ...this.entries.filter(entry => entry.chatId !== dialog.summary.id || entry.filter !== filter)].slice(0, keptRooms * keptTabs)
  }
  // The rows kept for this room's tab, handed to the search that opens now (it keeps them up to date from here).
  take(dialog: ReadDialog, filter: SharedMediaFilter): { docs: FirestoreDocument[]; place: ScanPlace | null } {
    const entry = this.entries.find(item => item.chatId === dialog.summary.id && item.filter === filter)
    if (!entry) return { docs: [], place: null }
    this.entries = this.entries.filter(item => item !== entry)
    return entry.gate === gateOf(dialog) ? { docs: entry.docs, place: entry.place } : { docs: [], place: null }
  }
  clear(): void { this.entries = [] }
}
