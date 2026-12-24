import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ReplyDraft } from '../../src/main/accounts/reply-draft'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { ReplyDraftCommand } from '../../src/main/storage/reply-draft-table'

// P2 gaps-63 = backlog #337 (gaps-53 3-1, review 13:45 «맨 먼저»): the message being answered reaches its auto-delete time —
// the reply stayed, «원본 메시지를 볼 수 없습니다» in red, and sending was refused. tdesktop drops the reply when the item
// goes (history_widget.cpp:8387-8393 · :8358-8366). Deleted for everyone already drops it (B354, b354-deleted-replies).
const chatId = 'chat1', me = 'me', peer = 'peer'
const dialog = {
  summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
  cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me
} as unknown as ReadDialog
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
// Backlog #357: wait for the condition, not a fixed time a busy machine outruns.
const until = async (done: () => boolean, ms = 10000): Promise<void> => { for (const end = Date.now() + ms; !done() && Date.now() < end;) await wait(10) }

test('G63-337 the reply being written goes when its original reaches its auto-delete time', async () => {
  // Far enough ahead that the draft is surely «ready» first, however slow the machine (#357: 60 ms was not).
  const deleteAt = Date.now() + 1500
  const original: FirestoreDocument = {
    name: `${documents}/chats/${chatId}/messages/o1`, updateTime: { seconds: '1', nanos: 0 },
    fields: { createdAt: { timestampValue: { seconds: String(Math.floor(Date.now() / 1000) - 60), nanos: 0 } }, senderId: { stringValue: peer },
      text: { stringValue: 'o1' }, type: { stringValue: 'text' }, status: { stringValue: 'sent' },
      deleteAt: { timestampValue: { seconds: String(Math.floor(deleteAt / 1000)), nanos: (deleteAt % 1000) * 1_000_000 } } }
  } as unknown as FirestoreDocument
  const commands: ReplyDraftCommand[] = []
  let selection: { selectionId: string; messageId: string } | null = { selectionId: 's1', messageId: 'o1' }
  const store = (async (command: ReplyDraftCommand) => { commands.push(command); if (command.kind === 'reply-clear') selection = null; return command.kind === 'reply-draft' ? selection : null }) as never
  const fake = { watch: (_t: unknown, _s: AbortSignal, e: WatchEvents) => { queueMicrotask(() => { e.snapshot(new Map([[original.name, original]])); e.state('ready') }); return () => {} } } as unknown as FirestoreReader
  const draft = new ReplyDraft(new AbortController().signal, store, () => {}, () => false)
  draft.bind(dialog, fake); await until(() => draft.snapshot(chatId).status === 'ready', 1000)
  assert.equal(draft.snapshot(chatId).status, 'ready')
  assert.ok(!commands.some(command => command.kind === 'reply-clear'), 'kept until the time comes')
  await until(() => commands.some(command => command.kind === 'reply-clear'))
  assert.ok(commands.some(command => command.kind === 'reply-clear'), 'cancelled at the auto-delete time')
  assert.equal(draft.snapshot(chatId).selection, null, 'no red «unavailable» reply holding the send')
})
