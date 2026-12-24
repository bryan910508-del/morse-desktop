import { randomUUID } from 'node:crypto'
import { comparePosition, type ChatMessage } from '../../shared/model'
import type { ForwardDrop, ForwardSource } from '../../shared/forward'
import { forwardDraftView, type ForwardDraftItem, type ForwardDraftView } from '../../shared/forward-draft'
import type { MediaRequest } from '../../shared/media'
import type { MediaResource } from '../media/media-document'

// F-forward: the forward waiting in a chat's field, per chat of one account, in memory only — tdesktop's
// History::_forwardDrafts (history.h:724; nothing under storage/ writes it, so an app started again has none). The
// account's session holds it, so another account has its own and a sign-out takes it away. It names the messages and
// what the field's bar shows of them; their content is read again when the person sends (readDraftSources).
export interface HeldForwardDraft {
  sourceChatId: string; sources: ForwardSource[]; items: ForwardDraftItem[]; drop: ForwardDrop | null
  // A send clears the draft it took, never one set since (a revision is never used twice in a session).
  revision: number
  // The draft's own name across runs (revisions count from 1 again when the app starts): a scheduled forward's copies
  // take fixed ids from it (scheduled-forward.ts forwardCopyId, review 18:0x F6).
  key: string
}
export class ForwardDrafts {
  private readonly drafts = new Map<string, HeldForwardDraft>()
  private revisions = 0
  private readonly run = randomUUID()
  constructor(private readonly changed: (chatId: string) => void) {}
  get(chatId: string): HeldForwardDraft | null { return this.drafts.get(chatId) ?? null }
  view(chatId: string): ForwardDraftView | null {
    const draft = this.drafts.get(chatId)
    return draft ? forwardDraftView(chatId, draft.sourceChatId, draft.revision, draft.items, draft.drop) : null
  }
  // A new forward starts with the names kept (Data::ForwardDraft options = PreserveInfo, data_types.h:405).
  set(chatId: string, value: { sourceChatId: string; sources: ForwardSource[]; items: ForwardDraftItem[]; drop?: ForwardDrop | null }): ForwardDraftView {
    const revision = ++this.revisions
    this.drafts.set(chatId, { sourceChatId: value.sourceChatId, sources: [...value.sources], items: [...value.items], drop: value.drop ?? null, revision, key: `${this.run}.${revision}` })
    this.changed(chatId)
    return this.view(chatId)!
  }
  setDrop(chatId: string, drop: ForwardDrop | null): ForwardDraftView | null {
    const draft = this.drafts.get(chatId)
    if (!draft) return null
    if (draft.drop !== drop) { this.drafts.set(chatId, { ...draft, drop }); this.changed(chatId) }
    return this.view(chatId)
  }
  // × in the bar (cancelFieldAreaState, history_widget.cpp:10830-10831, no question), or the draft's own send.
  clear(chatId: string, revision?: number): boolean {
    const draft = this.drafts.get(chatId)
    if (!draft || (revision !== undefined && draft.revision !== revision)) return false
    this.drafts.delete(chatId)
    this.changed(chatId)
    return true
  }
  // «받는 이 바꾸기» to one chat (draft_options.cpp:1053-1060 takes the draft and the forward box sets it on the chat chosen).
  move(from: string, to: string): ForwardDraftView | null {
    const draft = this.drafts.get(from)
    if (!draft) return null
    if (from === to) return this.view(to)
    this.clear(from)
    return this.set(to, draft)
  }
}

// The messages of a draft, read again when it is sent: tdesktop keeps their ids and resolves them to the items that still
// exist, writing the draft again without the ones gone (History::resolveForwardDraft, history.cpp:531-551). A message
// deleted or no longer forwardable since is left out; the rest go in the order they were written.
export async function readDraftSources<T extends { message: ChatMessage }>(sources: readonly ForwardSource[], read: (messageId: string) => Promise<T | null>): Promise<T[]> {
  const found: T[] = []
  for (const source of sources) {
    const value = await read(source.messageId)
    if (value) found.push(value)
  }
  return found.sort((a, b) => comparePosition(a.message.position, b.message.position))
}

// F-forward «검토 정함 4»: the pictures of the options box's preview. Media are answered only for the open room's messages
// (session.ts mediaResourceFor); the draft's originals may be in another. While its box is open, the key answers for those
// originals — read again from the server as a send reads them — and for nothing else; the box closing lets it go.
export class ForwardPreviewKey {
  private held: { chatId: string; sourceChatId: string; parts: Map<string, { version: string; resources: MediaResource[] }> } | null = null
  // Self-review ≈12-31 F2: each preview read holds a ticket. A box closed while its read was on its way, or a newer read,
  // voids it, so a late answer opens nothing and takes nothing from the box open now.
  private tickets = 0
  private pending: { chatId: string; ticket: number } | null = null
  begin(chatId: string): number {
    this.pending = { chatId, ticket: ++this.tickets }
    return this.tickets
  }
  open(ticket: number, chatId: string, sourceChatId: string, sources: readonly { message: ChatMessage; resources: MediaResource[] }[]): void {
    if (this.pending?.ticket !== ticket || this.pending.chatId !== chatId) return
    this.pending = null
    this.held = { chatId, sourceChatId, parts: new Map(sources.map(source => [source.message.id, { version: source.message.version, resources: source.resources }])) }
  }
  close(chatId?: string): void {
    if (chatId === undefined || this.pending?.chatId === chatId) this.pending = null
    if (chatId === undefined || this.held?.chatId === chatId) this.held = null
  }
  resource(chatId: string, request: Pick<MediaRequest, 'messageId' | 'version' | 'index'>): MediaResource | null {
    const part = this.held?.sourceChatId === chatId ? this.held.parts.get(request.messageId) : undefined
    return part && part.version === request.version ? part.resources[request.index] ?? null : null
  }
}
