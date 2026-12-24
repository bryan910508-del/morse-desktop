import { object } from './validation'
import { tr } from './i18n'

export const maxProfileNameLength = 50
export interface ProfileNameEdit { version: string; displayName: string }
export interface ProfileNameSaveResult { status: 'saved' | 'rejected' | 'uncertain'; message: string }

// Characters nothing shows — the server's normalizedName set (firebase/functions/morse-reserved-names.js @iOS 8dffa83c):
// soft hyphen, the Hangul fillers, zero-width and direction marks, variation selectors, the byte order mark.
export const invisibleNameCharacters = /[­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ]/g

// Review 12-02 16:2x (backlog #66 ③, 11-27 «빈 이름 막기»; contract reports/desktop/2026-11-27-signup-name-contract.md §4):
// one rule for a name, at sign-up and at a rename — trimmed, then not empty nor made only of characters nothing shows,
// at most 50 characters (the server's slice(0, 50), the rules' hasValidLength(…, 50)), and no control characters.
// tdesktop's EditNameBox::save refuses an empty name with the field's error (boxes/add_contact_box.cpp:1643-1654).
export type ProfileNameProblem = 'empty' | 'invisible' | 'long' | 'control'
export function profileNameProblem(raw: string): ProfileNameProblem | null {
  const name = raw.trim()
  if (!name) return 'empty'
  if (!name.replace(invisibleNameCharacters, '').trim()) return 'invisible'
  if (name.length > maxProfileNameLength) return 'long'
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'control'
  return null
}
export function profileNameMessage(problem: ProfileNameProblem): string {
  return problem === 'empty' ? tr('이름을 입력해 주세요.') : problem === 'invisible' ? tr('보이는 글자로 이름을 입력해 주세요.')
    : tr('이름은 줄바꿈 없이 1~50자로 입력해 주세요. 최신 프로필도 확인해 주세요.')
}

export function profileNameEdit(raw: unknown): ProfileNameEdit {
  const value = object(raw)
  if (Object.keys(value).some(key => !['version', 'displayName'].includes(key)) ||
    typeof value.version !== 'string' || !/^\d{1,12}:\d{1,9}$/.test(value.version) ||
    typeof value.displayName !== 'string') throw new Error(profileNameMessage('long'))
  const problem = profileNameProblem(value.displayName)
  if (problem) throw new Error(profileNameMessage(problem))
  return { version: value.version, displayName: value.displayName.trim() }
}
