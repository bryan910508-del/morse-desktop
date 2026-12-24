import type { ChatMessage } from '../../../shared/model'
import { comparePosition } from '../../../shared/model'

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
