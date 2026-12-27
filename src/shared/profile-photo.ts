// B153 (contracts/B153-official-profile-photo.md §4): who sees a person's picture, as Telegram keeps a per-person
// privacy rule for the profile photo (PrivacyControlActivity PRIVACY_RULES_TYPE_PHOTO) — the server writes it into the
// public profile as `privacy.photo`. «everyone»: anyone (the two official accounts); «nobody»: the person alone; anything
// else, or nothing, is «contacts»: mutual contacts only, the rule every account had until now (A7). An account gone
// shows none. Every surface that paints someone else's picture asks this one question.
export type PhotoPrivacy = 'everyone' | 'contacts' | 'nobody'

export function photoVisible({ deleted, privacy, mutual }: { deleted: boolean; privacy: string; mutual: boolean }): boolean {
  if (deleted) return false
  if (privacy === 'everyone') return true
  return privacy !== 'nobody' && mutual
}

// #170 B: this account's own rule as the server keeps it (publicProfiles/{uid}.privacy.photo) — anything but everyone or
// nobody is «contacts», the rule every account had (B153 §2).
export const photoPrivacyChoices: readonly PhotoPrivacy[] = ['everyone', 'contacts', 'nobody']
export function photoPrivacyValue(raw: unknown): PhotoPrivacy { return raw === 'everyone' || raw === 'nobody' ? raw : 'contacts' }

// #170 C (server plan «C 다듬음»): profilePhotosFor's answer, row by row in the order asked — a signed URL and the object's
// generation as its version for those this account may see, '' and '' for the rest. The URL's own shape is checked
// where it is fetched (main signedPhotoPath).
export interface PhotoAnswer { uid: string; url: string; version: string; expiresAt: number }
export function photoAnswers(raw: unknown, asked: readonly string[]): PhotoAnswer[] {
  const rows = (raw && typeof raw === 'object' ? (raw as Record<string, unknown>).photos : undefined)
  if (!Array.isArray(rows) || rows.length > asked.length) throw new Error('Invalid answer')
  const seen = new Set<string>()
  return rows.map(item => {
    const row = item && typeof item === 'object' ? item as Record<string, unknown> : {}
    const { uid, url, version, expiresAt } = row
    if (typeof uid !== 'string' || !asked.includes(uid) || seen.has(uid) || typeof url !== 'string' || url.length > 4096 || typeof version !== 'string' ||
      !/^[0-9A-Za-z_-]{0,64}$/.test(version) || (url === '') !== (version === '') || typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) throw new Error('Invalid answer')
    seen.add(uid)
    return { uid, url, version, expiresAt }
  })
}
