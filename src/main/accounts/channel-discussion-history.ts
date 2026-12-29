import { broadcastDiscussion, discussionComposePolicy, type DiscussionComposePolicy } from './channel-discussion-compose'
import type { MessagePosition } from '../../shared/model'
import { comparePosition, withinCutoff } from '../../shared/model'
import { identifier } from '../../shared/validation'
import { channelAdminIndex } from './channel-admin-values'
import type { FirestoreReader } from '../network/firestore-rpc'
import { documents, documentVersion, stringField, timestamp, type FirestoreDocument, type ReadDialog } from '../network/firestore-values'
import { tr } from '../../shared/i18n'
import { channelDeleteRole, channelManagesPeople, channelPinsMessages } from './channel-delete-authority'

type Policy = { state: 'loading' | 'blocked' | 'ready'; cutoff: MessagePosition | null; message: string }
interface Batch { ids: string[]; state: 'loading' | 'blocked' | 'ready'; rows: Map<string, FirestoreDocument>; stop(): void }
// Any discussion marker requires resolution; malformed markers never become ordinary chats.
export function discussionChannel(doc: FirestoreDocument): string | null {
  const f = doc.fields, marked = doc.name.split('/').at(-1)?.startsWith('channel_discuss_') ||
    (f.isChannelDiscussion !== undefined && f.isChannelDiscussion.booleanValue !== false) ||
    (f.channelId !== undefined && f.channelId.stringValue !== '')
  if (!marked) return null
  if (f.type?.stringValue !== 'group' || f.isChannelDiscussion?.booleanValue !== true) throw new Error('Invalid discussion marker')
  return identifier(f.channelId?.stringValue)
}
// The later of two history boundaries; none when neither is set.
export function laterPosition(a: MessagePosition | null, b: MessagePosition | null): MessagePosition | null {
  if (!a) return b
  if (!b) return a
  return comparePosition(a, b) >= 0 ? a : b
}

export class ChannelDiscussionHistory {
  private reader: FirestoreReader | null = null
  private batches: Batch[] = []
  private signature = ''
  private generation = 0
  // #571 ㉢: rooms the server refused without this account's line, by the room's document as it was then. It is written again when the server's mark comes
  // or goes, so what is said there takes over from its next version on.
  private readonly refused = new Map<string, string>()
  private readonly versions = new Map<string, string>()
  constructor(private readonly uid: string, private readonly signal: AbortSignal, private readonly changed: () => void) {}
  clear(): void { this.generation++; for (const batch of this.batches) batch.stop(); this.batches = []; this.reader = null; this.signature = ''; this.refused.clear(); this.versions.clear() }
  setSource(reader: FirestoreReader | null, chats: Map<string, FirestoreDocument>): void {
    const ids = [...new Set([...chats.values()].flatMap(doc => { try { const id = discussionChannel(doc); return id ? [id] : [] } catch { return [] } }))].sort().slice(0, 100)
    const signature = JSON.stringify(ids)
    if (this.reader === reader && this.signature === signature) return
    this.clear(); this.reader = reader; this.signature = signature
    if (!reader || this.signal.aborted) return
    const generation = this.generation
    for (let offset = 0; offset < ids.length; offset += 30) {
      const group = ids.slice(offset, offset + 30)
      const paths = group.flatMap(id => [`${documents}/channels/${id}`, `${documents}/channels/${id}/subscribers/${this.uid}`, `${documents}/channels/${id}/admins/${this.uid}`])
      const batch: Batch = { ids: group, state: 'loading', rows: new Map(), stop: () => {} }
      this.batches.push(batch)
      let starting = true
      batch.stop = reader.watch({ documents: { documents: paths } }, this.signal, {
        snapshot: rows => {
          if (generation !== this.generation) return
          batch.rows = rows; batch.state = [...rows].every(([name, doc]) => paths.includes(name) && doc.name === name) ? 'ready' : 'blocked'
          if (batch.state === 'blocked') batch.rows.clear()
          this.changed()
        },
        // A discussion room's history stays readable while this watch reconnects: what it allowed still holds.
        reconnecting: () => {},
        state: state => {
          if (generation !== this.generation || state === 'ready') return
          batch.state = state === 'loading' ? 'loading' : 'blocked'; batch.rows.clear()
          if (!starting) this.changed()
        }
      }, paths.length, 1024 * 1024)
      starting = false
    }
  }
  // An open room may hold its dialog from an earlier version of the document: the one known now is what counts.
  private refuse(chatId: string): void {
    const version = this.versions.get(chatId)
    if (this.signal.aborted || version === undefined || this.refused.has(chatId)) return
    this.refused.set(chatId, version)
    queueMicrotask(() => { if (!this.signal.aborted && this.refused.has(chatId)) this.changed() })
  }
  // Whether the room is asked for from when this account subscribed: the channel hides what came before, or the server still keeps it (its mark follows the
  // channel by a few seconds, both ways), or has just refused it.
  private drawn(chat: FirestoreDocument, chatId: string, visible: boolean): boolean {
    const marked = chat.fields.historyFromSubscription?.booleanValue === true, version = documentVersion(chat)
    this.versions.set(chatId, version)
    if (marked || !visible || this.refused.get(chatId) !== version) this.refused.delete(chatId)
    return marked || !visible || this.refused.has(chatId)
  }
  apply(chat: FirestoreDocument, dialog: ReadDialog): void {
    let id: string | null
    try { id = discussionChannel(chat) } catch { this.assign(dialog, { state: 'blocked', cutoff: null, message: tr('토론방 소속 정보를 확인할 수 없습니다.') }); return }
    if (!id) return
    let compose: DiscussionComposePolicy | undefined
    dialog.summary.moderates = false
    dialog.summary.pins = false
    dialog.summary.managesPeople = false
    let policy: Policy = { state: 'blocked', cutoff: null, message: tr('토론방의 지난 메시지를 불러오지 못했어요. 다시 열어 주세요.') }
    const batch = this.batches.find(value => value.ids.includes(id!))
    if (batch?.state === 'loading') policy = { state: 'loading', cutoff: null, message: tr('토론방 기록 공개 범위를 확인하는 중…') }
    else if (batch?.state === 'ready') {
      try {
        const path = `${documents}/channels/${id}`, channel = batch.rows.get(path)
        if (!channel || stringField(channel.fields, 'discussionChatId', 160) !== dialog.summary.id) throw new Error('Discussion reference mismatch')
        const owner = identifier(stringField(channel.fields, 'ownerId', 160))
        if (stringField(chat.fields, 'createdBy', 160) !== owner) throw new Error('Discussion owner mismatch')
        const raw = channel.fields.discussionHistoryVisible
        const visible = raw === undefined ? true : raw.booleanValue
        if (typeof visible !== 'boolean') throw new Error('Unknown history policy')
        // #564: a channel that does not name its owner lists no admins either; my own place among them says it.
        const index = channelAdminIndex(channel).ids, runs = owner === this.uid || ((index?.has(this.uid) === true || owner === id) && batch.rows.has(`${path}/admins/${this.uid}`))
        const open: Policy = { state: 'ready', cutoff: null, message: raw === undefined ? tr('토론 이전 기록 공개 · 기본값') : tr('토론 이전 기록 열람 가능') }
        const line = runs ? null : this.subscribedAt(batch.rows.get(`${path}/subscribers/${this.uid}`)), room = dialog.summary.id
        const drawn = !runs && this.drawn(chat, room, visible)
        if (line) dialog.subscribed = { at: line, drawn, refused: () => { if (!drawn) this.refuse(room) } }
        if (owner === this.uid || (visible && !drawn)) policy = open
        else {
          if (!index) throw new Error('Unknown administrator index')
          if (runs) policy = { ...open, message: tr('확인된 관리자 · 토론 이전 기록 열람 가능') }
          else if (line) policy = { state: 'ready', cutoff: line, message: tr('구독 시각 이후의 토론 기록만 표시합니다.') }
          else throw new Error('Subscription time unavailable')
        }
        if (policy.state === 'ready') compose = discussionComposePolicy(this.uid, channel, batch.rows.get(`${path}/subscribers/${this.uid}`), batch.rows.get(`${path}/admins/${this.uid}`))
        dialog.summary.moderates = ['owner', 'moderator'].includes(channelDeleteRole(this.uid, channel, batch.rows.get(`${path}/admins/${this.uid}`), ''))
        // #100: who pins for everyone here (shared/pin-permission.ts).
        dialog.summary.pins = channelPinsMessages(this.uid, channel, batch.rows.get(`${path}/admins/${this.uid}`))
        dialog.summary.broadcast = broadcastDiscussion(channel)
        dialog.summary.managesPeople = channelManagesPeople(this.uid, channel, batch.rows.get(`${path}/admins/${this.uid}`))
      } catch { /* Keep uncertainty closed; never turn failed lookup into unlimited history. */ }
    } else if (!batch && this.reader) policy.message = tr('이 토론방의 지난 메시지는 이 기기에서 볼 수 없어요.')
    this.assign(dialog, policy, compose)
  }
  // When this account subscribed, which only the server writes; null where that cannot be told.
  private subscribedAt(subscriber: FirestoreDocument | undefined): MessagePosition | null {
    try {
      if (!subscriber || (subscriber.fields.uid !== undefined && stringField(subscriber.fields, 'uid', 160) !== this.uid) || !subscriber.fields.subscribedAt?.timestampValue) return null
      const at = timestamp(subscriber.fields.subscribedAt.timestampValue, '')
      return at.seconds === 0 && at.nanoseconds === 0 ? null : at
    } catch { return null }
  }
  private assign(dialog: ReadDialog, policy: Policy, compose?: DiscussionComposePolicy): void {
    dialog.summary.composeAccess = policy.state === 'ready' && compose?.allowed === true
    dialog.summary.composeMessage = policy.state !== 'ready' ? tr('토론방 기록·작성 조건을 확인하는 동안 전송을 보류합니다. 기존 입력과 대기 항목은 보관합니다.') : compose?.message || ''
    dialog.summary.historyAccess = policy.state; dialog.summary.historyMessage = policy.message
    // The room's own boundary (historyRevokedAt, its owner's «기록 모두 지우기») and the channel's history policy
    // both hold: the later one wins. The policy used to replace the boundary, which was harmless only while groups
    // had none.
    dialog.cutoff = laterPosition(dialog.cutoff, policy.cutoff)
    if (policy.state !== 'ready' || (dialog.cutoff && (!dialog.summary.top || withinCutoff(dialog.summary.top, dialog.cutoff)))) dialog.summary.preview = ''
  }
}
