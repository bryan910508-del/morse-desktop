import type { MediaRequest } from '../../shared/media'
import { mediaResources, type MediaResource } from '../media/media-document'
import type { FirestoreReader } from '../network/firestore-rpc'
import { readMessage, watchMessages } from './held-messages'
import { decodeMessage, documents, historyReadable, roomMediaNames, type FirestoreDocument, type ReadDialog } from '../network/firestore-values'

// #508: the message a media viewer shows, held by the viewer itself. A picture or video opened from the shared media list was
// known only to that list, so a list that closed (its panel moved to another column as the window took the full screen, another
// tab, the room read again) or lost its rows took the viewer's message with it. tdesktop's viewer keeps the item it opened
// (OverlayWidget::_message) and lets go only when it is destroyed. Held here until the viewer closes: the message is
// watched, so one deleted or closed to this account goes from the viewer too, and a line that drops changes nothing.
export class ViewedMessage {
  private held: { chatId: string; messageId: string; doc: FirestoreDocument } | null = null
  private watching: AbortController | null = null
  constructor(private readonly dialog: (chatId: string) => ReadDialog | null, private readonly hidden: (chatId: string, messageId: string) => boolean,
    private readonly reader: () => FirestoreReader | null, private readonly signal: AbortSignal, private readonly gone: () => void) {}

  holds(chatId: string, messageId: string): boolean { return this.held?.chatId === chatId && this.held.messageId === messageId }
  // `known`: the message as the list has it; without one it is read once from the server.
  async hold(chatId: string, messageId: string, known: FirestoreDocument | null): Promise<void> {
    if (this.holds(chatId, messageId) && this.watching) return
    this.clear()
    const reader = this.reader(), dialog = this.dialog(chatId)
    if (!reader || !dialog) return
    const abort = this.watching = new AbortController(), signal = AbortSignal.any([abort.signal, this.signal])
    const name = `${documents}/chats/${chatId}/messages/${messageId}`
    let doc = known
    if (!doc) { try { doc = await readMessage(reader, dialog, messageId, signal) } catch { doc = null } }
    if (this.watching !== abort) return
    if (!doc) { this.clear(); return }
    this.held = { chatId, messageId, doc }
    watchMessages(reader, dialog, [name], signal, {
      snapshot: rows => {
        if (this.watching !== abort || !this.held) return
        const next = rows.get(name)
        if (next) this.held.doc = next; else this.clear()
        this.gone()
      },
      state: state => { if (state === 'error' && this.watching === abort) { this.clear(); this.gone() } },
      reconnecting: () => {}
    }, 1)
  }
  // By the message, not by its version: the viewer keeps showing it when a caption or a reaction changed it.
  resource(chatId: string, request: MediaRequest): MediaResource | null {
    if (!this.held || !this.holds(chatId, request.messageId) || this.hidden(chatId, request.messageId)) return null
    const dialog = this.dialog(chatId)
    if (!dialog || !historyReadable(dialog)) return null
    const message = decodeMessage(this.held.doc, dialog)
    if (!message || message.encrypted || message.system || !message.readEligible) return null
    return mediaResources(this.held.doc, roomMediaNames(this.held.doc, dialog), message.kind, false)[request.index] ?? null
  }
  clear(): void { const watching = this.watching; this.watching = null; this.held = null; watching?.abort() }
}
