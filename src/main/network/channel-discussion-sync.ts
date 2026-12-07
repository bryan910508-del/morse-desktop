import type { ReadCredentials } from './firestore-rpc'
import { identifier } from '../../shared/validation'
import { ChannelAccessFailure } from './channel-access-write'
import { callMorseFunction, MorseCallableFailure } from './morse-callable'
export async function syncChannelDiscussion(auth: ReadCredentials, channelId: string, phase: 'join' | 'sync', signal: AbortSignal, validate: () => void, expectedDiscussionId: string): Promise<void> {
  identifier(channelId); identifier(expectedDiscussionId)
  let result: Record<string, unknown>
  // Only an outcome the request may have caused is uncertain: one that never left, or that the server refused, is not.
  try { result = await callMorseFunction(auth, phase === 'join' ? 'joinChannelDiscussion' : 'syncChannelDiscussionMembers', { channelId }, signal, { validate, limit: 65536 }) }
  catch (error) {
    // B581 §3: a discussion at its cap refuses a new member with failed-precondition 'discussion-full' — a refusal, not a
    // retry (the server chose it over resource-exhausted so no client loops on it).
    const full = error instanceof MorseCallableFailure && error.delivery === 'answered' && error.status === 'FAILED_PRECONDITION' && error.reason === 'discussion-full'
    throw new ChannelAccessFailure(error instanceof MorseCallableFailure && error.uncertain, full)
  }
  try {
    if (result.ok !== true) throw new Error('Invalid answer')
    if (phase === 'join' && identifier(result.discussionChatId) !== expectedDiscussionId) throw new Error('Invalid answer')
  } catch { throw new ChannelAccessFailure(true) }
}
