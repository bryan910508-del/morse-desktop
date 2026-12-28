import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { callMorseFunction } from '../network/morse-callable'
import { documents, ReadFailure } from '../network/firestore-values'
import { featureAccessPath, featureOn, type FeatureSwitchName } from '../api/feature-switch'
import { outgoingText } from '../../shared/validation'
import { locate, placeAddress, placeOf, sharedObjectForm } from '../media/storage-place'
import { postCardFrom, type PostCard } from '../../shared/post-card'

// B585 (A), sending (iOS server report 2026-11-18-b585-server.md §1 · §7-2; contract «검토 정함 2–4»): with
// forward_media_share on, a forward first asks shareMorseForwardMedia({sourceChatId, sourceMessageIds ≤ 100,
// targetChatId}) once per target room for its batch — the server checks that the person may read each original (Telegram
// forwardMessages' fromPeer · id) and records the share — and the copies of what it shared name the original's objects.
// What it refused, a call that fails or takes longer than ten seconds (as Android), or the switch off: the bytes go up
// again, as before. The share comes before the message, never after.
export const shareLimitMs = 10_000
// #151 (contracts/B585-forward-media-copy.md, server 3월 e3584810): the server shares a chat's object by copying it for the
// target room under the root folder (chat_*/fwd_<22>/<22>[.ext] — no room in the path) and answers each copy beside its
// original (resourceURLs[j] ↔ sourceURLs[j]).
// An answer without the pairs (an older server) names the originals themselves.
export interface SharedMessage { urls: readonly string[]; sources?: readonly string[] }
export type SharedObjects = ReadonlyMap<string, ReadonlyMap<string, SharedMessage | readonly string[]>>
export interface ShareStep { targets: readonly string[]; objects(messageIds: readonly string[], signal: AbortSignal): Promise<SharedObjects> }
type Call = (auth: ReadCredentials, name: string, data: Record<string, unknown>, signal: AbortSignal, options?: { timeout?: number; limit?: number }) => Promise<Record<string, unknown>>

export const sharedObjectAddress = (raw: unknown): raw is string => sharedObjectForm(raw, ['chat_media', 'chat_videos', 'chat_files'])
// The answer's shared messages and their objects; anything that is not this bucket's chat object is left out (a token
// address is never carried to another room — contract «검토 정함 4»).
export function shareAnswer(raw: Record<string, unknown>): Map<string, SharedMessage> {
  const found = new Map<string, SharedMessage>()
  if (raw.ok !== true || !Array.isArray(raw.shared)) return found
  for (const item of raw.shared.slice(0, 100) as unknown[]) {
    const value = item as { messageId?: unknown; resourceURLs?: unknown; sourceURLs?: unknown }
    if (typeof value?.messageId !== 'string' || !Array.isArray(value.resourceURLs)) continue
    // #151: a pair is kept only whole and in its place (copy j ↔ original j); a pair either side of which is not this
    // bucket's chat object is dropped, so nothing is ever put beside the wrong original.
    if (Array.isArray(value.sourceURLs)) {
      if (value.sourceURLs.length !== value.resourceURLs.length) continue
      const pairs = value.resourceURLs.map((url, j) => [url, (value.sourceURLs as unknown[])[j]] as const)
        .filter((pair): pair is readonly [string, string] => sharedObjectAddress(pair[0]) && sharedObjectAddress(pair[1]) && !/\/fwd_[^/]+\/[^/]+$/.test(pair[1]))
      if (pairs.length) found.set(value.messageId, { urls: pairs.map(pair => pair[0]), sources: pairs.map(pair => pair[1]) })
      continue
    }
    const urls = value.resourceURLs.filter(sharedObjectAddress)
    if (urls.length) found.set(value.messageId, { urls })
  }
  return found
}
// What a target's copy names, in the original's order: each object's copy there (#151, found beside its original), or the
// original itself (an older answer that shared it so); null unless every object was shared there.
export function sharedCopyUrls(resources: readonly { path: string | null }[], messageId: string, objects: SharedObjects, target: string): string[] | null {
  const raw = objects.get(target)?.get(messageId)
  if (!raw || !resources.length || resources.some(resource => !resource.path)) return null
  const shared: SharedMessage = Array.isArray(raw) ? { urls: raw as readonly string[] } : raw as SharedMessage
  const originals = resources.map(resource => placeAddress(resource.path!))
  if (shared.sources) {
    const copies = originals.map(original => { const j = shared.sources!.indexOf(original); return j >= 0 ? shared.urls[j] ?? null : null })
    return copies.every((copy): copy is string => typeof copy === 'string') ? copies : null
  }
  return originals.every(original => shared.urls.includes(original)) ? originals : null
}
// The targets a message goes to shared: every object it names was shared there.
export function sharedTargets(resources: readonly { path: string | null }[], messageId: string, objects: SharedObjects, targets: readonly string[]): string[] {
  return targets.filter(target => sharedCopyUrls(resources, messageId, objects, target) !== null)
}

export class ForwardMediaShare {
  constructor(private readonly auth: ReadCredentials, private readonly switchOn: () => Promise<boolean>, private readonly call: Call = callMorseFunction,
    private readonly limitMs = shareLimitMs) {}
  plan(sourceChatId: string, targets: readonly string[]): ShareStep {
    return { targets, objects: async (messageIds, signal) => {
      const found = new Map<string, Map<string, SharedMessage>>()
      if (!messageIds.length || !await this.switchOn().catch(() => false)) return found
      await Promise.all(targets.map(async target => {
        const shared = new Map<string, SharedMessage>()
        try {
          for (let start = 0; start < messageIds.length; start += 100) {
            const chunk = messageIds.slice(start, start + 100)
            const answer = await this.limited(this.call(this.auth, 'shareMorseForwardMedia', { sourceChatId, sourceMessageIds: chunk, targetChatId: target },
              signal, { timeout: this.limitMs, limit: 256 * 1024 }))
            for (const [id, message] of shareAnswer(answer)) if (chunk.includes(id)) shared.set(id, message)
          }
        } catch { /* That target uploads, as before. */ }
        found.set(target, shared)
      }))
      return found
    } }
  }
  // The callable's own timeout ends the request; this ends the wait the same moment even if it does not.
  private limited<T>(task: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    return Promise.race([task, new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error('Share took too long')), this.limitMs) })])
      .finally(() => clearTimeout(timer))
  }
}

// B585 (다) (review 11-24 19:2x, contracts/B585-channel-forward.md §3 · §7): a channel post forwarded into chats. Each chosen
// chat with a room asks shareMorseForwardMedia {sourceChannelId, sourcePostIds, targetChatId}; the server copies the post's
// objects once into a chat folder (chat_media|chat_videos/chpost_<channel>/g<generation>_<file>) and shares them with that
// room. It may take up to its own timeout, 120 s; the app waits that and ten seconds more (§7 «앱 기다림», as iOS). The
// switch off, refused (OVER_LIMIT too), an old server (INVALID_REQUEST, not-found), a failure or no answer: none — the
// share card goes, as before.
export const channelShareLimitMs = 130_000
export interface ChannelShared { sourceURLs: string[]; resourceURLs: string[]; resourceSizes: number[] }
export function channelShareAnswer(raw: unknown, postId: string): ChannelShared | null {
  const value = raw && typeof raw === 'object' ? raw as { ok?: unknown; shared?: unknown } : null
  if (value?.ok !== true || !Array.isArray(value.shared)) return null
  const item = (value.shared.slice(0, 100) as unknown[]).find(entry => (entry as { postId?: unknown })?.postId === postId) as
    { sourceURLs?: unknown; resourceURLs?: unknown; resourceSizes?: unknown } | undefined
  const sources = item?.sourceURLs, resources = item?.resourceURLs, sizes = item?.resourceSizes
  if (!Array.isArray(sources) || !Array.isArray(resources) || !Array.isArray(sizes) || !resources.length || resources.length > 100 ||
      sources.length !== resources.length || sizes.length !== resources.length || !resources.every(sharedObjectAddress) ||
      !sources.every(source => typeof source === 'string' && source.length <= 2048) || !sizes.every(size => Number.isSafeInteger(size) && size > 0)) return null
  return { sourceURLs: [...sources] as string[], resourceURLs: [...resources] as string[], resourceSizes: [...sizes] as number[] }
}
// #993 (contracts/993 «서버 답» ㉠): asked with `cards: true`, a post not everyone may see is answered with the card its reader will see.
export interface ChannelPostAnswer { shared?: ChannelShared; card?: PostCard }
export function channelPostAnswer(raw: unknown, channelId: string, postId: string): ChannelPostAnswer | null {
  const shared = channelShareAnswer(raw, postId)
  if (shared) return { shared }
  const value = raw && typeof raw === 'object' ? raw as { ok?: unknown; cards?: unknown } : null
  if (value?.ok !== true || !Array.isArray(value.cards)) return null
  const card = postCardFrom((value.cards.slice(0, 100) as { postId?: unknown; postCard?: unknown }[]).find(entry => entry?.postId === postId)?.postCard)
  return card && card.channelId === channelId && card.postId === postId ? { card } : null
}
// One message of a post's copies (§3 «대화 사본 꼴»), as the storage worker writes it (forward-table.ts channel copies).
export type ChannelCopy = import('../storage/forward-table').ChannelCopy
// A storage address as gs:// or a Firebase download URL, to pair the post's sources with the server's sourceURLs.
function objectPlace(raw: string): string | null { const place = locate(raw, 'allowed'); return place && placeOf(place) }
const listOf = (doc: import('../network/firestore-values').FirestoreDocument, key: string): unknown[] => {
  const values = (doc.fields[key]?.arrayValue as { values?: unknown } | undefined)?.values
  return Array.isArray(values) ? values : []
}
const textOf = (value: unknown): string => { const raw = (value as { stringValue?: unknown } | null)?.stringValue; return typeof raw === 'string' ? raw : '' }
const pixelsOf = (value: unknown): number => {
  const raw = value && typeof value === 'object' ? value as { integerValue?: unknown; doubleValue?: unknown } : null
  const number = Number(raw?.integerValue ?? raw?.doubleValue ?? 0)
  return Number.isSafeInteger(number) && number > 0 && number <= 100000 ? number : 0
}
// The post's placeholder (thumbDataBase64), as the chat's thumbData: a small JPEG in base64.
const placeholderOf = (value: unknown): string => {
  const raw = textOf(value)
  return raw && raw.length <= 4096 && /^[A-Za-z0-9+/]+={0,2}$/.test(raw) && raw.startsWith('/9j/') ? raw : ''
}
// The post's media in its order, its copies paired by the server's sourceURLs: consecutive photos one image message (an
// album past one, ten at most), each video its own; the words on the first message. null — the card goes — when the post
// has no media this can copy, a photo has no size (덧 2: a chat photo must carry one) or any item's object was not shared:
// a post goes whole or as its card. Review 11-24 19:4x ② (§3 video line, as Android): a video copy names no thumbnail —
// its placeholder is the post's thumbDataBase64 as thumbData, none when the post has none (B561) — its size only when the
// post says 2–1280 on each side (덧 3), fileSize from resourceSizes, no length.
// Review 11-24 20:2x 1 (three apps alike): a chat caption is 1024 at most (iOS; Telegram's caption 1024) while a post's words
// run to 5000 — words past it make the whole post its card, never split. Desktop's own chat caption bound is 3000
// (session.ts sendAttachment, forward-media-table.ts forwardMediaDigest); this 1024 is the channel copies' rule only.
export const maxChannelCopyCaption = 1024
// Review 11-25 14:4x (contract B585 :65 덧 4): counted on the words without their outer spaces and newlines, in UTF-16 units,
// and sent so — as iOS sends a caption (MorseChatMediaCaption.sendable: trimmed) and Android counts it.
const copyWords = (caption: string): string => caption.trim()
// Whether the post can go as copies at all, from the post alone: a post that cannot (no media this copies, an item neither
// photo nor video or not this channel's object, a photo with no size, words past 1024) does not ask the server.
export function channelPostCopyable(doc: import('../network/firestore-values').FirestoreDocument, channelId: string, caption: string): boolean {
  const keys = listOf(doc, 'mediaKeys'), types = listOf(doc, 'mediaTypes'), widths = listOf(doc, 'mediaWidthsPx'), heights = listOf(doc, 'mediaHeightsPx')
  if (copyWords(caption).length > maxChannelCopyCaption || !keys.length || keys.length > 20) return false
  const inChannel = (raw: string, root: string): boolean => { const parts = locate(raw, 'allowed')?.path.split('/'); return parts?.length === 3 && parts[0] === root && parts[1] === channelId }
  return keys.every((key, index) => {
    const type = types[index] === undefined ? 'image' : textOf(types[index])
    return type === 'image' ? inChannel(textOf(key), 'channel_posts') && Boolean(pixelsOf(widths[index]) && pixelsOf(heights[index]))
      : type === 'video' && inChannel(textOf(key), 'channel_videos')
  })
}
// Backlog #37 ③ (reports/android/2026-11-27-plan-channel-forward-followups.md §3 ③): a post of words alone goes as a copy
// of its words, as Telegram-Android forwards a message without media (SendMessagesHelper f2908b14 :2336-2349 `newMsg.message
// = msgObj.messageOwner.message`) and Android's ChannelPostForward.textCopy sends — trimmed as a copy's caption is. Nothing is
// shared for it, so the server is not asked. null — the card goes — for a post with media, one with no words, or words a
// chat message cannot be as they stand.
export function channelPostWords(doc: import('../network/firestore-values').FirestoreDocument, caption: string): string | null {
  if (listOf(doc, 'mediaKeys').length) return null
  const words = copyWords(caption)
  try { return words && outgoingText(words) === words ? words : null } catch { return null }
}
export function channelPostCopies(doc: import('../network/firestore-values').FirestoreDocument, channelId: string, shared: ChannelShared, caption: string): ChannelCopy[] | null {
  const keys = listOf(doc, 'mediaKeys'), types = listOf(doc, 'mediaTypes'), blurs = listOf(doc, 'thumbDataBase64')
  const widths = listOf(doc, 'mediaWidthsPx'), heights = listOf(doc, 'mediaHeightsPx')
  const words = copyWords(caption)
  if (!keys.length || keys.length > 20 || words.length > maxChannelCopyCaption) return null
  const resourceOf = (raw: string, root: string): { url: string; size: number } | null => {
    const path = objectPlace(raw), parts = locate(raw, 'allowed')?.path.split('/')
    if (!path || parts!.length !== 3 || parts![0] !== root || parts![1] !== channelId) return null
    const index = shared.sourceURLs.findIndex(source => objectPlace(source) === path)
    return index < 0 ? null : { url: shared.resourceURLs[index]!, size: shared.resourceSizes[index]! }
  }
  const copies: ChannelCopy[] = []
  let photos: { url: string; width: number; height: number; blur: string }[] = []
  const flush = (): void => {
    for (let start = 0; start < photos.length; start += 10) {
      const group = photos.slice(start, start + 10), first = group[0]!
      const metadata: ChannelCopy['metadata'] = { mediaWidthPx: first.width, mediaHeightPx: first.height,
        ...(group.length > 1 ? { imageWidthsPx: group.map(photo => photo.width), imageHeightsPx: group.map(photo => photo.height) } : {}),
        ...(first.blur ? { thumbData: first.blur } : {}),
        ...(group.length > 1 && group.some(photo => photo.blur) ? { thumbDatas: group.map(photo => photo.blur) } : {}) }
      copies.push({ kind: 'image', urls: group.map(photo => photo.url), caption: copies.length ? '' : words, metadata })
    }
    photos = []
  }
  for (const [index, key] of keys.entries()) {
    const type = types[index] === undefined ? 'image' : textOf(types[index]), width = pixelsOf(widths[index]), height = pixelsOf(heights[index]), blur = placeholderOf(blurs[index])
    if (type === 'image') {
      const object = resourceOf(textOf(key), 'channel_posts')
      if (!object || !width || !height) return null
      photos.push({ url: object.url, width, height, blur })
    } else if (type === 'video') {
      const video = resourceOf(textOf(key), 'channel_videos'), sized = width >= 2 && width <= 1280 && height >= 2 && height <= 1280
      if (!video) return null
      flush()
      copies.push({ kind: 'video', urls: [video.url], caption: copies.length ? '' : words, fileSize: video.size,
        metadata: { ...(sized ? { videoWidthPx: width, videoHeightPx: height } : {}), ...(blur ? { thumbData: blur } : {}) } })
    } else return null
  }
  flush()
  return copies
}
// Review 11-27 11:1x ③: how many repeats of a post's share are asked side by side (≤ 4, the review's bound).
export const channelShareParallel = 4
export class ChannelForwardShare {
  constructor(private readonly auth: ReadCredentials, private readonly switchOn: () => Promise<boolean>, private readonly call: Call = callMorseFunction,
    private readonly limitMs = channelShareLimitMs) {}
  // The chats the server shared the post with, each with its objects. Asked all at once; one that fails is left out.
  shared(channelId: string, postId: string, targets: readonly string[], signal: AbortSignal): Promise<Map<string, ChannelShared>> {
    return this.asked({ sourceChannelId: channelId, sourcePostIds: [postId] }, answer => channelShareAnswer(answer, postId), targets, signal)
  }
  // #993: the chats that get the post, each as its objects or as its card.
  answers(channelId: string, postId: string, targets: readonly string[], signal: AbortSignal): Promise<Map<string, ChannelPostAnswer>> {
    return this.asked({ sourceChannelId: channelId, sourcePostIds: [postId], cards: true }, answer => channelPostAnswer(answer, channelId, postId), targets, signal)
  }
  private async asked<T>(source: object, read: (answer: unknown) => T | null, targets: readonly string[], signal: AbortSignal): Promise<Map<string, T>> {
    const found = new Map<string, T>()
    if (!targets.length || !await this.switchOn().catch(() => false)) return found
    const ask = async (target: string): Promise<void> => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const answer = await Promise.race([
          this.call(this.auth, 'shareMorseForwardMedia', { ...source, targetChatId: target }, signal, { timeout: this.limitMs, limit: 256 * 1024 }),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Share took too long')), this.limitMs) })])
        const shared = read(answer)
        if (shared) found.set(target, shared)
      } catch { /* That chat gets the card. */ }
      finally { clearTimeout(timer) }
    }
    // Review 11-27 11:1x ③: the server counts a post's first share in the account's window and makes its copies there
    // (morse-media-share.js RATE, 30 a minute, :84-85 @dbfd4943); a share of a post already shared is a repeat that copies
    // nothing (REPEAT, 100 a minute, :86-91). Asked all at once every call was a first, and past thirty they were refused.
    // The first chat goes alone; the rest as repeats, channelShareParallel at a time, in the chats' order (Android asks them
    // in turn). Nothing new starts once the box is cancelled.
    const [first, ...rest] = targets
    await ask(first!)
    let next = 0
    const lane = async (): Promise<void> => { while (next < rest.length && !signal.aborted) await ask(rest[next++]!) }
    await Promise.all(Array.from({ length: Math.min(channelShareParallel, rest.length) }, lane))
    return new Map(targets.flatMap(target => { const shared = found.get(target); return shared ? [[target, shared] as const] : [] }))
  }
}

// forward_media_share, read as the server decides it (morse-feature-switch decide): app_config for everyone or this
// account's featureAccess; kept a minute; a read that fails counts as off (the bytes go up, as before).
function switchReader(auth: ReadCredentials, uid: string, name: FeatureSwitchName): () => Promise<boolean> {
  let read: { on: boolean; at: number } | null = null
  return async () => {
    if (read && Date.now() - read.at < 60000) return read.on
    const reader = new FirestoreReader(auth), signal = AbortSignal.any([auth.signal, AbortSignal.timeout(15000)])
    try {
      const [config, access] = await Promise.all([
        reader.getDocument(`${documents}/app_config/${name}`, signal).catch(() => null),
        reader.getDocument(`${documents}/${featureAccessPath(uid)}`, signal).catch(() => null)])
      const on = featureOn(name, config, access)
      read = { on, at: Date.now() }
      return on
    } catch { return false } finally { reader.close() }
  }
}
export function forwardShareSwitch(auth: ReadCredentials, uid: string): () => Promise<boolean> { return switchReader(auth, uid, 'forward_media_share') }
// #181 (review 12-04 17:3x, contracts/chat-media-token.md 끝 덧): a sent chat attachment is named by gs:// only while
// chat_media_gs_send is on — everyone, or this account (test accounts only); off, a token link as before.
export function chatMediaGsSwitch(auth: ReadCredentials, uid: string): () => Promise<boolean> { return switchReader(auth, uid, 'chat_media_gs_send') }
// #181: a share's copies are gs:// objects (sharedObjectAddress), so the account shares — a forward, a channel post into
// chats, a queued forward — only while chat_media_gs_send is on as well as forward_media_share; off, the bytes go up again
// and a queued forward waits for «지금 보내기», as with the share off. A read that fails is off.
export function gsCopiesSwitch(forward: () => Promise<boolean>, gs: () => Promise<boolean>): () => Promise<boolean> {
  return async () => {
    const [shared, named] = await Promise.all([forward().catch(() => false), gs().catch(() => false)])
    return shared && named
  }
}
// Backlog #37 ①-가 (contract B585 §4 덧): app_config/channel_forward_media.enabled or the account's
// featureAccess.channelForwardMedia — read, as the share switch is, at most once a minute.
export function channelForwardMediaSwitch(auth: ReadCredentials, uid: string): () => Promise<boolean> { return switchReader(auth, uid, 'channel_forward_media') }
// #993: app_config/channel_post_share.enabled or the account's featureAccess.channelPostShare.
export function channelPostShareSwitch(auth: ReadCredentials, uid: string): () => Promise<boolean> { return switchReader(auth, uid, 'channel_post_share') }
// #171: app_config/group_add_privacy.enabled or the account's featureAccess.groupAddPrivacy — the «그룹 초대» settings row.
export function groupAddPrivacySwitch(auth: ReadCredentials, uid: string): () => Promise<boolean> { return switchReader(auth, uid, 'group_add_privacy') }
// #903: app_config/group_invite_links.enabled or the account's featureAccess.groupInviteLinks — where a group's owner makes and sends its links.
export function groupInviteLinksSwitch(auth: ReadCredentials, uid: string): () => Promise<boolean> { return switchReader(auth, uid, 'group_invite_links') }
// #477: app_config/group_new_member_history.enabled or the account's featureAccess.groupNewMemberHistory — the owner's «새 멤버의 지난 대화» row.
export function newMemberHistorySwitch(auth: ReadCredentials, uid: string): () => Promise<boolean> { return switchReader(auth, uid, 'group_new_member_history') }
// #170: app_config/profile_photo_privacy.enabled or the account's featureAccess.profilePhotoPrivacy — read at most once a minute.
// Bundle 0315 security pass P2: one read of a switch that says when it could not be read — app_config not readable throws
// (the account's own featureAccess may be refused by the rules and counts as none, as above). No caching here: the caller
// keeps it (photo-addresses sharedSwitch), so «could not read» is never taken for «off». `whole` (#414): nor is the account's own that did not come,
// unless the switch is on for everybody or the rules refuse it.
export function switchRead(auth: ReadCredentials, uid: string, name: FeatureSwitchName, whole = false): () => Promise<boolean> {
  return async () => {
    const reader = new FirestoreReader(auth), signal = AbortSignal.any([auth.signal, AbortSignal.timeout(15000)]); let missed: unknown = null
    try {
      const [config, access] = await Promise.all([reader.getDocument(`${documents}/app_config/${name}`, signal),
        reader.getDocument(`${documents}/${featureAccessPath(uid)}`, signal).catch(error => { if (!(error instanceof ReadFailure && error.code === 'permission')) missed = error; return null })])
      const on = featureOn(name, config, access)
      if (whole && !on && missed) throw missed
      return on
    } finally { reader.close() }
  }
}
