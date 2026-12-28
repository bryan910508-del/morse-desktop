import { maxShownPostCards, postCardKey, type PostCardStanding, type PostCardView, type ShownPostCard } from '../../shared/post-card'
import type { ReadCredentials } from '../network/firestore-rpc'
import { FirestoreReader } from '../network/firestore-rpc'
import { documents, ReadFailure, stringField, timestamp, type FirestoreDocument } from '../network/firestore-values'
import { channelPostMedia } from '../media/channel-post-media-document'
import { positionMilliseconds } from '../../shared/model'
import { coverEdge } from '../../shared/photo-sizes'
import { ChannelImages } from './channel-images'
import { ChannelPostPictures, type PictureSource } from './channel-post-pictures'

// #993 (contracts/993-share-channel-post.md ㉢): the posts shared as cards that are on screen, and how this account stands with each one's channel —
// its own subscription and its own request to join, two records of its own, listened to together so that a card opens by itself once the owner has
// said yes. For a subscriber the post itself is read, and the card shows its picture; for anyone else nothing of the post is asked for.
type Reader = Pick<FirestoreReader, 'watch' | 'getDocument' | 'close'>
interface Post { doc: FirestoreDocument | null; gone: boolean; at: number }
const staleMs = 60_000, maxKept = 200
// The card's picture is as wide as a bubble's (history.css .post-card); its long side on a sharp screen.
const cardWidth = 300, cardHeight = 380, cardScale = 2

function madeAt(doc: FirestoreDocument): number | null { try { return positionMilliseconds(timestamp(doc.fields.createdAt?.timestampValue, '')) } catch { return null } }

export class PostCards {
  readonly avatars: ChannelImages
  readonly pictures: ChannelPostPictures
  private reader: Reader | null = null
  private shown: ShownPostCard[] = []
  // What the server last said of a channel stays for this run: a card scrolled back is drawn right away, and the listen tells the rest.
  private readonly standings = new Map<string, PostCardStanding>()
  private readonly watches = new Map<string, () => void>()
  private readonly posts = new Map<string, Post>()
  private readonly reading = new Set<string>()
  private locked = false
  private closed = false
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly changed: () => void,
    // Whether the channel is this account's own, as its list of channels says; an owner has no subscription to it.
    private readonly owns: (channelId: string) => boolean, since: (() => Promise<number | null>) | null = null,
    private readonly open: () => Reader = () => new FirestoreReader(auth)) {
    const publish = (): void => { if (!this.closed) this.changed() }
    this.avatars = new ChannelImages(auth, id => this.channel(id), publish)
    this.pictures = new ChannelPostPictures(auth, key => this.picture(key), publish, '__post-card-picture', since)
  }
  private channel(id: string): FirestoreDocument {
    const card = this.shown.find(item => item.channelId === id && item.photo)
    if (!card) throw new Error('No such card')
    return { name: `${documents}/channels/${id}`, fields: { photoURL: { stringValue: card.photo } } }
  }
  private picture(key: string): PictureSource {
    const [channelId, postId] = key.split('/') as [string, string], doc = this.posts.get(key)?.doc
    const item = doc ? channelPostMedia(doc, channelId).items[0] : undefined
    if (!doc || !item?.path || item.kind === 'unsupported' || this.standing(channelId) !== 'subscriber') throw new Error('No picture')
    const width = item.width ?? 0, height = item.height ?? 0
    return { path: item.path, video: item.kind === 'video', postId, blur: item.blur, width, height,
      ...(item.kind === 'image' ? { sizing: { need: coverEdge(cardWidth, cardHeight, width && height ? width / height : null, cardScale), longEdge: width && height ? Math.max(width, height) : null, createdAt: madeAt(doc) } } : {}) }
  }
  private standing(channelId: string): PostCardStanding { return this.owns(channelId) ? 'subscriber' : this.standings.get(channelId) ?? 'unknown' }
  get snapshot(): PostCardView[] | null {
    if (this.closed || this.locked || !this.shown.length) return null
    return this.shown.map(({ channelId, postId }) => {
      const key = postCardKey({ channelId, postId }), standing = this.standing(channelId), post = standing === 'subscriber' ? this.posts.get(key) : undefined
      return { channelId, postId, standing, avatar: this.avatars.snapshot(channelId), gone: post?.gone === true, picture: post?.doc ? this.pictures.snapshot(key) : null,
        text: post?.doc ? stringField(post.doc.fields, 'text', 100000).trim().slice(0, 1000) : '' }
    })
  }

  // The cards on screen now. A channel's listen lasts as long as one of its cards is on screen.
  show(cards: readonly ShownPostCard[]): void {
    if (this.closed) return
    const seen = new Set<string>()
    this.shown = cards.filter(card => { const key = `${postCardKey(card)}${card.own ? '/own' : ''}`; return seen.has(key) ? false : (seen.add(key), true) }).slice(0, maxShownPostCards)
    this.bind(); this.changed()
  }
  private bind(): void {
    if (this.closed || this.locked) return
    const channels = new Set(this.shown.map(card => card.channelId))
    for (const [id, stop] of this.watches) if (!channels.has(id)) { stop(); this.watches.delete(id) }
    if (!channels.size) { this.reader?.close(); this.reader = null }
    for (const id of channels) if (!this.watches.has(id)) this.watch(id)
    this.avatars.setVisible([...channels])
    this.readPosts()
  }
  private watch(channelId: string): void {
    const reader = this.reader ??= this.open()
    const subscription = `${documents}/users/${this.uid}/subscriptions/${channelId}`, request = `${documents}/channels/${channelId}/joinRequests/${this.uid}`
    let stopped = false
    const stop = reader.watch({ documents: { documents: [subscription, request] } }, this.auth.signal, {
      snapshot: rows => {
        if (stopped) return
        const asked = rows.get(request)
        this.say(channelId, rows.has(subscription) ? 'subscriber' : asked && stringField(asked.fields, 'status', 32) === 'pending' ? 'requested' : 'none')
      },
      reconnecting: () => {},
      // Refused: the card offers its button, and the server answers the press.
      state: state => { if (!stopped && state === 'error' && !this.standings.has(channelId)) this.say(channelId, 'none') }
    }, 2, 256 * 1024, undefined, { shared: true })
    this.watches.set(channelId, () => { stopped = true; stop() })
  }
  private say(channelId: string, standing: PostCardStanding): void {
    if (this.closed || this.standings.get(channelId) === standing) return
    this.standings.delete(channelId); this.standings.set(channelId, standing)
    for (const id of this.standings.keys()) { if (this.standings.size <= maxKept) break; if (!this.watches.has(id)) this.standings.delete(id) }
    this.readPosts(); this.changed()
  }
  // The server's answer to «구독» or «구독 요청» pressed on a card, before the listen brings it.
  answered(channelId: string, answer: 'subscriber' | 'requested'): void { if (this.shown.some(card => card.channelId === channelId)) this.say(channelId, answer) }

  private readPosts(): void {
    if (this.closed || this.locked) return
    const wanted: string[] = []
    for (const card of this.shown) {
      const key = postCardKey(card)
      if (card.own || this.standing(card.channelId) !== 'subscriber') continue
      wanted.push(key)
      const held = this.posts.get(key)
      if (this.reading.has(key) || (held && Date.now() - held.at < staleMs)) continue
      this.reading.add(key)
      void this.readPost(card.channelId, card.postId).then(post => {
        if (this.closed || this.locked) return
        this.posts.delete(key); this.posts.set(key, post)
        for (const old of this.posts.keys()) { if (this.posts.size <= maxKept) break; this.posts.delete(old) }
        this.pictures.prune(); this.changed()
      }).catch(() => { /* The line: the card keeps its blurred picture, and a press opens the post. */ }).finally(() => { this.reading.delete(key) })
    }
    this.pictures.setWanted(wanted)
  }
  // firestore.rules refuse the read of a post that is not there; whether it was deleted is told by its own record.
  private async readPost(channelId: string, postId: string): Promise<Post> {
    const reader = this.reader ??= this.open(), channel = `${documents}/channels/${channelId}`, signal = AbortSignal.any([this.auth.signal, AbortSignal.timeout(35_000)])
    try {
      const doc = await reader.getDocument(`${channel}/posts/${postId}`, signal)
      return { doc, gone: !doc, at: Date.now() }
    } catch (error) {
      if (!(error instanceof ReadFailure) || error.code !== 'permission') throw error
      return { doc: null, gone: Boolean(await reader.getDocument(`${channel}/deletedPosts/${postId}`, signal)), at: Date.now() }
    }
  }
  // The line is back: what it left unread is read now.
  resume(): void { this.bind() }
  setLocked(locked: boolean): void {
    if (this.locked === locked) return
    this.locked = locked
    if (locked) { this.stop(); this.posts.clear(); this.avatars.clear(); this.pictures.clear() }
    else this.bind()
    this.changed()
  }
  // The account left the window, whose cards are gone with it.
  leaveWindow(): void { this.shown = []; this.stop() }
  private stop(): void { for (const stop of this.watches.values()) stop(); this.watches.clear(); this.reader?.close(); this.reader = null }
  close(): void { this.closed = true; this.stop(); this.avatars.close(); this.pictures.close() }
}
