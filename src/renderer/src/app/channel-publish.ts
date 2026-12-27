import { OwnWords } from '../../../shared/own-words'
import type { PostDraftVisibility } from '../../../shared/channel-post-drafts'
import type { CommentReplyTarget } from '../../../shared/channel-comment-drafts'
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
interface JournalSnapshot { status: 'loading' | 'ready' | 'error'; busy: boolean; canSend: boolean; message: string; pending: { id: string; state: CreationState } | null; progress?: { loaded: number; total: number } | null; canCheck?: boolean; observation?: { message: string; outcome?: string; observedAt?: number } | null }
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
// sent again: on request the server state is read and, once the user agrees, the old
// device record is closed so a new request can start.
const offered = new Set<string>()
export function offerRecovery(key: string, check: (() => Promise<string | null>) | null, dismiss: () => Promise<unknown>): void {
  if (offered.has(key)) return
  offered.add(key)
  const recover = async (): Promise<void> => {
    const observed = check ? await check().catch(() => null) : null
    const text = tr('{0} 기록을 닫으면 새로 진행할 수 있습니다. 이전 요청이 이미 반영되었다면 같은 내용이 한 번 더 반영될 수 있습니다.', [observed || tr('서버에 반영되었는지 확인하지 못했습니다.')])
    if (!await confirmBox({ title: tr('결과를 모르는 이전 요청'), text, confirm: tr('기록 닫기') })) { offered.delete(key); return }
    try { await trackWrite(dismiss()); controller.toast(tr('이전 기록을 닫았습니다. 다시 시도해 주세요.')) }
    catch (reason) { offered.delete(key); controller.toast(errorText(reason, tr('기록을 닫지 못했습니다.')), 'error') }
  }
  controller.toast(tr('이전 요청의 결과를 아직 몰라 새로 진행할 수 없습니다.'), 'default', { label: tr('확인'), run: () => { void recover() } })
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
    offerRecovery(`journal:${old.id}`, state.canCheck === undefined ? null : async () => {
      const current = latest()
      if (!current) return null
      await pipeline.action({ id: current.id, state: current.state, action: 'check' })
      return await waitFor(() => { const value = pipeline.current(); return value && !value.busy && value.observation ? value.observation.message : null }, 5000).catch(() => null)
    }, async () => {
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
  if (outcome === 'confirmed' || outcome === 'rejected') await pipeline.action({ id, state: outcome, action: 'dismiss' }).catch(() => {})
  if (outcome === 'rejected') throw new Error(messages.rejected)
  if (outcome === 'confirmed') return 'done'
  if (messages.unknown) void follow(messages.unknown.accountUid, id, unknownRequest(pipeline, id, messages.unknown))
  return 'unconfirmed'
}

// A post or a comment goes through a journal that carries it on by itself (channel-post-creation.ts): what never left
// goes when the connection is back, and one whose outcome is unknown is looked for and sent again under its id. So one
// still on its way is never closed to make room for the next, and «on its way» is an answer, not a failure. Only one
// goes at a time, as before; a second waits for the person to send it again once the first is done.
interface QueuedMessages extends JournalMessages { busy: string; queued: string }
// #658: posts whose sending was stopped here, so the box that waits for one says nothing and keeps its words and pictures.
const stopped = new Map<string, Promise<boolean>>()
function stopSending(id: string, dismiss: () => Promise<void>): Promise<boolean> {
  const known = stopped.get(id)
  if (known) return known
  const task = trackWrite(dismiss()).then(() => { controller.toast(tr('보내기를 취소했습니다.')); return true }, reason => {
    stopped.delete(id); controller.toast(errorText(reason, tr('기록을 닫지 못했습니다.')), 'error'); return false
  })
  stopped.set(id, task); return task
}
const cancelQuestion = (): Promise<boolean> => confirmBox({ title: tr('보내기 취소'), text: tr('보내는 중인 이전 항목을 취소할까요? 이미 서버에 반영되었을 수 있습니다.'), confirm: tr('보내기 취소'), danger: true })
// The post whose photos and videos are going up now. ask: not from its own box, where everything stays.
export async function cancelPost(accountUid: string, ask: boolean): Promise<void> {
  const id = desktop.value?.postCreation?.progress ? desktop.value.postCreation.pending?.id : undefined
  if (!id || (ask && !await cancelQuestion())) return
  const now = desktop.value?.postCreation?.pending
  if (now?.id === id && now.state === 'prepared') await stopSending(id, () => window.morse.postCreationAction(accountUid, { id, state: 'prepared', action: 'dismiss' }))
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
    controller.toast(messages.busy, 'default', { label: tr('보내기 취소'), run: () => { void cancel() } })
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
    const prepared = await waitFor(record, 5000, messages.waiting)
    if (!prepared.canSend) {
      await pipeline.action({ id, state: 'prepared', action: 'dismiss' }).catch(() => {})
      throw new Error(messages.denied)
    }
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
  denied: tr('지금은 이 채널에 글을 게시할 수 없습니다. 권한과 연결을 확인해 주세요.'),
  rejected: tr('글을 게시하지 못했습니다. 작성한 내용은 초안에 남아 있습니다.'),
  busy: tr('이전 글을 아직 보내고 있습니다. 보낸 뒤 다시 게시해 주세요.'),
  queued: tr('글을 보내는 중입니다. 연결되면 자동으로 게시합니다.')
}
const commentMessages: QueuedMessages = {
  waiting: tr('이전 댓글의 등록 결과를 확인하고 있습니다. 잠시 후 다시 시도해 주세요.'),
  denied: tr('지금은 이 게시물에 댓글을 달 수 없습니다. 게시물과 연결을 확인해 주세요.'),
  rejected: tr('댓글을 등록하지 못했습니다. 작성한 내용은 초안에 남아 있습니다.'),
  busy: tr('이전 댓글을 아직 보내고 있습니다. 보낸 뒤 다시 등록해 주세요.'),
  queued: tr('댓글을 보내는 중입니다. 연결되면 자동으로 등록합니다.')
}
// #742 · #743: a new note and an edited one, the same way.
const noteMessages: QueuedMessages = {
  waiting: tr('이전 노트 저장 결과를 확인하고 있습니다. 잠시 후 다시 시도해 주세요.'),
  denied: tr('지금은 노트를 저장할 수 없습니다. 연결을 확인해 주세요. 작성한 내용은 이 기기에 남아 있습니다.'),
  rejected: tr('노트를 저장하지 못했습니다. 작성한 내용은 «새 노트»에 남아 있습니다.'),
  busy: tr('이전 노트를 아직 저장하고 있습니다. 끝난 뒤 다시 저장해 주세요.'),
  queued: tr('노트를 저장하는 중입니다. 연결되면 자동으로 저장합니다.')
}
const noteTextMessages: QueuedMessages = { ...noteMessages, rejected: tr('노트를 저장하지 못했습니다. 편집 내용은 이 기기에 남아 있습니다.') }
// #743: the save of a note whose changes are let go, when it is on its way. false: the person kept it on, or it could not be stopped.
export async function stopNoteSave(accountUid: string, noteId: string, ask: boolean): Promise<boolean> {
  const going = () => { const value = desktop.value?.noteTextSave?.pending; return value?.noteId === noteId && (value.state === 'prepared' || value.state === 'submitted') ? value : null }
  if (!going()) return true
  if (ask && !await cancelQuestion()) return false
  const now = going()
  return !now || await stopSending(now.id, () => window.morse.noteTextSaveAction(accountUid, { id: now.id, state: now.state, action: 'dismiss' }))
}
desktop.subscribe(() => {
  const value = desktop.value
  settleInBackground(value?.postCreation?.pending, value?.postCreation?.busy ?? true, postMessages.rejected, (uid, action) => window.morse.postCreationAction(uid, action))
  settleInBackground(value?.commentCreation?.pending, value?.commentCreation?.busy ?? true, commentMessages.rejected, (uid, action) => window.morse.commentCreationAction(uid, action))
  settleInBackground(value?.noteCreation?.pending, value?.noteCreation?.busy ?? true, noteMessages.rejected, (uid, action) => window.morse.noteCreationAction(uid, action))
  settleInBackground(value?.noteTextSave?.pending, value?.noteTextSave?.busy ?? true, noteTextMessages.rejected, (uid, action) => window.morse.noteTextSaveAction(uid, action))
})

export const queuedPostText = postMessages.queued
export const queuedCommentText = commentMessages.queued
export const queuedNoteText = noteMessages.queued
export function publishPost(accountUid: string, post: { channelId: string; text: string; visibility: PostDraftVisibility; draftRevision: string }, photos: import('../../../shared/channel-post-photo').PostMediaInput[] = []): Promise<'done' | 'queued'> {
  return runQueued({
    current: () => desktop.value?.postCreation ?? null,
    refresh: () => window.morse.refreshPostCreation(accountUid),
    action: action => window.morse.postCreationAction(accountUid, action),
    prepare: id => window.morse.preparePostCreation(accountUid, { ...post, id }, photos)
  }, postMessages)
}

export function publishComment(accountUid: string, comment: { channelId: string; postId: string; text: string; draftRevision: string; parent: CommentReplyTarget | null; surface?: 'public-preview' }): Promise<'done' | 'queued'> {
  const { parent, surface, ...fields } = comment
  return runQueued({
    current: () => desktop.value?.commentCreation ?? null,
    refresh: () => window.morse.refreshCommentCreation(accountUid),
    action: action => window.morse.commentCreationAction(accountUid, action),
    prepare: id => window.morse.prepareCommentCreation(accountUid, { ...fields, id, ...(surface ? { surface } : {}), ...(parent ? { parent } : {}) })
  }, commentMessages)
}

export function createNote(accountUid: string, note: Omit<import('../../../shared/space-note-creation').NoteCreationPrepare, 'id'>, id: string): Promise<'done' | 'queued'> {
  return runQueued({
    current: () => desktop.value?.noteCreation ?? null,
    refresh: () => window.morse.refreshNoteCreation(accountUid),
    action: action => window.morse.noteCreationAction(accountUid, action),
    prepare: requestId => window.morse.prepareNoteCreation(accountUid, { ...note, id: requestId })
  }, noteMessages, id)
}

// prepare: takes the words as they are when the save starts.
export function saveNoteText(accountUid: string, prepare: (id: string) => Promise<void>): Promise<'done' | 'queued'> {
  return runQueued({
    current: () => desktop.value?.noteTextSave ?? null,
    refresh: () => window.morse.refreshNoteTextSave(accountUid),
    action: action => window.morse.noteTextSaveAction(accountUid, action),
    prepare
  }, noteTextMessages)
}
