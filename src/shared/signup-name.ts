// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { tr } from './i18n'
import { invisibleNameCharacters, profileNameMessage, profileNameProblem } from './profile-name'

// backlog #66 (contract reports/desktop/2026-11-27-signup-name-contract.md §4): the name a new account is made with.
// Telegram's sign-up asks for one and keeps the step while it is empty (tdesktop Intro::SignupWidget::submit,
// intro_signup.cpp:160-187 — trimmed, focus back on the empty field). Morse has one name (displayName), so one field:
// trimmed, 1-50 characters (the server's slice(0, 50), the rules' hasValidLength(…, 50)), no control characters
// (profile-name.ts), and not the official account's name, which the server refuses ('reserved-name').
export type SignupNameProblem = import('./profile-name').ProfileNameProblem | 'reserved'

// The server's normalizedName (firebase/functions/morse-reserved-names.js @iOS 8dffa83c): NFKC, lower case, invisible
// characters and spaces/punctuation out, Cyrillic/Greek look-alikes and 0 folded to Latin. The field refuses what
// sign-up would; the rules (reservedDisplayName) refuse the same list on a rename.
const lookAlike: Record<string, string> = {
  'о': 'o', 'ο': 'o', '0': 'o', 'м': 'm', 'μ': 'm', 'р': 'r', 'ѕ': 's', 'е': 'e', 'ε': 'e', 'ё': 'e',
  'а': 'a', 'с': 'c', 'і': 'i', 'у': 'y', 'х': 'x', 'ı': 'i'
}
const hidden = invisibleNameCharacters
const separators = /[\s._\-·•|/\\()[\]{}'"`!?~*+:;,@#$%^&=<>]+/g
const reserved = /^(morse|모스)(공식|official|team|팀|알림|notice|notices|support|고객센터|system|시스템)?$/
export function reservedDisplayName(name: string): boolean {
  const folded = name.normalize('NFKC').toLowerCase().replace(hidden, '').replace(separators, '').replace(/./gu, c => lookAlike[c] ?? c)
  return reserved.test(folded)
}

export function signupNameProblem(raw: string): SignupNameProblem | null {
  // Review 12-02 16:2x (#66 ③): the rename's rule (profile-name.ts), with the official account's names on top.
  return profileNameProblem(raw) ?? (reservedDisplayName(raw.trim()) ? 'reserved' : null)
}
export function signupNameMessage(problem: SignupNameProblem): string {
  return problem === 'reserved' ? tr('쓸 수 없는 이름이에요.') : profileNameMessage(problem)
}
// #864: a rename asks the same of a name, so the official account's is refused by its reason under the field and not, once sent, by the rules with «reload the
// latest». The rules let an account the server marked official have it (firestore.rules displayNameAllowed), and a name that stays as it is asks nothing.
export function renameProblem(raw: string, now: { name: string; official: boolean }): SignupNameProblem | null {
  const problem = signupNameProblem(raw)
  return problem === 'reserved' && (now.official || raw.trim() === now.name.trim()) ? null : problem
}
// The red words under the sign-up's name field (iOS MorseProfileName.notice): the rule's while typing; an empty field
// says «이름을 입력해 주세요.» only once a way to make the account was pressed (tdesktop intro_signup.cpp:160-187).
export function signupNameNotice(raw: string, required: boolean): string | null {
  const problem = signupNameProblem(raw)
  if (problem === null || (problem === 'empty' && !required)) return null
  return signupNameMessage(problem)
}
// main's check of what the window sent: the name trimmed, or the field's own words.
export function signupName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error(signupNameMessage('empty'))
  const problem = signupNameProblem(raw)
  if (problem) throw new Error(signupNameMessage(problem))
  return raw.trim()
}
// Apple and Google from the connect screen give no name: an account they make keeps its ID, and is asked later.
export function optionalSignupName(raw: unknown): string | null { return raw === undefined || raw === null ? null : signupName(raw) }

// Contract §6 (Morse only — Telegram has no account without a name, so nothing to ask afterwards): the account's name
// is still its ID (the server keeps the ID lower case; a missing name shows as the ID too), it is not an official
// account, and this device has not asked it before.
export function namePromptDue(state: { userId: string; displayName: string; official: boolean; shown: boolean }): boolean {
  const id = state.userId.trim().toLowerCase()
  if (!id || state.official || state.shown) return false
  const name = state.displayName.trim().toLowerCase()
  return !name || name === id
}
