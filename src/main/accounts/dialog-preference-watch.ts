import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { documents, documentVersion, type FirestoreDocument, type WireObject } from '../network/firestore-values'
import { muteForever, type DialogPreferenceChange } from '../network/dialog-preference-write'
import { secretChatIdPattern } from '../../shared/chat-folders'

// The account's «알림 끄기» / «보관» per chat as every device writes them: users/{uid}/settings/dialog_{chatId}
// with kind «dialogPreference» (Android AccountDialogPreferenceSync, iOS MorseDialogMuteSync, which listens to
// this same query). Telegram keeps peer notification settings on the account and each client follows
// updateNotifySettings, so a chat muted on the phone is muted here too.
export interface DialogPreference { chatId: string; muted: boolean; archived: boolean | null; operationId: string | null; version: string; muteUntil: number | null; silent: boolean }
export const maxDialogPreferences = 5000
// When the document was written, in ms by the server's clock (documentVersion «seconds:nanoseconds»); 0 where it does not say.
function writtenAt(version: string): number { const [seconds, nanos] = version.split(':').map(Number); return Number.isFinite(seconds) && Number.isFinite(nanos) ? seconds! * 1000 + nanos! / 1e6 : 0 }
// This device's own write that has not come back yet. Another device may overwrite it before it is seen,
// so the wait ends after a while and the account document is followed again.
const pendingLifetime = 60000

// Backlog #82: read as the phones and the server read it (iOS MorseNotifySettings.dialog :155-166, morse-notify-settings.js
// dialogSettingsFor): muteUntil (seconds, a number) decides — muted while it is in the future; a document without it, from
// an older build, has isMuted for ever.
function muteUntilOf(value: WireObject | undefined): number | null {
  const raw = (value as { integerValue?: unknown; doubleValue?: unknown } | undefined)
  const number = raw?.integerValue !== undefined ? Number(raw.integerValue) : typeof raw?.doubleValue === 'number' ? raw.doubleValue : NaN
  return Number.isFinite(number) ? Math.max(0, Math.min(0x7fffffff, Math.floor(number))) : null
}
export function dialogPreferences(uid: string, rows: Iterable<FirestoreDocument>, nowSeconds = Math.floor(Date.now() / 1000)): Map<string, DialogPreference> {
  const result = new Map<string, DialogPreference>()
  for (const doc of rows) {
    const f = doc.fields, chatId = f.chatId?.stringValue
    if (typeof chatId !== 'string' || !chatId || chatId.length > 256 || f.kind?.stringValue !== 'dialogPreference') continue
    if (doc.name !== `${documents}/users/${uid}/settings/dialog_${chatId}`) continue
    const archived = f.isArchived?.booleanValue, muteUntil = muteUntilOf(f.muteUntil)
    result.set(chatId, { chatId, muted: muteUntil !== null ? muteUntil > nowSeconds : f.isMuted?.booleanValue === true, archived: typeof archived === 'boolean' ? archived : null,
      operationId: typeof f.operationId?.stringValue === 'string' ? f.operationId.stringValue : null, version: documentVersion(doc), muteUntil,
      // gaps-3 #10: the chat's own sound, "none" silent (iOS Sound.silent, Android Sound.NONE).
      silent: f.sound?.stringValue === 'none' })
  }
  return result
}

// #172 (contracts/archive-unknown.md §3): the server archived and muted this new chat from a stranger — its own operationId
// («server-autoarchive-<chatId>») on an archived document. Anything a device writes carries that device's id, so the mark goes
// by itself once the person changes the chat (tdesktop clears PeerBarSetting::AutoArchived on «Unarchive», :943-956).
export const autoArchiveOperation = 'server-autoarchive-'
export function autoArchivedPreference(preference: Pick<DialogPreference, 'archived' | 'operationId'>): boolean {
  return preference.archived === true && typeof preference.operationId === 'string' && preference.operationId.startsWith(autoArchiveOperation)
}

// users/{uid}/settings where kind == dialogPreference, the query iOS MorseDialogMuteSync listens to.
export function dialogPreferenceTarget(uid: string): WireObject {
  return { query: { parent: `${documents}/users/${uid}`, structuredQuery: { from: [{ collectionId: 'settings' }],
    where: { fieldFilter: { field: { fieldPath: 'kind' }, op: 'EQUAL', value: { stringValue: 'dialogPreference' } } } } } }
}

export class DialogPreferenceWatch {
  private reader: FirestoreReader | null = null
  private stop: (() => void) | null = null
  // The document version applied for each chat, and whether it was muted then (a timed mute ends with no new version).
  private readonly applied = new Map<string, { version: string; muted: boolean }>()
  // held: it did not get there at the first try, so the account's document stands behind this device's choice for longer than a moment (#668, #1147).
  private readonly pending = new Map<string, { operationId: string; at: number; chosenAt: number; held: boolean; mine: Set<string> }>()
  private locked = false
  private closed = false
  // Backlog #82: a timed mute ends by itself (Telegram's mute_until): the last rows are read again when the soonest one ends.
  private rows: FirestoreDocument[] = []
  private expiry: (() => void) | null = null

  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: () => void,
    private readonly apply: (chatId: string, patch: { muted: boolean; until?: number; archived?: boolean; silent?: true; autoArchived?: boolean; kept?: readonly DialogPreferenceChange[] }) => void, private readonly now = Date.now,
    private readonly timer: (run: () => void, ms: number) => () => void = (run, ms) => { const id = setTimeout(run, ms); return () => clearTimeout(id) },
    // backlog #255 (review 12-07 01:1x (a)): a secret chat's document an earlier version wrote is taken away, once.
    private readonly forget: (chatId: string) => void = () => {},
    // #1147: another device wrote for this chat after this one chose, which had not told the account yet. #1161: what of it is still this device's choice.
    private readonly overtaken: (chatId: string, account: Record<DialogPreferenceChange, number>) => readonly DialogPreferenceChange[] = () => []) {}
  private readonly forgotten = new Set<string>()

  // #1147: the account is not followed before what this device has still to tell it is known, or its older answer would come first.
  private first: Promise<void> | null = null
  private wanted = false
  after(known: Promise<unknown>): void {
    this.first = known.then(() => {}, () => {}).then(() => { this.first = null; if (this.wanted) this.resume() })
  }

  resume(): void {
    this.wanted = true
    if (this.closed || this.locked || this.stop || this.first) return
    try { this.allowed() } catch { return }
    this.reader ??= new FirestoreReader(this.auth)
    this.stop = this.reader.watch(dialogPreferenceTarget(this.uid), this.auth.signal, {
      snapshot: next => { if (!this.closed && this.stop) this.receive(next.values()) },
      // The chats keep what this device holds while the listener reconnects.
      state: () => {}
    }, maxDialogPreferences, 8 * 1024 * 1024)
  }
  pause(): void {
    this.wanted = false
    this.stop?.(); this.stop = null
    this.reader?.close(); this.reader = null
  }
  // 0.241.55 delta-3 review: nothing of a locked account is applied, the end of a timed mute neither; once it is open
  // again, the rows it holds are read once more (a mute that ended meanwhile ends then), and the listener follows.
  setLocked(locked: boolean): void {
    if (this.locked === locked) return
    this.locked = locked
    if (locked) { this.expiry?.(); this.expiry = null; this.pause(); return }
    if (!this.closed && this.rows.length) this.receive(this.rows)
    this.resume()
  }
  close(): void { this.closed = true; this.pause(); this.expiry?.(); this.expiry = null; this.rows = []; this.applied.clear(); this.pending.clear() }

  // A change made here is already in the list; until the account document shows it, older snapshots
  // must not take it back.
  wrote(chatId: string, operationId: string, chosenAt = 0): void {
    const before = this.pending.get(chatId), mine = before?.mine ?? new Set<string>()
    this.pending.set(chatId, { operationId, at: this.now(), chosenAt, held: before?.held ?? false, mine: mine.add(operationId) })
  }
  // #668: it goes again when the line is back; until then the account's document, older than this device's choice, does not take it back.
  unsent(chatId: string, operationId: string): void { const waiting = this.pending.get(chatId); if (waiting?.operationId === operationId) { waiting.at = Infinity; waiting.held = true } }
  writeFailed(chatId: string, operationId: string): void { if (this.pending.get(chatId)?.operationId === operationId) this.pending.delete(chatId) }

  private receive(rows: Iterable<FirestoreDocument>): void {
    this.rows = [...rows]
    const nowSeconds = Math.floor(this.now() / 1000)
    const preferences = dialogPreferences(this.uid, this.rows, nowSeconds)
    for (const preference of preferences.values()) {
      // backlog #255 (contracts/secret-chat-local-only.md): a secret chat's settings live on this device only — what an
      // earlier version put on the account is not applied. #338 ①: the document stays — it is iOS's mute, read by the server's
      // push — and only its archive mark is taken off, once (firestore-rpc.ts secretDialogForgetWrite).
      if (secretChatIdPattern.test(preference.chatId)) {
        if (!this.forgotten.has(preference.chatId)) { this.forgotten.add(preference.chatId); this.forget(preference.chatId) }
        continue
      }
      const waiting = this.pending.get(preference.chatId)
      let kept: readonly DialogPreferenceChange[] = []
      // A held one may be on its way for as long as a write is given; it is not let go before that.
      if (waiting && this.now() - waiting.at > pendingLifetime * (waiting.held ? 3 : 1)) this.pending.delete(preference.chatId)
      else if (waiting) {
        const own = preference.operationId === waiting.operationId
        // #1147: a choice that waited long for the account is behind what another device chose after it: that is followed, as a new document is. Its own
        // earlier try that got there after all is not another device's.
        const newer = !own && waiting.held && !waiting.mine.has(preference.operationId ?? '') && waiting.chosenAt > 0 && writtenAt(preference.version) > waiting.chosenAt
        if (!own && !newer) continue
        if (newer) kept = this.overtaken(preference.chatId, { archived: preference.archived ? 1 : 0, sound: preference.silent ? 1 : 0, muted: preference.muted ? preference.muteUntil ?? muteForever : 0 })
        // What is kept is still on its way: an older answer does not take it back.
        if (!kept.length) this.pending.delete(preference.chatId)
        // There at last after a wait: what another device had written meanwhile beside it (a mute beside an archive) was not looked at, so it is now.
        if (!newer && !waiting.held) { this.applied.set(preference.chatId, { version: preference.version, muted: preference.muted }); continue }
      }
      const seen = this.applied.get(preference.chatId)
      if (seen?.version === preference.version) {
        // 0.241.55 delta-3 review: the same document, only time has passed — a timed mute that ended ends the mute alone
        // (tdesktop data_notify_settings.cpp:476-487 unmuteByFinished → history->setMuted). Its isArchived is not applied
        // again: a local archive whose write failed stays this device's choice (session.ts syncDialogPreference). Its sound off
        // goes with it: the session takes a patch without silent as the sound on again (setSilent(chatId, patch.silent === true)).
        // Bundle 0315 security pass P3 (#172): and the server's auto-archive mark with it, or the session would take it as gone.
        if (seen.muted !== preference.muted && !kept.includes('muted')) { seen.muted = preference.muted; this.apply(preference.chatId, { muted: preference.muted, ...(preference.silent ? { silent: true } : {}), ...(autoArchivedPreference(preference) ? { autoArchived: true } : {}) }) }
        continue
      }
      this.applied.set(preference.chatId, { version: preference.version, muted: preference.muted })
      const until = preference.muteUntil !== null && preference.muteUntil > nowSeconds && preference.muteUntil < 0x7fffffff ? preference.muteUntil : 0
      this.apply(preference.chatId, { muted: preference.muted, ...(until ? { until } : {}), ...(preference.archived === null ? {} : { archived: preference.archived }), ...(preference.silent ? { silent: true } : {}),
        // #172: only when it is so — absent reads as not (session.ts), and the patch stays what it was otherwise.
        ...(autoArchivedPreference(preference) ? { autoArchived: true } : {}), ...(kept.length ? { kept } : {}) })
    }
    this.scheduleExpiry(preferences, nowSeconds)
  }
  private scheduleExpiry(preferences: Map<string, DialogPreference>, nowSeconds: number): void {
    this.expiry?.(); this.expiry = null
    const timed = [...preferences.values()].filter(item => item.muteUntil !== null && item.muteUntil > nowSeconds && item.muteUntil < 0x7fffffff)
    if (!timed.length || this.closed || this.locked) return
    const soonest = Math.min(...timed.map(item => item.muteUntil!))
    this.expiry = this.timer(() => {
      this.expiry = null
      if (this.closed || this.locked) return
      this.receive(this.rows)
    }, Math.min(2147483647, Math.max(1000, (soonest - nowSeconds) * 1000 + 1000)))
  }
}
