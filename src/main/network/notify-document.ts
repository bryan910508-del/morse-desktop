import { documents, type FirestoreDocument, type WireObject } from './firestore-values'

// Backlog #338 ② (production 0.241.58): users/{uid}/settings/notify is never made in part. The phones and the server read
// the old fields of users/{uid} only while there is no notify document (iOS MorseNotifySettings.account, MorseNotifySettings.swift
// :131-141 — the server's notifySettingsFor), so a document holding nothing but `reactions` turned an old «미리보기 끔» on. The
// first write makes the whole migrated document, as the phones do (MorseNotifySettings.migrated · write, :187-230): previews
// and sound from the old fields (the pushes' own fallback, so what they show does not change), stories after pushGroupEnabled.
// A document made in part by an earlier Desktop (no `version`) gets its missing parts the same way at the next write.
export const notifyDocumentVersion = 1
export const notifyDocumentName = (uid: string): string => `${documents}/users/${uid}/settings/notify`
const flag = (fields: Record<string, WireObject> | undefined, key: string): unknown => (fields?.[key] as { booleanValue?: unknown } | undefined)?.booleanValue

export function migratedNotifyFields(user: Record<string, WireObject>): Record<string, WireObject> {
  const category = { mapValue: { fields: { showPreviews: { booleanValue: flag(user, 'pushPreviewEnabled') !== false }, sound: { stringValue: flag(user, 'pushSoundEnabled') === false ? 'none' : 'default' } } } }
  return { users: category, chats: category, broadcasts: category,
    stories: { mapValue: { fields: { muted: { booleanValue: flag(user, 'pushGroupEnabled') === false }, hideSender: { booleanValue: false }, sound: { stringValue: 'default' } } } },
    version: { integerValue: String(notifyDocumentVersion) } }
}
// Whether the profile is needed to write `existing`: none yet, or one made in part.
export const notifyNeedsProfile = (existing: FirestoreDocument | null): boolean => !existing || existing.fields.version === undefined

// `change` is the masked write of what changed (its fields and update mask). null: nothing can be written (no notify document
// and no profile to migrate from).
export function notifyChangeWrite(change: WireObject, existing: FirestoreDocument | null, user: FirestoreDocument | null): WireObject | null {
  const update = change.update as { name: string; fields: Record<string, WireObject> }, paths = (change.updateMask as { fieldPaths: string[] }).fieldPaths
  if (!existing) return user ? { update: { name: update.name, fields: { ...migratedNotifyFields(user.fields), ...update.fields } }, currentDocument: { exists: false } } : null
  const migrated = user && existing.fields.version === undefined ? migratedNotifyFields(user.fields) : {}
  const missing = Object.keys(migrated).filter(key => existing.fields[key] === undefined)
  return { update: { name: update.name, fields: { ...Object.fromEntries(missing.map(key => [key, migrated[key]!])), ...update.fields } },
    updateMask: { fieldPaths: [...missing, ...paths] }, currentDocument: { exists: true } }
}
// #338 ② restore (review 14:3x): once a sign-in, a notify document made in part (no `version`) gets its missing parts from the old
// fields — nothing else of it touched. None (the phones migrate it), a whole one or no profile: nothing.
export function notifyRepairWrite(existing: FirestoreDocument | null, user: FirestoreDocument | null): WireObject | null {
  if (!existing || existing.fields.version !== undefined || !user) return null
  const write = notifyChangeWrite({ update: { name: existing.name, fields: {} }, updateMask: { fieldPaths: [] } }, existing, user) as { updateMask: { fieldPaths: string[] } }
  return write.updateMask.fieldPaths.length ? write : null
}
