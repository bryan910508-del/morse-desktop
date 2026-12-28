import { randomUUID } from 'node:crypto'
import { deleteApp, initializeApp, type FirebaseApp } from '@firebase/app'
import { _initStandalone, goOffline, onDisconnect, onValue, ref, serverTimestamp, set, update, type Database } from '@firebase/database'
import type { FirebaseAuthInternal } from '@firebase/auth-interop-types'
import type { FirebaseAppCheckInternal } from '@firebase/app-check-interop-types'
import { groupOnlineAnswer, peerPresence, presenceAfterMessage, presenceFromCopy, presenceTargets, type GroupServerOnline, type PeerPresence } from '../../shared/presence'
import type { ReadCredentials } from '../network/firestore-rpc'
import { callMorseFunction } from '../network/morse-callable'
import { PresenceHold } from './presence-hold'

// The Realtime Database client exports _initStandalone at runtime but leaves it out of its public
// typings; it is the documented way to supply custom auth and App Check tokens without Firebase Auth.
declare module '@firebase/database' {
  export function _initStandalone(options: {
    app: FirebaseApp; url: string; version: string; customAuthImpl: FirebaseAuthInternal
    customAppCheckImpl?: FirebaseAppCheckInternal; nodeAdmin?: boolean
  }): Database
}

const databaseURL = 'https://talky-a38c3-default-rtdb.asia-southeast1.firebasedatabase.app'
// MorseAppConfig.contactListPresenceMaxSubscriptions; resolvePeerPresences takes up to 48 as well.
const maxWatched = 48
// UserData::lastseen stays known after a row leaves the screen; the value is read again when the row comes back.
const maxRemembered = 2000
// chat: the open 1:1's other person.
// share: the one 1:1 chosen in the share box, whose shown last seen offers «온라인시 보내기» (contract «다름 6»).
// members (#74): the rows of a group's member list that are on screen (info-panel.tsx), never the whole group — each one
// asked writes a viewer entry on the server (reports/server/2026-11-27-group-member-presence.md §5 2).
// group: the open group's other members for its header's «M명 온라인» (#74 ②, session showChatPresence), nobody of a group
// above the cap.
export type PresenceSurface = 'chat' | 'profile' | 'members' | 'dialogs' | 'contacts' | 'share' | 'group'
// The share box opens over the open chat, so its person comes first (#74 ③ 관찰 3; iOS subscriptionOrder, a2b23b8b).
const surfaceOrder: PresenceSurface[] = ['share', 'chat', 'profile', 'members', 'dialogs', 'contacts']
// #74 ③ (contracts/group-presence-next.md §5): the lists keep 48 places of their own beside what is open, so a big group's
// room no longer takes their dots; 96 listens at most, still 48 a resolvePeerPresences call (resolve).
const listSurfaces = new Set<PresenceSurface>(['dialogs', 'contacts'])
// 1-21 release review ⑦: on the open side the one-person watches and the member rows come first; the open group's members
// take what is left of its places, and only all of them — the header counts the group only then (groupCounted) and says its
// members alone otherwise, as tdesktop counts the members it holds and a group above chatSizeMax shows its members alone
// (history_view_top_bar_widget.cpp:1974-1997). A count of the members that happen to be watched would be wrong.
export function watchTargets(surfaces: ReadonlyMap<PresenceSurface, readonly string[]>, max = maxWatched): { target: string[]; groupCounted: boolean } {
  const side = (lists: boolean): string[][] => surfaceOrder.filter(surface => listSurfaces.has(surface) === lists).map(surface => [...surfaces.get(surface) ?? []])
  const opened = presenceTargets(side(false), [], max)
  const group = surfaces.get('group') ?? [], missing = group.filter(id => id && !opened.includes(id))
  const groupCounted = group.length > 0 && opened.length + missing.length <= max
  const openSide = groupCounted ? [...opened, ...missing] : opened
  return { target: presenceTargets([openSide], side(true), max), groupCounted }
}
// F-RT-002 (contracts/F-RT-002-presence-heartbeat.md): while online and connected this window writes the server's time to
// presenceBeat/{me} once with online:true and then every 30 s; the server takes an online whose beat is older than 75 s
// for gone (sweepStalePresence). Telegram's sessions say they are online again each onlineUpdatePeriod
// (tdesktop Api::Updates::updateOnline, api/api_updates.cpp:993-1061; mtproto_config.h:20) and Telegram-iOS every 30 s
// (ManagedAccountPresence.swift:48-56). presence/{me} is not written again for it: that write fans out to every viewer.
export const presenceBeatMs = 30000

// #74 ②4-2 (contracts/group-online-count.md §6 · 덧, server groupOnlineCount 40a0a242): the open group with more others than
// the watch bound has its «M명 온라인» counted by the server — asked when it opens and every 60 s (the server keeps a count
// 60 s) while the window is in front with this account; nothing while it is behind, in front again it asks at once if its
// turn has passed. Telegram asks messages.getOnlines for the count alone (TI ChatOnlineMembers.swift:6-25, every 30 s
// PeerChannelMemberCategoriesContextsManager.swift:80-96; TA MessagesController.java:10745-10765, 5 min) and takes any
// error as none (ChatOnlineMembers.swift:22-24): a refusal or failure keeps the last count of that group, nothing is sent
// again before the next turn, and an older server without the function (not-found) leaves the members alone.
export const groupOnlineCountMs = 60000
export class GroupOnlineCount {
  private chatId: string | null = null
  private value: GroupServerOnline | null = null
  private askedFor: string | null = null
  private askedAt = 0
  private running = false
  private front = false
  private closed = false
  private timer: ReturnType<typeof setTimeout> | null = null
  constructor(private readonly ask: (chatId: string) => Promise<unknown>, private readonly changed: () => void,
    private readonly period = groupOnlineCountMs, private readonly now: () => number = Date.now) {}
  get snapshot(): GroupServerOnline | null { return this.value && this.value.chatId === this.chatId ? { ...this.value } : null }
  setChat(chatId: string | null): void {
    if (this.closed || this.chatId === chatId) return
    this.chatId = chatId
    if (this.value) { this.value = null; this.changed() }
    this.plan()
  }
  setFront(front: boolean): void {
    if (this.closed || this.front === front) return
    this.front = front
    this.plan()
  }
  private plan(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const chatId = this.chatId
    if (this.closed || !this.front || !chatId || this.running) return
    const wait = this.askedFor === chatId ? this.askedAt + this.period - this.now() : 0
    if (wait <= 0) { void this.run(chatId); return }
    this.timer = setTimeout(() => { this.timer = null; void this.run(chatId) }, wait)
  }
  private async run(chatId: string): Promise<void> {
    if (this.closed || !this.front || this.chatId !== chatId || this.running) return
    this.running = true; this.askedFor = chatId; this.askedAt = this.now()
    try {
      const online = groupOnlineAnswer(await this.ask(chatId))
      if (!this.closed && this.chatId === chatId) {
        const next = online === null ? null : { chatId, online }
        if (next?.online !== this.value?.online || (next === null) !== (this.value === null)) { this.value = next; this.changed() }
      }
    } catch { /* The last count stays; the next turn asks again. */ }
    finally { this.running = false; this.plan() }
  }
  close(): void {
    this.closed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null; this.value = null
  }
}

// One account's presence on the Realtime Database, as MorseAccountPresenceWriter and
// MorsePeerPresenceStore do on iOS: presence/{me} {online, lastSeen} with an onDisconnect
// fallback, and presenceRedacted/{me}/{peer} for the people on screen. When the account is
// online is decided by the app (Telegram Api::Updates::updateOnline).
export class AccountPresence {
  private app: FirebaseApp | null = null
  private database: Database | null = null
  private stopConnected: (() => void) | null = null
  private stopOwn: (() => void) | null = null
  private beat: ReturnType<typeof setInterval> | null = null
  private connected = false
  private online = false
  // What presence/{me} holds as far as this connection knows: true after writing online.
  private written = false
  private readonly surfaces = new Map<PresenceSurface, string[]>()
  private readonly watched = new Map<string, () => void>()
  private readonly values = new Map<string, PeerPresence>()
  private readonly held = new PresenceHold()
  private readonly resolving = new Set<string>()
  // gaps-4 #10: while the contacts box sorts by last seen, every copy the server wrote for this viewer, in one listen.
  private stopOrder: (() => void) | null = null
  private readonly ordered = new Set<string>()
  private closed = false
  // Whether this account's people are on screen at all: not while the app is locked or another account is the active one
  // (main index.ts updatePresence) — each watch asked writes a viewer entry on the server.
  private watching = true
  private groupCounted = false
  // #74 ②4-2: the open group above the watch bound, counted by the server while this window is in front with this account.
  private readonly groupCount = new GroupOnlineCount(chatId => callMorseFunction(this.credentials, 'groupOnlineCount', { chatId }, this.credentials.signal), () => this.changed())
  constructor(private readonly uid: string, private readonly credentials: ReadCredentials, private readonly changed: () => void) {}

  private token = async (force: boolean): Promise<{ idToken: string; appCheckToken: string }> => this.credentials.authorize(this.credentials.signal, force)
  private db(): Database | null {
    if (this.closed || this.credentials.signal.aborted) return null
    if (this.database) return this.database
    const app = initializeApp({ projectId: 'talky-a38c3', databaseURL }, `morse-presence-${randomUUID()}`)
    const auth: FirebaseAuthInternal = {
      getToken: async refresh => { try { return { accessToken: (await this.token(Boolean(refresh))).idToken } } catch { return null } },
      getUid: () => this.uid,
      addAuthTokenListener: () => {},
      removeAuthTokenListener: () => {}
    }
    const appCheck: FirebaseAppCheckInternal = {
      getToken: async () => { try { return { token: (await this.token(false)).appCheckToken } } catch (error) { return { token: '', error: error instanceof Error ? error : new Error('App Check unavailable') } } },
      getLimitedUseToken: async () => { try { return { token: (await this.token(false)).appCheckToken } } catch (error) { return { token: '', error: error instanceof Error ? error : new Error('App Check unavailable') } } },
      addTokenListener: () => {},
      removeTokenListener: () => {}
    }
    const database = _initStandalone({ app, url: databaseURL, version: 'morse-desktop', customAuthImpl: auth, customAppCheckImpl: appCheck })
    this.app = app; this.database = database
    this.stopConnected = onValue(ref(database, '.info/connected'), snapshot => {
      if (this.closed) return
      this.connected = snapshot.val() === true
      // A new connection starts offline: onDisconnect already ran for the previous one.
      if (this.connected) this.written = false
      else this.stopBeat()
      this.apply()
    })
    return database
  }
  private apply(): void {
    const database = this.database
    if (!database || !this.connected || this.closed || this.written === this.online) return
    const me = ref(database, `presence/${this.uid}`), online = this.online
    this.written = online
    const retry = (): void => { if (this.written === online) this.written = !online }
    if (online) {
      void onDisconnect(me).update({ online: false, lastSeen: serverTimestamp() }).catch(() => {})
      void update(me, { online: true, lastSeen: serverTimestamp() }).catch(retry)
      this.watchOwn(database)
      this.startBeat(database)
    } else {
      this.stopBeat()
      // This device's own sign-off must not look like another device's.
      this.stopOwn?.(); this.stopOwn = null
      void onDisconnect(me).cancel().catch(() => {})
      void update(me, { online: false, lastSeen: serverTimestamp() }).catch(retry)
    }
  }
  // presence/{uid} is one place for the whole account, with no room per device, so the onDisconnect of any device that
  // signs off writes the account offline while this one is still here. Telegram keeps an account online while any of
  // its sessions says so (TelegramCore ManagedAccountPresence). This window therefore watches its own place and writes
  // itself online again when it finds it false; two windows that are both online write nothing, and when the last one
  // leaves nobody writes again, so the account goes offline as it should.
  private watchOwn(database: Database): void {
    if (this.stopOwn || this.closed) return
    this.stopOwn = onValue(ref(database, `presence/${this.uid}/online`), snapshot => {
      if (!this.reassert(snapshot.val())) return
      this.written = !this.online
      this.apply()
    }, () => {})
  }
  // Once now and then every presenceBeatMs while this window is online and connected. A stopped beat is left as it is:
  // its age is what tells the server this window has gone.
  private startBeat(database: Database): void {
    this.stopBeat()
    const write = (): void => {
      if (this.closed || !this.connected || !this.online || !this.written) { this.stopBeat(); return }
      void set(ref(database, `presenceBeat/${this.uid}`), serverTimestamp()).catch(() => {})
    }
    write()
    this.beat = setInterval(write, presenceBeatMs)
  }
  private stopBeat(): void { if (this.beat) clearInterval(this.beat); this.beat = null }
  // Whether this window must write itself online again: it is connected, it should be online, and the account's place
  // does not say so.
  private reassert(value: unknown): boolean { return !this.closed && this.connected && this.online && value !== true }
  // The connection is opened while the window is shown, so the first rows of a list read their status at once.
  prepare(): void { this.db() }
  setOnline(online: boolean): void {
    if (this.closed || this.online === online) return
    this.online = online
    if (online) this.db()
    else { this.stopOwn?.(); this.stopOwn = null; this.stopBeat() }
    this.apply()
    this.groupCount.setFront(this.online && this.watching)
  }

  // The people whose status is on screen: the open chat, an open profile, visible chat rows and contacts.
  setPeers(surface: PresenceSurface, uids: string[]): void {
    if (this.closed) return
    const next = [...new Set(uids.filter(id => id && id !== this.uid))]
    if (JSON.stringify(this.surfaces.get(surface) ?? []) === JSON.stringify(next)) return
    this.surfaces.set(surface, next)
    this.reconcile()
  }
  // The surfaces are kept while not watching, so showing the account again watches what it shows.
  setWatching(watching: boolean): void {
    if (this.closed || this.watching === watching) return
    this.watching = watching
    // 2-04 release review ⑦: the contacts box's last-seen order ends too; the box asks again when shown.
    if (!watching) this.watchOrder(false)
    this.reconcile()
    this.groupCount.setFront(this.online && this.watching)
  }
  // Whether the open group's members are all watched, so its header may count them.
  groupOnlineCounted(): boolean { return this.groupCounted }
  // #74 ②4-2: the open group whose others are more than the watch bound (session showChatPresence), or none.
  setGroupCount(chatId: string | null): void { if (!this.closed) this.groupCount.setChat(chatId) }
  groupServerOnline(): GroupServerOnline | null { return this.groupCount.snapshot }
  private reconcile(): void {
    const next = this.watching ? watchTargets(this.surfaces) : { target: [], groupCounted: false }
    const target = new Set(next.target)
    const counted = this.groupCounted !== next.groupCounted
    this.groupCounted = next.groupCounted
    // Only a value with its moment outlives the watch (MorsePeerPresenceStore, Telegram's stored present(until:) that
    // ages by itself): an «online» nobody refreshes any more would stay online for as long as it is remembered.
    let dropped = false
    for (const [id, stop] of this.watched) {
      if (target.has(id)) continue
      stop(); this.watched.delete(id); this.held.forget(id)
      // While the order listen runs it keeps this value live (watchOrder), so it is the order's now and goes with it.
      if (this.stopOrder) this.ordered.add(id)
      else if (this.values.get(id)?.s === 'online') { this.values.delete(id); dropped = true }
    }
    if (dropped || counted) this.changed()
    for (const id of this.values.keys()) {
      if (this.values.size <= maxRemembered || this.stopOrder) break
      if (!this.watched.has(id)) this.values.delete(id)
    }
    const added = [...target].filter(id => !this.watched.has(id))
    if (added.length) {
      const database = this.db()
      if (database) {
        for (const id of added) {
          this.held.start(id)
          this.watched.set(id, onValue(ref(database, `presenceRedacted/${this.uid}/${id}`), snapshot => {
            if (!this.watched.has(id)) return
            const value = this.held.receive(id, peerPresence(snapshot.val()))
            if (!value) return
            // Most recently read last, so the oldest remembered values give way first.
            this.remember(id, value); this.changed()
          }, () => {}))
        }
        void this.resolve(added)
      }
    }
  }
  // resolvePeerPresences writes the redacted value for people the server does not fan out to.
  private async resolve(ids: string[]): Promise<void> {
    const fresh = ids.filter(id => !this.resolving.has(id))
    for (const id of fresh) this.resolving.add(id)
    try {
      for (let index = 0; index < fresh.length; index += maxWatched) {
        const batch = fresh.slice(index, index + maxWatched).filter(id => this.watched.has(id))
        if (!batch.length || this.closed) continue
        const result = await callMorseFunction(this.credentials, 'resolvePeerPresences', { targetUids: batch }, this.credentials.signal)
        const presences = result.presences && typeof result.presences === 'object' ? result.presences as Record<string, unknown> : {}
        let changed = false
        for (const id of batch) if (!this.closed && this.watched.has(id) && id in presences) { this.remember(id, this.held.answered(id, peerPresence(presences[id]))); changed = true }
        if (changed) this.changed()
      }
    } catch { /* The Realtime Database value stays authoritative. */ }
    finally {
      let changed = false
      for (const id of fresh) {
        this.resolving.delete(id)
        const copy = this.held.settled(id)
        if (!copy || !this.watched.has(id)) continue
        this.remember(id, copy); changed = true
      }
      if (changed && !this.closed) this.changed()
    }
  }
  // A server copy over what is shown: a moment a message moved forward is not taken back by an older one (B467).
  private remember(id: string, copy: PeerPresence): void {
    const value = presenceFromCopy(this.values.get(id), copy)
    this.values.delete(id); this.values.set(id, value)
  }
  // B467d: a person on screen read here at `at` ms (peer-read-activity.ts). A message they send moves nothing by itself (#962).
  messageSeen(peerUid: string, at: number): void {
    if (this.closed || !this.watched.has(peerUid)) return
    const next = presenceAfterMessage(this.values.get(peerUid), at)
    if (!next) return
    this.values.delete(peerUid); this.values.set(peerUid, next); this.changed()
  }
  // gaps-4 #10: the contacts box sorting by last seen (tdesktop setSortMode(Online), peer_list_controllers.cpp:735-754)
  // listens to presenceRedacted/{me} once — the server's copies for this viewer, already redacted (reports/server/
  // 2026-11-28-desktop-gaps4-server.md §3-1) — instead of one person at a time. A person watched one by one keeps that
  // watch's value (PresenceHold); the others take the node's. Nobody new is asked for (resolvePeerPresences stays for the
  // rows on screen): a contact with no copy sorts last.
  watchOrder(on: boolean): void {
    if (this.closed) return
    if (!on) {
      this.stopOrder?.(); this.stopOrder = null
      let dropped = false
      // As reconcile drops them: an «online» nobody refreshes any more is not kept.
      for (const id of this.ordered) if (!this.watched.has(id) && this.values.get(id)?.s === 'online') { this.values.delete(id); dropped = true }
      this.ordered.clear()
      if (dropped) this.changed()
      return
    }
    if (this.stopOrder || !this.watching) return
    const database = this.db()
    if (!database) return
    let live = true
    const stop = onValue(ref(database, `presenceRedacted/${this.uid}`), snapshot => {
      if (!live || this.closed) return
      const all = snapshot.val() && typeof snapshot.val() === 'object' ? snapshot.val() as Record<string, unknown> : {}
      let changed = false
      for (const [id, raw] of Object.entries(all)) {
        if (!id || id === this.uid || this.watched.has(id)) continue
        this.remember(id, peerPresence(raw)); this.ordered.add(id); changed = true
      }
      for (const id of [...this.ordered]) {
        if (id in all) continue
        this.ordered.delete(id)
        if (!this.watched.has(id)) { this.values.delete(id); changed = true }
      }
      if (changed) this.changed()
    }, () => {})
    this.stopOrder = () => { live = false; stop() }
  }
  snapshot(): Record<string, PeerPresence> { return Object.fromEntries([...this.values].map(([id, value]) => [id, { ...value }])) }

  async close(): Promise<void> {
    if (this.closed) return
    const database = this.database, app = this.app, wasOnline = this.connected && this.written
    this.closed = true
    this.stopBeat()
    this.groupCount.close()
    this.stopConnected?.(); this.stopConnected = null
    this.stopOwn?.(); this.stopOwn = null
    this.stopOrder?.(); this.stopOrder = null; this.ordered.clear()
    for (const stop of this.watched.values()) stop()
    this.watched.clear(); this.values.clear(); this.held.clear(); this.surfaces.clear()
    if (database && wasOnline) {
      await Promise.race([update(ref(database, `presence/${this.uid}`), { online: false, lastSeen: serverTimestamp() }).catch(() => {}), new Promise(done => setTimeout(done, 1500))])
    }
    if (database) goOffline(database)
    if (app) await deleteApp(app).catch(() => {})
  }
}
