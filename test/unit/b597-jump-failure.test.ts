import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// B597 (contract B597-jump-failure §①, review 21:2x): a jump inside an open room (a search result, a reply's quote, the
// pinned bar) whose read around the message fails for the network keeps the window, its rows, its place and its live
// tail — tdesktop keeps the history when the request around a message fails (messagesFailed → _delayedShowAtRequest = 0,
// history_widget.cpp:4804-4805). It used to empty the room and listen from the newest again, which offline left it blank
// under «…최신 메시지를 다시 불러왔어요».
const chatId = 'chat1', me = 'me', peer = 'peer'
const dialog = {
  summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
  cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me
} as unknown as ReadDialog
const doc = (index: number): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/m${index}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(1_750_000_000 + index), nanos: 0 } }, senderId: { stringValue: peer }, text: { stringValue: `m${index}` }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } }
} as unknown as FirestoreDocument)
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

for (const code of ['network', 'cancelled'] as const) {
  test(`a read around the message that fails (${code}) keeps the rows, the place, the focus and the live tail, and says to try again`, async () => {
    const watches: WatchEvents[] = [], stopped: number[] = []
    const reader = {
      watch: (_target: unknown, _signal: AbortSignal, events: WatchEvents) => {
        const index = watches.push(events) - 1
        queueMicrotask(() => { events.snapshot(new Map([doc(3), doc(2), doc(1)].map(row => [row.name, row]))); events.state('ready') })
        return () => { stopped.push(index) }
      },
      query: async () => { throw new ReadFailure(code) }
    } as unknown as FirestoreReader
    let revision = 0
    const history = new HistoryReader(dialog, reader, () => {}, () => ++revision)
    history.start(); await tick()
    const before = history.snapshot
    assert.equal(before.status, 'ready'); assert.deepEqual(before.messages.map(message => message.id), ['m1', 'm2', 'm3'])
    await assert.rejects(history.jump({ seconds: 1_749_999_000, nanoseconds: 0, id: 'old' }), /^Error: 메시지로 이동하지 못했습니다\. 연결을 확인한 뒤 다시 시도해 주세요\.$/)
    await tick()
    const after = history.snapshot
    assert.equal(after.revision, before.revision, 'nothing on screen changed')
    assert.deepEqual(after.messages.map(message => message.id), ['m1', 'm2', 'm3'], 'the rows stay')
    assert.equal(after.status, 'ready'); assert.equal(after.focusMessageId, before.focusMessageId); assert.equal(after.newerAvailable, before.newerAvailable)
    assert.deepEqual([watches.length, stopped.length], [1, 0], 'the live tail is neither stopped nor listened to again')
    // The tail still brings what comes next: the window is attached to the newest as it was.
    watches[0]!.snapshot(new Map([doc(4), doc(3), doc(2), doc(1)].map(row => [row.name, row])))
    await tick()
    assert.ok(history.snapshot.messages.some(message => message.id === 'm4'), 'a new message still arrives')
  })
}

test('the order in jump: the tail stops only after the read around succeeded; anything else still returns to the latest page', () => {
  const source = readFileSync('src/main/accounts/history-reader.ts', 'utf8')
  const body = source.slice(source.indexOf('  async jump(target: MessagePosition'), source.indexOf('  // B184: reading down from a window'))
  // #479: the read around is aroundRows (also read as the room opens, prepareUnread); the jump awaits it before it moves.
  const queried = Math.max(body.indexOf('await Promise.all(['), body.indexOf('await this.aroundRows(target, signal)')), moved = body.indexOf('moved = true'), stop = body.indexOf('this.stopTail?.(); this.stopTail = null; this.stopGroups()\n        this.following = false')
  assert.ok(queried > 0 && queried < moved && moved < stop, 'nothing on screen moves before the read around is in')
  assert.match(body, /if \(!moved && \(code === 'network' \|\| code === 'cancelled'\)\) throw new JumpFailure\('network', tr\('메시지로 이동하지 못했습니다\. 연결을 확인한 뒤 다시 시도해 주세요\.'\)\)\n\s+if \(!moved && missing\) throw new JumpFailure\('missing', tr\('메시지를 찾을 수 없습니다\.'\)\)/)
  assert.match(body, /missing = reason !== 'cursor'/, 'a read that does not line up is not a missing message')
  assert.match(body, /throw new Error\(tr\('메시지로 이동하지 못했습니다\. 최신 메시지를 다시 불러왔어요\.'\)\)/, 'the old way back stays for the rest')
  assert.equal((en as Record<string, string>)['메시지로 이동하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.'], "Couldn't go to the message. Check your connection and try again.")
  assert.equal((ru as Record<string, string>)['메시지로 이동하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.'], 'Не удалось перейти к сообщению. Проверьте подключение и попробуйте ещё раз.')
})
