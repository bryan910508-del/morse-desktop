import type { ChatMessage } from '../../../shared/model'
import { comparePosition, positionMilliseconds } from '../../../shared/model'
import { tr } from '../../../shared/i18n'

// #927 A17 (tdesktop FormatVoiceName, ui/text/format_song_document_name.cpp:48-88 @be80088b6; the phones the same): whose voice the player's
// bar names and when it was sent — one's own «나», a forwarded one its first sender; in a chat of two the room's name stands in.
export interface PlaybackFrom { name: string; at: number }
export function playbackFrom(message: ChatMessage, accountUid: string, room: string): PlaybackFrom {
  return { name: message.senderId === accountUid ? tr('나') : message.forward?.fromName || message.senderName || room, at: positionMilliseconds(message.position) }
}

// backlog #71 (tdesktop media_player_instance.cpp:1432-1440 · :611-709 moveInPlaylist(data, 1, true)): at the end of a
// voice message the player moves one on in the chat's voice playlist — the voice and round messages in order
// (:183 SharedMediaType::RoundVoiceFile). The next one ends the list instead when it cannot be played on: a one-time
// message (:619-623, ttlSeconds → false), one whose file is not there, or a round video, which plays only in its bubble
// here. Other messages are not in the list and are passed over.
export function nextVoice(messages: readonly ChatMessage[], currentId: string): ChatMessage | null {
  const ordered = [...messages].sort((a, b) => comparePosition(a.position, b.position))
  const index = ordered.findIndex(message => message.id === currentId)
  if (index < 0) return null
  for (const message of ordered.slice(index + 1)) {
    if (message.system) continue
    const round = message.kind === 'video' && message.circular === true
    if (message.kind !== 'voice' && !round) continue
    const part = message.attachments?.[0]
    return message.kind === 'voice' && part?.available && !part.blind ? message : null
  }
  return null
}
// Review 12-05 14:03: the media keys' «previous» (tdesktop Instance::previous → moveInPlaylist(data, -1, false),
// media_player_instance.cpp:1218-1223) — the voice message before, by the same rules as nextVoice.
export function previousVoice(messages: readonly ChatMessage[], currentId: string): ChatMessage | null {
  const ordered = [...messages].sort((a, b) => comparePosition(a.position, b.position))
  const index = ordered.findIndex(message => message.id === currentId)
  if (index < 0) return null
  for (const message of ordered.slice(0, index).reverse()) {
    if (message.system) continue
    const round = message.kind === 'video' && message.circular === true
    if (message.kind !== 'voice' && !round) continue
    const part = message.attachments?.[0]
    return message.kind === 'voice' && part?.available && !part.blind ? message : null
  }
  return null
}

// Release security pass ② P3 (tdesktop media_player_instance.cpp:349-357 itemRemoved → stopAndClear): whether the message
// `id` was removed between two views of the open chat's window. The window is contiguous, so a message that leaves it from
// between neighbours both still there — or from an edge while the window's other end is the same — was removed (deleted for
// everyone, or here); one that leaves as the window moves (scrolling, a jump) was not.
export function removedFromWindow(before: readonly ChatMessage[], after: readonly ChatMessage[], id: string): boolean {
  if (!after.length || after.some(message => message.id === id)) return false
  const ordered = [...before].sort((a, b) => comparePosition(a.position, b.position))
  const index = ordered.findIndex(message => message.id === id)
  if (index < 0 || ordered.length < 2) return false
  const kept = new Set(after.map(message => message.id))
  const older = ordered[index - 1], newer = ordered[index + 1]
  if ((older && !kept.has(older.id)) || (newer && !kept.has(newer.id))) return false
  // At an edge, the window's other end must be the same one: a window that moved on (older pages loaded as the newest went)
  // shows a different end.
  const shown = [...after].sort((a, b) => comparePosition(a.position, b.position))
  if (!newer) return shown[0]!.id === ordered[0]!.id
  if (!older) return shown.at(-1)!.id === ordered.at(-1)!.id
  return true
}
// Review 12-05 14:1x ②: the media keys are the player's only while it really plays — paused, ended or empty they are let go,
// so a paused Morse does not take them from another app (tdesktop holds its system media controls while playing).
export function mediaKeysHeld(playing: { element: { paused: boolean; ended: boolean } } | null): boolean {
  return Boolean(playing && !playing.element.paused && !playing.element.ended)
}
