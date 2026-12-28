import { useState } from 'react'
import type { PrivacyMode } from '../../../shared/account-tools'
import { useRead } from './line-back'

// #1011: who sees this account's own picture, for the words beside its links — «contacts» while the server keeps no such rule (#170), null until read,
// and then nothing is said of the picture. The last answer stands while the next one is read, so the words do not change under the eyes.
const known = new Map<string, PrivacyMode>()
export function useOwnPhotoRule(accountUid: string): PrivacyMode | null {
  const [mode, setMode] = useState<PrivacyMode | null>(null)
  useRead(accountUid, mode === null, live => {
    if (!accountUid) return
    void window.morse.profilePhotoPrivacyOn(accountUid)
      .then(on => on ? window.morse.privacyRule(accountUid, 'photo').then(rule => rule.mode) : 'contacts' as const)
      .then(next => { known.set(accountUid, next); if (live()) setMode(next) }, () => {})
  })
  return mode ?? known.get(accountUid) ?? null
}
