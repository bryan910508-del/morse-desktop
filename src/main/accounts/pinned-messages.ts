import { messageLineLabel } from '../../shared/message-kinds'
import type { ChatMessage, MessagePosition } from '../../shared/model'
import type { PinnedMessageItem, PinnedMessagesSnapshot } from '../../shared/pinned-messages'
import { pinsInMessageOrder } from '../../shared/pinned-tracking'
import type { FirestoreReader } from '../network/firestore-rpc'
import { decodeMessage, documents, type FirestoreDocument, type ReadDialog } from '../network/firestore-values'
import type { MessageBookmarkCommand } from '../storage/message-bookmark-table'
import { watchMessages } from './held-messages'
import { retryDelay } from './entry-wait'
import { tr } from '../../shared/i18n'
import { shownWords } from '../../shared/event-date'

export function pinnedPreview(message: ChatMessage): string {
  return message.kind === 'text' ? shownWords(message).replace(/\s+/g, ' ').slice(0, 200) : [messageLineLabel(message), message.caption].filter(Boolean).join(' · ').slice(0, 200)
}
interface Owner {
  // here (#906): pinned for everyone, but on this device alone (setForAllHere).
  dialog: ReadDialog; reader: FirestoreReader; bookmarks: string[]; here: string[]
  signature: string; docs: Map<string, FirestoreDocument>; loaded: boolean; stop(): void
}

// HistoryView pinned bar for the open chat (iOS MorseChatRoomPinnedBanner): messages pinned for me and for everyone, in the
// order of the messages (backlog #234, shared/pinned-tracking.ts). Only the pinned documents are watched, so a pin far back in
// history still has its preview and position.
export class PinnedMessages {
  private owner: Owner | null = null
  // #1167: the pins of the rooms opened before, as each was left: the bar says its message in the frame the room opens. In memory only.
  private readonly left = new Map<string, Pick<Owner, 'bookmarks' | 'here' | 'docs'>>()
  // "모두에게 고정" shows at once and until the chat document carries the change.
  private readonly expected = new Map<string, boolean>()
  constructor(private readonly signal: AbortSignal, private readonly store: <T>(command: MessageBookmarkCommand) => Promise<T>,
    private readonly changed: () => void, private readonly hidden: (chatId: string, messageId: string) => boolean = () => false,
    // A message the open room holds already.
    private readonly held: (chatId: string, messageId: string) => FirestoreDocument | null = () => null) {}

  bind(dialog: ReadDialog, reader: FirestoreReader): void {
    this.clear()
    if (dialog.summary.kind === 'secret' || this.signal.aborted) return
    const left = this.left.get(dialog.summary.id)
    const owner: Owner = { dialog, reader, bookmarks: left?.bookmarks ?? [], here: left?.here ?? [], signature: '', docs: left?.docs ?? new Map(), loaded: false, stop: () => {} }
    this.owner = owner
    this.readSoon(owner, 0)
    this.watch(owner)
  }
  // #1188: a store that did not answer kept the pins of this account's own out of the bar until the room was opened again.
  private readSoon(owner: Owner, tries: number): void {
    void this.read(owner).catch(() => { setTimeout(() => { if (this.owner === owner && !this.signal.aborted) this.readSoon(owner, tries + 1) }, retryDelay(tries)).unref?.() })
  }
  private async read(owner: Owner): Promise<void> {
    const chatId = owner.dialog.summary.id
    const [mine, here] = await Promise.all([this.store<string[]>({ kind: 'bookmarks-read', chatId }), this.store<string[] | null>({ kind: 'bookmarks-read', chatId, all: true })])
    if (this.owner !== owner) return
    owner.bookmarks = mine; owner.here = here ?? []; this.watch(owner); this.changed()
  }
  updateDialog(dialog: ReadDialog): void {
    const owner = this.owner
    if (!owner || owner.dialog.summary.id !== dialog.summary.id) return
    owner.dialog = dialog
    const shared = dialog.summary.pinnedForAll ?? []
    for (const [id, pinned] of this.expected) if (shared.includes(id) === pinned) this.expected.delete(id)
    this.watch(owner); this.changed()
  }
  // `keep`: the room is left in the ordinary way, and what its bar said is kept for its next opening.
  clear(keep = false): void {
    const owner = this.owner, chatId = owner?.dialog.summary.id
    if (owner && chatId) {
      this.left.delete(chatId)
      if (keep && owner.docs.size) this.left.set(chatId, { bookmarks: owner.bookmarks, here: owner.here, docs: owner.docs })
      if (this.left.size > 100) this.left.delete(this.left.keys().next().value!)
    }
    owner?.stop()
    this.owner = null
    this.expected.clear()
  }
  // A lock, or another account.
  forget(): void { this.left.clear() }
  // Whether the bar waits for a message: the room's own page may have it.
  waits(chatId: string): boolean { return Boolean(this.owner && this.owner.dialog.summary.id === chatId && !this.owner.loaded) }
  private forAll(owner: Owner): string[] {
    const ids = (owner.dialog.summary.pinnedForAll ?? []).filter(id => this.expected.get(id) !== false)
    for (const [id, pinned] of this.expected) if (pinned && !ids.includes(id)) ids.push(id)
    for (const id of owner.here) if (!ids.includes(id)) ids.push(id)
    return ids
  }
  private entries(owner: Owner): { id: string; forMe: boolean; forAll: boolean }[] {
    const shared = this.forAll(owner)
    return [...owner.bookmarks.map(id => ({ id, forMe: true, forAll: shared.includes(id) })),
      ...shared.filter(id => !owner.bookmarks.includes(id)).map(id => ({ id, forMe: false, forAll: true }))]
  }
  private watch(owner: Owner): void {
    const chatId = owner.dialog.summary.id
    const names = [...new Set(this.entries(owner).map(entry => `${documents}/chats/${chatId}/messages/${entry.id}`))].sort()
    const signature = names.join('\n')
    if (signature === owner.signature) return
    owner.stop(); owner.stop = () => {}; owner.signature = signature; owner.docs = new Map(names.flatMap(name => { const doc = owner.docs.get(name); return doc ? [[name, doc] as const] : [] })); owner.loaded = !names.length
    if (names.length) this.listen(owner, signature, names, 0)
  }
  private listen(owner: Owner, signature: string, names: string[], tries: number): void {
    let again: ReturnType<typeof setTimeout> | undefined
    const stop = watchMessages(owner.reader, owner.dialog, names, this.signal, {
      snapshot: rows => {
        if (this.owner !== owner || owner.signature !== signature) return
        tries = 0; owner.docs = new Map(rows); owner.loaded = true; this.changed()
      },
      state: state => {
        if (this.owner !== owner || owner.signature !== signature || again || state !== 'error') return
        // #1186: not answered is not «no such message»: what was known of the pins stays, and they are asked for again.
        again = setTimeout(() => { if (this.owner !== owner || owner.signature !== signature || this.signal.aborted) return; stop(); this.listen(owner, signature, names, tries + 1) }, retryDelay(tries))
      }
      // On the stream rooms' histories ride, already open (#294, watchNamed): one of its own took the server a second more to start.
    }, names.length, 4 * 1024 * 1024)
    owner.stop = () => { clearTimeout(again); stop() }
  }
  // B354: a pin deleted for me leaves the bar, which shows the next one — tdesktop takes a removed message out of the
  // pinned index (HistoryItem::removeFromSharedMediaIndex, history_item.cpp:3231-3243) and PinnedTracker moves on. A pin
  // for everyone stays on the server; only this account's bar loses it.
  private items(owner: Owner): PinnedMessageItem[] {
    const chatId = owner.dialog.summary.id
    return pinsInMessageOrder(this.entries(owner).filter(entry => !this.hidden(chatId, entry.id)).map(entry => {
      const doc = owner.docs.get(`${documents}/chats/${chatId}/messages/${entry.id}`) ?? (owner.loaded ? undefined : this.held(chatId, entry.id) ?? undefined)
      let message: ChatMessage | null = null
      try { message = doc ? decodeMessage(doc, owner.dialog) : null } catch { message = null }
      const status: PinnedMessageItem['status'] = message && !message.system ? 'ready' : owner.loaded ? 'unavailable' : 'loading'
      return { ...entry, status, preview: status === 'ready' && !message!.encrypted ? pinnedPreview(message!) : '', position: status === 'ready' ? { ...message!.position } : null,
        ...(status === 'ready' && message!.categoryId ? { categoryId: message!.categoryId } : {}) }
    }))
  }
  snapshot(chatId: string, limit: number): PinnedMessagesSnapshot | null {
    const owner = this.owner
    return owner && owner.dialog.summary.id === chatId ? { chatId, items: this.items(owner), limit } : null
  }
  // Pins that still count: a deleted or expired message leaves the bar, as on iOS.
  count(chatId: string): number {
    const owner = this.owner
    return owner && owner.dialog.summary.id === chatId ? this.items(owner).filter(item => item.status !== 'unavailable').length : 0
  }
  pinned(chatId: string, messageId: string): { forMe: boolean; forAll: boolean } | null {
    const owner = this.owner
    const entry = owner && owner.dialog.summary.id === chatId ? this.entries(owner).find(item => item.id === messageId) : undefined
    return entry ? { forMe: entry.forMe, forAll: entry.forAll } : null
  }
  position(chatId: string, messageId: string): MessagePosition | null {
    const owner = this.owner
    return owner && owner.dialog.summary.id === chatId ? this.items(owner).find(item => item.id === messageId)?.position ?? null : null
  }
  async setForMe(chatId: string, messageId: string, on: boolean): Promise<void> {
    const owner = this.owner
    if (!owner || owner.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
    await this.store({ kind: 'bookmark-set', chatId, messageId, on })
    await this.read(owner)
  }
  // #906: a pin for everyone that the other side is not to be told of. It is shown here as any other pin for everyone.
  async setForAllHere(chatId: string, messageId: string, on: boolean): Promise<void> {
    const owner = this.owner
    if (!owner || owner.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
    await this.store({ kind: 'bookmark-set', chatId, messageId, on, all: true })
    await this.read(owner)
  }
  // #1182 (contracts/1182, 12-28 11:32): a chat had back for this account alone has its pins again, as ones made while the other side is blocked — on each
  // device once for a restore, so one taken down since stays down. Not kept (the store did not answer): the next word of the server's asks again.
  private readonly restored = new Set<string>()
  putBack(rooms: Iterable<[string, { restored?: string; sees?: { pins?: string[] } }]>): void {
    for (const [chatId, { restored, sees }] of rooms) {
      const key = `${chatId} ${restored}`
      if (!restored || !sees?.pins?.length || this.restored.has(key)) continue
      this.restored.add(key)
      void this.store<boolean>({ kind: 'bookmarks-restored', chatId, restored, messageIds: sees.pins }).then(put => {
        const owner = this.owner
        if (put && owner?.dialog.summary.id === chatId) this.readSoon(owner, 0)
      }).catch(() => { this.restored.delete(key) })
    }
  }
  forAllHere(chatId: string, messageId: string): boolean { return this.owner?.dialog.summary.id === chatId && this.owner.here.includes(messageId) }
  expectForAll(chatId: string, messageId: string, pinned: boolean): void {
    const owner = this.owner
    if (!owner || owner.dialog.summary.id !== chatId) return
    this.expected.set(messageId, pinned); this.watch(owner); this.changed()
  }
  forgetExpected(messageId: string): void {
    if (!this.expected.delete(messageId) || !this.owner) return
    this.watch(this.owner); this.changed()
  }
}

// The words for a pin or unpin for everyone that did not go through (session.ts pinMessage). #100 (review 12-17 04:3x): one
// the server's rules refused for certain — permission denied (gRPC 7), 9f19c41f takes the same rights the phones read —
// says why, in the three apps' one wording (iOS 6fff5ab4 MorsePinPermission.refusalText); any other keeps its words.
export function pinForAllFailureText(error: unknown, pin: boolean): string {
  const failure = error as { uncertain?: boolean; code?: number } | null
  if (failure?.uncertain) return tr('고정 결과를 확인하지 못했습니다. 잠시 후 다시 확인해 주세요.')
  if (failure?.code === 7) return tr('이 대화에서는 모두에게 고정할 수 없어요.')
  return pin ? tr('메시지를 모두에게 고정하지 못했습니다.') : tr('고정을 해제하지 못했습니다.')
}
