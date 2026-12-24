import { isOwnText } from './i18n'

// #476: an error whose message is this app's own words, vouched for where it is made — a state's message put into an
// error in the window, and what main lets through to it (platform/window-errors.ts). The name is the mark: an invoke
// error keeps only its String(), «name: message», so the name is what crosses.
export const ownWordsName = 'MorseWords'
export class OwnWords extends Error { constructor(message: string) { super(message); this.name = ownWordsName } }

// The words of an error that this app made (an OwnWords, or a text tr gave out), or null for anyone else's.
export function ownText(error: unknown): string | null {
  return error instanceof Error && error.message && (error.name === ownWordsName || isOwnText(error.message)) ? error.message : null
}
