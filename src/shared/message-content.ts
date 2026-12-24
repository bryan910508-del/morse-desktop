import type { ChatMessage } from './model'

// #456: what a person sees of a message — its kind, words, caption, files and sticker — as one string to compare. A message's document also moves for
// what is not its content (a reaction, a read mark, a pin, the server's own stamp after an edit), and an edit or a delete made on what is still the
// same goes on over the newer document. Names of people, counts of a poll and the version are not in it.
export function messageContent(message: ChatMessage): string {
  return JSON.stringify([message.kind, message.text, message.caption ?? '', message.encrypted === true, message.system === true,
    (message.attachments ?? []).map(item => [item.index, item.kind, item.name, item.size ?? null]), message.sticker?.id ?? '', message.poll ? [message.poll.question, message.poll.options] : null])
}
export const maxMessageContent = 400000
