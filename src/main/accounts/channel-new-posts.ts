import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { childId, documents, stringField, timestamp, type FirestoreDocument, type ReadDialog } from '../network/firestore-values'
import { cleanNotice, postWords, type NotificationHost } from '../messaging/notifications'
import type { NotificationCommand } from '../storage/notification-protocol'
import { comparePosition, wholeMilliseconds, type MessagePosition } from '../../shared/model'
import { alerting, notificationAlerts } from '../../shared/notification-alerts'
import { notifyView } from '../../shared/notify-view'
import { markCovers } from '../../shared/unread-entry'
import { tr } from '../../shared/i18n'
import { channelNotice } from './channel-notification-info'

// #818 (contracts/818-channel-new-post-push.md §6 3): a channel's new post is told to every subscriber, whether or not they are in its
// discussion room — as in Telegram, where a channel's posts come from the channel and its discussion is another chat. Whoever is in the
// room hears of it there (channel-post-notices.ts); for the others the server pushes `channelNewPost` to the phones, and this window
// listens to the channels themselves: the server moves a channel's `lastPostAt` to its newest post (functions reconcileChannelPostCount).
//
// It goes by the phones' switch, app_config/channel_new_post_push, so the three apps begin on one day: while it is off nothing is
// listened to. What is there when a channel is first seen is only remembered; a post that came while the listen was away (no line, the
// computer asleep) is told when it is back, as a chat's newest message is.
export type ChannelNewPostHost = Pick<NotificationHost, 'preferences' | 'locked' | 'dropped' | 'hidden' | 'appActive' | 'show' | 'alert'> & {
  // The channel whose posts are being read right now shows no banner, as an open chat shows none.
  foreground(channelId: string): boolean
  open(channelId: string): void
}
interface Shown { channelId: string; postId: string; at: number; words: string; detailed: boolean; close(): void; stop(): void }
interface Batch { stop(): void }
export const maxFollowedChannels = 500
const perBatch = 10, maxShown = 12

// The channels whose newest post is told from the channel: subscribed to, and their discussion room not among this account's chats.
export function channelsOutside(subscribed: Iterable<string>, dialogs: Iterable<ReadDialog>): string[] {
  const inside = new Set<string>()
  for (const { summary } of dialogs) if (summary.discussion && summary.channelId) inside.add(summary.channelId)
  return [...subscribed].filter(id => !inside.has(id)).sort()
}
const postText = (doc: FirestoreDocument): string => {
  const types = (doc.fields.mediaTypes?.arrayValue as { values?: { stringValue?: unknown }[] } | undefined)?.values, first = types?.[0]?.stringValue
  // The room's copy keeps the post's first 180 characters (clipText, functions/morse-text-clip.js).
  return postWords([...stringField(doc.fields, 'text', 5000).trim()].slice(0, 180).join(''), typeof first === 'string' ? first : '')
}

export class ChannelNewPosts {
  private on = false
  private running = false
  private closed = false
  private reader: FirestoreReader | null = null
  private subscriptions: Map<string, FirestoreDocument> | null = null
  private dialogs: Map<string, ReadDialog> = new Map()
  private batches: Batch[] = []
  private batchKey = ''
  private readonly known = new Map<string, MessagePosition | null>()
  private readonly shown = new Map<string, Shown>()

  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly host: ChannelNewPostHost,
    // The room's copy of a post is `chpost_{postId}`: claimed under that name, a post is told once, whichever way it came.
    private readonly claim: (command: NotificationCommand) => Promise<boolean>) {}

  setOn(on: boolean): void {
    if (this.on === on || this.closed) return
    this.on = on
    if (on) this.start(); else { this.stop(); this.known.clear() }
  }
  // The account's chats as they are now: a room joined or left moves its channel from one way of hearing to the other.
  observe(dialogs: Map<string, ReadDialog>): void {
    this.dialogs = dialogs; this.running = true
    if (!this.on || this.closed) return
    if (this.reader) this.reconcile(); else this.start()
  }
  // Whether this account hears of the channel's posts from the channel (its read mark is then written though no room has it).
  follows(channelId: string): boolean { return this.on && this.subscriptions?.has(channelId) === true }
  pause(): void { this.running = false; this.stop() }
  close(): void { this.closed = true; this.pause(); this.clearShown(); this.known.clear() }
  clearShown(): void { for (const key of [...this.shown.keys()]) this.withdraw(key) }
  // The app locked after a banner showed its words: they go with it (InquiryNotifications.lockChanged).
  lockChanged(): void { if (this.host.hidden?.()) for (const [key, entry] of [...this.shown]) if (entry.detailed) this.withdraw(key) }

  private stop(): void {
    this.clearBatches(); this.subscriptions = null
    for (const entry of this.shown.values()) { entry.stop(); entry.stop = () => {} }
    this.reader?.close(); this.reader = null
  }
  private clearBatches(): void { for (const batch of this.batches) batch.stop(); this.batches = []; this.batchKey = '' }
  private start(): void {
    if (!this.on || !this.running || this.closed || this.reader) return
    let reader: FirestoreReader
    try { reader = new FirestoreReader(this.auth) } catch { return }
    this.reader = reader
    const parent = `${documents}/users/${this.uid}`
    // All on this reader's one stream (`shared`), as the channel list's are.
    reader.watch({ query: { parent, structuredQuery: { from: [{ collectionId: 'subscriptions' }], limit: { value: maxFollowedChannels + 1 } } } }, this.auth.signal, {
      snapshot: rows => {
        if (this.reader !== reader || rows.size > maxFollowedChannels) return
        const subscriptions = new Map<string, FirestoreDocument>()
        for (const doc of rows.values()) { try { subscriptions.set(childId(doc.name, `${parent}/subscriptions`), doc) } catch { /* not a subscription */ } }
        this.subscriptions = subscriptions
        for (const id of [...this.known.keys()]) if (!subscriptions.has(id)) this.known.delete(id)
        this.reconcile()
      },
      reconnecting: () => {}, state: () => {}
    }, maxFollowedChannels + 1, 4 * 1024 * 1024, undefined, { shared: true })
    // Listening again keeps the banners shown (notifications.ts #310): each is looked at from here on.
    for (const key of [...this.shown.keys()]) this.look(key)
  }
  private reconcile(): void {
    const reader = this.reader
    if (!reader || !this.subscriptions) return
    const ids = channelsOutside(this.subscriptions.keys(), this.dialogs.values()), key = JSON.stringify(ids)
    if (key === this.batchKey) return
    this.clearBatches(); this.batchKey = key
    // A channel whose room was joined is told from the room: seen here again, it is seen for the first time.
    const outside = new Set(ids)
    for (const id of [...this.known.keys()]) if (!outside.has(id)) this.known.delete(id)
    for (let offset = 0; offset < ids.length; offset += perBatch) {
      const names = ids.slice(offset, offset + perBatch).map(id => `${documents}/channels/${id}`), batch: Batch = { stop: () => {} }
      this.batches.push(batch)
      batch.stop = reader.watch({ documents: { documents: names } }, this.auth.signal, {
        snapshot: rows => { if (this.reader === reader && this.batches.includes(batch)) for (const name of names) this.moved(reader, rows.get(name)) },
        reconnecting: () => {}, state: () => {}
      }, perBatch, 2 * 1024 * 1024, undefined, { shared: true })
    }
  }
  private moved(reader: FirestoreReader, channel: FirestoreDocument | undefined): void {
    if (!channel) return
    let channelId: string, last: MessagePosition | null
    try {
      channelId = childId(channel.name, `${documents}/channels`)
      last = channel.fields.lastPostAt?.timestampValue ? timestamp(channel.fields.lastPostAt.timestampValue, channelId) : null
    } catch { return }
    const had = this.known.has(channelId), before = this.known.get(channelId) ?? null
    // Forward only: a newest post deleted takes `lastPostAt` back, and what was told stays told.
    if (had && (!last || (before && comparePosition(last, before) <= 0))) return
    this.known.set(channelId, last)
    if (had) void this.tell(reader, channel, channelId).catch(() => { /* A post that cannot be read now is not told later. */ })
  }
  private notifiable(channelId: string): boolean {
    const preferences = this.host.preferences()
    return !this.closed && this.follows(channelId) && !(this.host.dropped ? this.host.dropped() : this.host.locked()) && alerting(preferences) && preferences.notifyChannel &&
      (preferences.inAppNotifications || !this.host.appActive()) && !this.host.foreground(channelId) && this.notice(channelId) !== 'off'
  }
  // #816: what this account chose for the channel, held here already with its subscription.
  private notice(channelId: string) { return channelNotice(this.subscriptions?.get(channelId) ?? null) }
  private async tell(reader: FirestoreReader, channel: FirestoreDocument, channelId: string): Promise<void> {
    // The server tells of a post once its copy is in the discussion room (onChannelPostCreated); a channel without one tells nobody.
    const room = stringField(channel.fields, 'discussionChatId', 160)
    if (!room || !this.notifiable(channelId)) return
    const parent = `${documents}/channels/${channelId}`, markName = `${documents}/users/${this.uid}/channelReadMarks/${channelId}`
    const [rows, mark] = await Promise.all([
      reader.query(parent, { from: [{ collectionId: 'posts' }], orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }], limit: { value: 1 } }, this.auth.signal),
      reader.getDocument(markName, this.auth.signal).catch(() => null)])
    const post = rows[0]
    if (!post || await this.wrote(reader, post, channelId)) return
    const postId = childId(post.name, `${parent}/posts`), at = wholeMilliseconds(timestamp(post.fields.createdAt?.timestampValue, postId))
    if (covered(mark, postId, at) || !this.notifiable(channelId)) return
    if (!await this.claim({ kind: 'notification-claim', chatId: room, messageId: `chpost_${postId}` })) return
    // Looked at again after the waits, as a chat's message is (notifications.ts confirm).
    if (!this.notifiable(channelId)) return
    const preferences = this.host.preferences(), alerts = notificationAlerts(preferences), quiet = this.notice(channelId) === 'silent'
    if (alerts.flash && !quiet) this.host.alert?.()
    if (!alerts.show) return
    const key = `${channelId}/${postId}`, view = notifyView(preferences, this.host.hidden?.() === true), words = postText(post)
    if (this.shown.size >= maxShown) this.withdraw(this.shown.keys().next().value!)
    const entry: Shown = { channelId, postId, at, words, detailed: view !== 'nothing', close: () => {}, stop: () => {} }
    this.shown.set(key, entry)
    const close = this.host.show({ chatId: `channel:${channelId}`, title: view === 'nothing' ? 'Morse' : cleanNotice(stringField(channel.fields, 'name', 512).trim() || tr('채널'), 80),
      body: view === 'preview' ? cleanNotice(words, 240) : tr('새 게시물이 올라왔어요'), silent: quiet || !preferences.notificationSound }, () => {
      if (this.shown.get(key) !== entry || this.closed) return
      // Opened from one of them: the channel's banners go together, as a chat's do.
      for (const [other, item] of [...this.shown]) if (item.channelId === channelId) this.withdraw(other)
      this.host.open(channelId)
    }, () => { if (this.shown.get(key) === entry) this.withdraw(key) })
    if (!close || this.shown.get(key) !== entry) { close?.(); this.withdraw(key); return }
    entry.close = close
    this.look(key)
  }
  // This account's own post tells it nothing. #564: a moved channel's post names the channel, and who wrote it is kept beside it, for the
  // channel's owner and admins to read — refused to anyone else, who did not write it.
  private async wrote(reader: FirestoreReader, post: FirestoreDocument, channelId: string): Promise<boolean> {
    const author = stringField(post.fields, 'authorId', 160)
    if (author !== channelId) return author === this.uid
    const writer = await reader.getDocument(`${post.name}/writer/author`, this.auth.signal).catch(() => null)
    return writer !== null && stringField(writer.fields, 'uid', 160) === this.uid
  }
  // A banner stays until its post is deleted or edited, or read — here or on another device (the read mark).
  private look(key: string): void {
    const entry = this.shown.get(key), reader = this.reader
    if (!entry || !reader) return
    const post = `${documents}/channels/${entry.channelId}/posts/${entry.postId}`, mark = `${documents}/users/${this.uid}/channelReadMarks/${entry.channelId}`
    entry.stop()
    entry.stop = reader.watch({ documents: { documents: [post, mark] } }, this.auth.signal, {
      snapshot: rows => {
        if (this.shown.get(key) !== entry || this.reader !== reader) return
        const now = rows.get(post)
        if (!now || postText(now) !== entry.words || covered(rows.get(mark) ?? null, entry.postId, entry.at)) this.withdraw(key)
      },
      reconnecting: () => {}, state: () => {}
    }, 2, 2 * 1024 * 1024, undefined, { shared: true })
    if (this.shown.get(key) !== entry) entry.stop()
  }
  private withdraw(key: string): void {
    const entry = this.shown.get(key)
    if (!entry) return
    this.shown.delete(key); entry.stop(); entry.close()
  }
}
function covered(mark: FirestoreDocument | null, postId: string, at: number): boolean {
  const postMark = mark ? stringField(mark.fields, 'maxReadPostId', 160) : ''
  if (!mark || !postMark) return false
  try { return markCovers({ at: wholeMilliseconds(timestamp(mark.fields.maxReadCreatedAt?.timestampValue, postMark)), postId: postMark }, postId, at) } catch { return false }
}
