import { OwnWords } from '../../../shared/own-words'
import type { PostDraftVisibility } from '../../../shared/channel-post-drafts'
import type { CommentReplyTarget } from '../../../shared/channel-comment-drafts'
import type { PendingPostCreation } from '../../../shared/channel-post-creation'
import type { PostMediaInput } from '../../../shared/channel-post-photo'
import type { WaitingComment } from '../../../shared/channel-comment-creation'
import { desktop } from './store'
import { waitFor } from './contacts'
import { trackWrite } from './drafts'
import { controller } from './ui'
import { errorText } from './format'
import { confirmBox } from '../ui/layers'
import { follow, settleNow, type Ending, type UnknownRequest } from './unknown-outcome'
import { tr } from '../../../shared/i18n'

type CreationState = 'prepared' | 'submitted' | 'confirmed' | 'rejected'
interface CreationAction { id: string; state: CreationState; action: 'send' | 'check' | 'dismiss' }
interface JournalSnapshot { status: 'loading' | 'ready' | 'error'; busy: boolean; canSend: boolean; message: string; pending: { id: string; state: CreationState } | null; progress?: { loaded: number; total: number } | null; canCheck?: boolean; observation?: { outcome?: string; observedAt?: number } | null }
export interface Journal {
  current(): JournalSnapshot | null
  refresh(): Promise<void>
  action(action: CreationAction): Promise<void>
  prepare(id: string): Promise<void>
}
export interface JournalMessages { waiting: string; denied: string; rejected: string
  // #840: how one whose answer never came is told of once the server was read for it (unknown-outcome.ts): what its check's outcome means, and the words.
  unknown?: UnknownWords }
// same: whether the one still unknown is what is pressed now; without it, the box that asks keeps what was typed and the person sees it is there already.
export interface UnknownWords { accountUid: string; meaning(outcome: string): Ending | null; done: string; not: string; after?(ending: Ending): void
  same?(old: Readonly<Record<string, unknown>>): boolean }
function unknownRequest(pipeline: Journal, id: string, words: UnknownWords): UnknownRequest {
  // An account shown again starts with its records unread.
  const record = async (): Promise<JournalSnapshot | null> => {
    const value = pipeline.current()
    if (value && (value.status !== 'loading' || value.busy)) return value
    await pipeline.refresh(); return pipeline.current()
  }
  return {
    look: async () => {
      const value = await record()
      if (!value || value.status !== 'ready') return null
      if (value.pending?.id !== id || value.pending.state !== 'submitted') return 'closed'
      // What was seen the time before stays for a while (30 s), and the answer can come ahead of the state that carries the new one.
      const before = value.observation?.observedAt
      await pipeline.action({ id, state: 'submitted', action: 'check' })
      const seen = await waitFor(() => { const now = pipeline.current(); return now && !now.busy && now.observation && now.observation.observedAt !== before ? now.observation : null }, 5000)
      return seen.outcome ? words.meaning(seen.outcome) : null
    },
    ended: async ending => {
      await trackWrite(pipeline.action({ id, state: 'submitted', action: 'dismiss' }))
      controller.toast(ending === 'done' ? words.done : words.not, ending === 'done' ? 'default' : 'error')
      words.after?.(ending)
    }
  }
}

// Thrown after the user was already told what happened; errorText turns it into no message.
export class SilentError extends Error { constructor() { super('silent'); this.name = 'SilentError' } }

// An earlier request whose result is unknown blocks the same kind of action. Nothing is
// sent again: once the user agrees, the old device record is closed so a new request can start.
// #1093: what the server shows now has been read before this (settleNow), and this is asked only when it did not tell — so the
// question says that, not what main's reading said for itself («not an atomic read of the two documents…»).
const offered = new Set<string>()
export function offerRecovery(key: string, dismiss: () => Promise<unknown>): void {
  if (offered.has(key)) return
  offered.add(key)
  const recover = async (): Promise<void> => {
    if (!await confirmBox({ title: tr('앞서 한 일을 확인하지 못했어요'), text: tr('이미 됐을 수도 있으니 먼저 확인해 주세요. 새로 하면 같은 일이 한 번 더 될 수 있어요.'), confirm: tr('새로 하기') })) { offered.delete(key); return }
    try { await trackWrite(dismiss()); controller.toast(tr('이제 다시 할 수 있어요. 한 번 더 눌러 주세요.')) }
    catch (reason) { offered.delete(key); controller.toast(errorText(reason, tr('기록을 닫지 못했습니다.')), 'error') }
  }
  controller.toast(tr('앞서 한 일이 됐는지 아직 확인하지 못했어요.'), 'default', { label: tr('확인', [], 'check'), run: () => { void recover() } })
}

// The durable creation journals (prepare → send → confirm) run without review
// steps: one press saves, sends and closes the record. An uncertain send keeps
// its record and is never repeated automatically.
export async function runJournal(pipeline: Journal, messages: JournalMessages, id: string = crypto.randomUUID()): Promise<'done' | 'unconfirmed'> {
  const idle = () => { const value = pipeline.current(); return value && value.status !== 'loading' && !value.busy ? value : null }
  const initial = pipeline.current()
  if (!initial || (initial.status === 'loading' && !initial.busy)) await pipeline.refresh().catch(() => {})
  let state = await waitFor(idle, 10000, messages.waiting)
  if (state.status === 'error') { await pipeline.refresh(); state = await waitFor(idle, 10000, messages.waiting) }
  if (state.status !== 'ready') throw new OwnWords(state.message || messages.waiting)
  let previous = state.pending
  if (previous?.state === 'submitted' && messages.unknown) {
    const request = unknownRequest(pipeline, previous.id, messages.unknown), ending = await settleNow(request)
    // It did go: that is said, and what was pressed now stays in its box — it may be the same thing once more. Another note, story or person is not.
    if (ending === 'done' && (messages.unknown.same?.({ ...previous }) ?? true)) { await request.ended(ending); throw new SilentError() }
    if (ending) previous = pipeline.current()?.pending ?? null
    if ((ending === 'not' || ending === 'done') && previous?.state === 'submitted') { await trackWrite(pipeline.action({ id: previous.id, state: 'submitted', action: 'dismiss' })); previous = null }
  }
  if (previous?.state === 'submitted') {
    const old = previous
    const latest = (): { id: string; state: CreationState } | null => { const value = pipeline.current()?.pending; return value?.id === old.id ? value : null }
    offerRecovery(`journal:${old.id}`, async () => {
      const current = latest()
      if (current) await pipeline.action({ id: current.id, state: current.state, action: 'dismiss' })
    })
    throw new SilentError()
  }
  if (previous) await trackWrite(pipeline.action({ id: previous.id, state: previous.state, action: 'dismiss' }))
  await trackWrite(pipeline.prepare(id))
  const record = () => { const value = idle(); return value?.pending?.id === id ? value : null }
  const prepared = await waitFor(record, 5000, messages.waiting)
  if (!prepared.canSend) {
    await pipeline.action({ id, state: 'prepared', action: 'dismiss' }).catch(() => {})
    throw new Error(messages.denied)
  }
  await trackWrite(pipeline.action({ id, state: 'prepared', action: 'send' }))
  const outcome = await waitFor(() => { const value = record(); return value && value.pending!.state !== 'prepared' ? value.pending!.state : null }, 5000).catch(() => null)
  // A refusal main has words for says them (a full discussion, B581 §4); closing the record clears them, so they are read before it.
  const refusal = outcome === 'rejected' ? record()?.message : ''
  if (outcome === 'confirmed' || outcome === 'rejected') await pipeline.action({ id, state: outcome, action: 'dismiss' }).catch(() => {})
  if (outcome === 'rejected') throw new Error(refusal || messages.rejected)
  if (outcome === 'confirmed') return 'done'
  if (messages.unknown) void follow(messages.unknown.accountUid, id, unknownRequest(pipeline, id, messages.unknown))
  return 'unconfirmed'
}

// A post or a note goes through a journal that carries it on by itself (channel-post-creation.ts): what never left
// goes when the connection is back, and one whose outcome is unknown is looked for and sent again under its id. So one
// still on its way is never closed to make room for the next, and «on its way» is an answer, not a failure. Only one
// goes at a time, as before; a second waits for the person to send it again once the first is done.
// #1079 · #1085: pressed without a line, it waits for one instead of being refused.
interface QueuedMessages extends Omit<JournalMessages, 'denied'> { busy: string; queued: string }
// #658: posts whose sending was stopped here, so the box that waits for one says nothing and keeps its words and pictures.
const stopped = new Map<string, Promise<boolean>>()
function stopSending(id: string, dismiss: () => Promise<void>): Promise<boolean> {
  const known = stopped.get(id)
  if (known) return known
  const task = trackWrite(dismiss()).then(() => { controller.toast(tr('전송을 취소했습니다.')); return true }, reason => {
    stopped.delete(id); controller.toast(errorText(reason, tr('기록을 닫지 못했습니다.')), 'error'); return false
  })
  stopped.set(id, task); return task
}
const cancelQuestion = (): Promise<boolean> => confirmBox({ title: tr('전송 취소'), text: tr('보내는 중인 이전 항목을 취소할까요? 이미 서버에 반영되었을 수 있습니다.'), confirm: tr('전송 취소'), danger: true })
// #1085: the photos and videos of a post that did not go, for its channel's next box: its words are in the draft again (channel-post-creation-table.ts restoreDraft).
const returned = new Map<string, PostMediaInput[]>()
export function takeReturnedMedia(accountUid: string, channelId: string): PostMediaInput[] {
  const key = `${accountUid}/${channelId}`, media = returned.get(key) ?? []
  returned.delete(key); return media
}
async function closeReturning(accountUid: string, post: { id: string; channelId: string; state: CreationState; photos: readonly unknown[] }): Promise<void> {
  const media = post.photos.length ? await window.morse.postCreationMedia(accountUid, post.id) : []
  await window.morse.postCreationAction(accountUid, { id: post.id, state: post.state, action: 'dismiss' })
  if (media.length) returned.set(`${accountUid}/${post.channelId}`, media)
}
// The post whose photos and videos are going up now, or that waits for the line. ask: not from its own box, where everything stays.
export async function cancelPost(accountUid: string, ask: boolean): Promise<boolean> {
  const goes = (): PendingPostCreation | null => { const value = desktop.value?.postCreation; return value?.pending && (value.progress || value.waiting) ? value.pending : null }
  const id = goes()?.id
  if (!id || (ask && !await cancelQuestion())) return false
  const now = goes()
  if (now?.id !== id || (now.state !== 'prepared' && now.state !== 'submitted')) return false
  return stopSending(id, () => ask ? closeReturning(accountUid, now) : window.morse.postCreationAction(accountUid, { id, state: now.state, action: 'dismiss' }))
}
// Records the composer is waiting on; the watch below leaves them to it.
const awaited = new Set<string>()
async function runQueued(pipeline: Journal, messages: QueuedMessages, id: string = crypto.randomUUID()): Promise<'done' | 'queued'> {
  const idle = () => { const value = pipeline.current(); return value && value.status !== 'loading' && !value.busy ? value : null }
  const initial = pipeline.current()
  if (!initial || (initial.status === 'loading' && !initial.busy)) await pipeline.refresh().catch(() => {})
  // #658: one whose photos and videos are going up is minutes from its end: it is said at once, not waited for.
  let state = initial?.progress ? initial : await waitFor(idle, 10000, messages.waiting)
  if (state.status === 'error') { await pipeline.refresh(); state = await waitFor(idle, 10000, messages.waiting) }
  if (state.status !== 'ready') throw new OwnWords(state.message || messages.waiting)
  const previous = state.pending
  if (previous && (previous.state === 'prepared' || previous.state === 'submitted')) {
    const cancel = async (): Promise<void> => {
      if (!await cancelQuestion()) return
      const current = pipeline.current()?.pending
      if (current?.id !== previous.id || (current.state !== 'prepared' && current.state !== 'submitted')) return
      await stopSending(current.id, () => pipeline.action({ id: current.id, state: current.state, action: 'dismiss' }))
    }
    controller.toast(messages.busy, 'default', { label: tr('전송 취소'), run: () => { void cancel() } })
    throw new SilentError()
  }
  // A settled one is closed to make room; the watch below may have closed it a moment ago.
  if (previous) await trackWrite(pipeline.action({ id: previous.id, state: previous.state, action: 'dismiss' })).catch(async () => {
    await pipeline.refresh().catch(() => {})
    if (pipeline.current()?.pending) throw new Error(messages.waiting)
  })
  awaited.add(id)
  try {
    await trackWrite(pipeline.prepare(id))
    const record = () => { const value = idle(); return value?.pending?.id === id ? value : null }
    await waitFor(record, 5000, messages.waiting)
    // The send returns when this attempt is over: on the server, refused, or waiting to go again by itself.
    await trackWrite(pipeline.action({ id, state: 'prepared', action: 'send' }))
    if (await stopped.get(id)) throw new SilentError()
    const outcome = await waitFor(() => record()?.pending?.state ?? null, 5000).catch(() => null)
    if (outcome === 'confirmed' || outcome === 'rejected') await pipeline.action({ id, state: outcome, action: 'dismiss' }).catch(() => {})
    if (outcome === 'rejected') throw new Error(messages.rejected)
    return outcome === 'confirmed' ? 'done' : 'queued'
  } finally { awaited.delete(id) }
}

// One that settles after the composer has moved on: a refusal is told once — its words are back in the draft
// (channel-post-creation-table.ts restoreDraft) — and a settled record is closed so the next can start.
const told = new Set<string>()
function settleInBackground(pending: { id: string; state: CreationState } | null | undefined, busy: boolean, rejected: string,
  dismiss: (accountUid: string, action: CreationAction) => Promise<void>): void {
  const accountUid = desktop.value?.activeAccountUid
  if (!accountUid || !pending || busy || awaited.has(pending.id) || told.has(pending.id) || (pending.state !== 'confirmed' && pending.state !== 'rejected')) return
  told.add(pending.id)
  if (pending.state === 'rejected') controller.toast(rejected, 'error')
  void dismiss(accountUid, { id: pending.id, state: pending.state, action: 'dismiss' }).catch(() => { told.delete(pending.id) })
}
const postMessages: QueuedMessages = {
  waiting: tr('이전 글의 게시 결과를 확인하고 있습니다. 잠시 후 다시 시도해 주세요.'),
  rejected: tr('글을 게시하지 못했습니다. 작성한 내용은 초안에 남아 있습니다.'),
  busy: tr('이전 글을 아직 보내고 있습니다. 보낸 뒤 다시 게시해 주세요.'),
  queued: tr('글을 보내는 중입니다. 연결되면 자동으로 게시합니다.')
}
// #742: a new note. An edited one goes by itself (#360, notes/note-editor.tsx).
const noteMessages: QueuedMessages = {
  waiting: tr('이전 노트 저장 결과를 확인하고 있습니다. 잠시 후 다시 시도해 주세요.'),
  rejected: tr('노트를 저장하지 못했습니다. 작성한 내용은 «새 노트»에 남아 있습니다.'),
  busy: tr('앞의 노트를 아직 저장하고 있어요. 쓴 글은 «새 노트»에 남아 있어요.'),
  queued: tr('노트를 저장하는 중입니다. 연결되면 자동으로 저장합니다.')
}
desktop.subscribe(() => {
  const value = desktop.value
  settleInBackground(value?.postCreation?.pending, value?.postCreation?.busy ?? true, postMessages.rejected, (uid, action) => {
    const post = value?.postCreation?.pending
    return post?.id === action.id && action.state === 'rejected' ? closeReturning(uid, post).catch(() => window.morse.postCreationAction(uid, action)) : window.morse.postCreationAction(uid, action)
  })
  tellRefusedComments(value?.commentCreation?.items ?? [])
  settleInBackground(value?.noteCreation?.pending, value?.noteCreation?.busy ?? true, noteMessages.rejected, (uid, action) => window.morse.noteCreationAction(uid, action))
})

export const queuedPostText = postMessages.queued
export const queuedNoteText = noteMessages.queued
export function publishPost(accountUid: string, post: { channelId: string; text: string; visibility: PostDraftVisibility; draftRevision: string; asked?: true }, photos: PostMediaInput[] = []): Promise<'done' | 'queued'> {
  return runQueued({
    current: () => desktop.value?.postCreation ?? null,
    refresh: () => window.morse.refreshPostCreation(accountUid),
    action: action => window.morse.postCreationAction(accountUid, action),
    prepare: id => window.morse.preparePostCreation(accountUid, { ...post, id }, photos)
  }, postMessages)
}

// #363: a comment is handed to the device's own queue (channel-comment-creation.ts), which has it once this returns: it stands in its post's list at once,
// goes by itself, and the next one can be written and sent meanwhile.
export function sendComment(accountUid: string, comment: { channelId: string; postId: string; text: string; draftRevision: string; parent: CommentReplyTarget | null; surface?: 'public-preview' }): Promise<void> {
  const { parent, surface, ...fields } = comment
  return trackWrite(window.morse.prepareCommentCreation(accountUid, { ...fields, id: crypto.randomUUID(), ...(surface ? { surface } : {}), ...(parent ? { parent } : {}) }))
}
// One the server refuses while the app is open is told of once, wherever the person is; its words go back to its post's empty field, or
// stay in its list to be sent again (channel-comments-panel.tsx).
const going = new Set<string>()
function tellRefusedComments(items: readonly WaitingComment[]): void {
  for (const item of items) {
    if (item.state === 'prepared' || item.state === 'submitted') going.add(item.id)
    else if (going.delete(item.id) && item.state === 'rejected') controller.toast(tr('댓글을 등록하지 못했습니다.'), 'error')
  }
}

export function createNote(accountUid: string, note: Omit<import('../../../shared/space-note-creation').NoteCreationPrepare, 'id'>, id: string): Promise<'done' | 'queued'> {
  return runQueued({
    current: () => desktop.value?.noteCreation ?? null,
    refresh: () => window.morse.refreshNoteCreation(accountUid),
    action: action => window.morse.noteCreationAction(accountUid, action),
    prepare: requestId => window.morse.prepareNoteCreation(accountUid, { ...note, id: requestId })
  }, noteMessages, id)
}
