import { channelShareable, type PublicChannelMetadata } from '../../shared/channel-public-preview'
import type { ChannelDiscoveryRow } from '../../shared/channel-discovery'
import { readChannelTags } from '../../shared/channel-tags'
import { childId, documents, documentVersion, mapField, numberField, roomRestricted, stringField, timestamp, type FirestoreDocument } from '../network/firestore-values'
import { tr } from '../../shared/i18n'
import { versionNewer } from '../../shared/model'
// A channel as its plain share link shows it. MorseIOS opens any channel from https://…/channel/<id>, public or not
// (ChannelDetailView), and a closed one can then be asked to join. Every signed-in account may read the channel
// document (firestore.rules match /channels/{channelId}); its posts are open to everyone only when it is public
// (canReadChannelPost). `access` says which: 'public' exactly as publicChannelMetadata has always required it,
// otherwise the stored type of a closed channel.
export function linkedChannelMetadata(doc: FirestoreDocument): PublicChannelMetadata {
  const id = childId(doc.name, `${documents}/channels`), f = doc.fields, version = documentVersion(doc)
  const name = stringField(f, 'name', 512), type = stringField(f, 'type', 32), tags = readChannelTags(f.tags)
  if ((f.type !== undefined && typeof f.type.stringValue !== 'string') || !version || !name.trim() || (f.id !== undefined && f.id.stringValue !== id) || !f.createdAt?.timestampValue) throw new Error(tr('채널을 찾지 못했습니다.'))
  const access: PublicChannelMetadata['access'] = f.isPublic?.booleanValue === true && (!type || type === 'public') ? 'public' : type === 'invite' ? 'invite' : 'private'
  const created = timestamp(f.createdAt.timestampValue, id)
  let subscriberCount: number | null = null
  if (f.subscriberCount && (f.subscriberCount.integerValue !== undefined || f.subscriberCount.doubleValue !== undefined)) {
    const count = numberField(f, 'subscriberCount'); if (Number.isSafeInteger(count) && count >= 0) subscriberCount = count
  }
  let storedPostCount: number | null = null
  try {
    if (f.postCount && (f.postCount.integerValue !== undefined || f.postCount.doubleValue !== undefined)) {
      const count = numberField(f, 'postCount'); if (Number.isSafeInteger(count) && count >= 0) storedPostCount = count
    }
  } catch { /* Optional stored metadata does not grant or revoke public post access. */ }
  // Review 11-25 11:0x ①: whether the operator closed it (A10 §3-3-5), for the share rule (channelShareable).
  return { id, version, name, description: stringField(f, 'description', 10000), tags, subscriberCount, created, storedPostCount, access, ...(roomRestricted(f) ? { restricted: true as const } : {}) }
}
// A public channel: what search finds, what may be shared and what shows its posts to anyone.
export function publicChannelMetadata(doc: FirestoreDocument): PublicChannelMetadata {
  const metadata = linkedChannelMetadata(doc)
  if (metadata.access !== 'public') throw new Error(tr('현재 공개 채널을 확인할 수 없습니다.'))
  return metadata
}
// Review 11-25 11:0x ① (three apps alike — iOS MorseChannelPostLink.channelOpens, Android linkOpens): what may be shared is
// a public channel the operator has not closed. The server's trigger turns isPublic off when it closes one
// (morse-room-restriction.js), but until it runs the channel still reads as public; its link would reach people who
// cannot open it. The channel screen's sharing (publicSharing, shareLink) and the link preview's share ask this alone.
export function shareableChannelMetadata(doc: FirestoreDocument): PublicChannelMetadata {
  const metadata = publicChannelMetadata(doc)
  if (!channelShareable(metadata)) throw new Error(tr('현재 공개 채널을 확인할 수 없습니다.'))
  return metadata
}
export function discoveryRow(doc: FirestoreDocument, query: string, tag: string | null, branch: 'name' | 'tag'): ChannelDiscoveryRow {
  const row = publicChannelMetadata(doc), matchesName = row.name.startsWith(query), matchesTag = Boolean(tag && row.tags?.includes(tag))
  if ((branch === 'name' && !matchesName) || (branch === 'tag' && !matchesTag)) throw new Error('Channel query mismatch')
  return { id: row.id, version: row.version, name: row.name, description: row.description, tags: row.tags, subscriberCount: row.subscriberCount, matchesName, matchesTag }
}
export function mergeDiscoveryRows(groups: ChannelDiscoveryRow[][]): ChannelDiscoveryRow[] {
  const map = new Map<string, ChannelDiscoveryRow>()
  for (const rows of groups) for (const row of rows) { const previous = map.get(row.id); if (!previous || versionNewer(row.version, previous.version)) map.set(row.id, row) }
  // Each row is one document observation, never a mix of fields from the two queries.
  return [...map.values()].sort((a, b) => Number(b.matchesTag) - Number(a.matchesTag) || Number(b.matchesName) - Number(a.matchesName) || (b.subscriberCount ?? -1) - (a.subscriberCount ?? -1) || a.id.localeCompare(b.id))
}
