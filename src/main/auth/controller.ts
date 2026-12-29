// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { generateKeyPairSync, randomInt, randomUUID } from 'node:crypto'
import type { AuthenticationSnapshot, PasswordStep, QrSignIn } from '../../shared/auth'
import { morseUserId, morseUserIdAlphabet, normalizeBackupCode, qrLoginLink, type AccountCreationResult } from '../../shared/auth'
import type { AccountProfile, ConnectionState } from '../../shared/model'
import type { NotificationHint } from '../../shared/notifications'
import type { AccountAuthorization } from '../messaging/outbox'
import { NotEmitted } from '../network/contracts'
import { FirestoreReader } from '../network/firestore-rpc'
import { documents, ReadFailure, stringField } from '../network/firestore-values'
import { SocketMessageTransport } from '../network/socket-transport'
import { watchSignIn } from './sign-in-watch'
import { callMorseFunction } from '../network/morse-callable'
import { markReadWithFallback, RoomTurns, sendWithFallback, type CallablePath, type PathNote, type SocketPath, markContentReadWithFallback } from '../messaging/send-fallback'
import { purgesAccountData, registrationOutcome, rejectionFailure } from '../network/registration-outcome'
import { unreadScope } from '../storage/store-owner'
import { AuthenticationFailure, PasswordNeeded, asAuthFailure, signInGone, signInGoneText, tokenFailureEffect, type AuthFailureCode, type AuthTokens, type DesktopAuthConfiguration, type SavedCredential, earlierScopesOf, storageScopeOf } from './contracts'
import { CredentialVault } from './credential-vault'
import { DeviceIdentity } from './device-identity'
import { generateBackupCode } from './backup-code'
import { authorizeWithApple } from './apple-authorization'
import { authorizeWithGoogle } from './google-authorization'
import { googleConfigured } from './google-answer'
import { FirebaseAuthenticationAPI, type ProviderIdentity } from './firebase-rest'
import { newQrAttempt, qrAttemptLifetimeMs, qrPollMs, type QrRedeem } from './qr-login'
import { recordConnectionStep, recordRetry, recordSignOutBasis } from '../platform/connection-diagnostics'
import { endingOutcome, type EndingSession } from './session-enders'
import { tr } from '../../shared/i18n'
import { optionalSignupName, signupName } from '../../shared/signup-name'
import { TwoStepApi } from '../api/two-step'
import { passPassword as runPasswordStep, profileAfterPassword, type PasswordAction, type PasswordPassed } from './password-gate'
import { serverNow } from '../network/server-clock'

// A Curve25519 key pair in the base64 form iOS CryptoService stores and the server keeps as publicKey.
function newKeypair(): { publicKey: string; privateKey: string } {
  const jwk = generateKeyPairSync('x25519').privateKey.export({ format: 'jwk' }) as { x?: string; d?: string }
  if (!jwk.x || !jwk.d) throw new AuthenticationFailure('protocol')
  return { publicKey: Buffer.from(jwk.x, 'base64url').toString('base64'), privateKey: Buffer.from(jwk.d, 'base64url').toString('base64') }
}

interface CredentialOwner {
  controller: AbortController
  record: SavedCredential
  tokens: AuthTokens
  transport: SocketMessageTransport
  refresh: Promise<string> | null
  established: boolean
  // startMorseDeviceSession answered «session-revoked» when a socket refusal was checked (A5 contract §3-1).
  revokedByServer?: boolean
  rejection: string
  // A15-5: the sign-in watch (sign-in-watch.ts) is asking the server now.
  checking?: boolean
  // B488: this account's saved sign-in is written one write after another (writeRecord), and a new name waits a second.
  writing: Promise<void>
  nameWrite?: ReturnType<typeof setTimeout>
  // #587: the saved sign-in is behind the one in use (a full disk); written again after a wait that grows.
  unsaved?: { tries: number; timer: ReturnType<typeof setTimeout> }
}
// B488: tdesktop writes the account's own user a second after it changes (storage_account.cpp:52, :625-628).
export const profileWriteDelayMs = 1000
// #587: the first wait before a saved sign-in that could not be written is written again; it doubles to ten minutes.
export const credentialWriteDelayMs = 5000

export interface AuthenticatedAccountHooks {
  // Before its token, and before its session, is asked for: what is asked next has its line by then.
  opening?(uid: string): void
  activated(profile: AccountProfile, credentials: AccountAuthorization): void
  connection(uid: string, state: ConnectionState): void
  closed(uid: string, purge: boolean): void
  // Release security pass 12-01 (C ⓒ): a sign-out, or forgetting a deleted account, that found no open session — what the
  // account kept on this device (its folder) goes all the same. Only those two say it (review of b9bc550f: a restore that
  // failed or was cancelled before the account opened must keep the folder).
  // #842: and a restore the server answered with the sign-in's end, once its credential is off this device.
  forgetStored?(uid: string): void
  notificationHint(uid: string, hint: NotificationHint): void
  // A message's full reaction state from the socket (reactionUpdated).
  reactionUpdated(uid: string, body: unknown): void
  // A session this device leaves behind, to be ended with its own credential (auth/session-enders.ts), and the list
  // tried now — once the credential that replaced it is saved, or the one signed out is gone.
  endSession?(entry: EndingSession): Promise<void>
  endSessionsNow?(): void
  // B182: the QR switch as this device last read it (null: not read yet, or unreadable), and each new reading. A sign-in
  // screen draws the QR only once it is known to be on, so a release where it is off never shows it for a moment.
  qrSwitch?: { known(): boolean | null; changed(on: boolean): void }
}
// Main::Domain decides whether another account fits on this device and supplies the
// signed-in account's token for creating one.
export interface AccountAdmission {
  admit(uid: string): void
  admitNew(): void
  creationToken(signal: AbortSignal): Promise<string | null>
}

// Stand-ins for the unit tests: how the socket is made, and how the sign-in is watched (sign-in-watch.ts).
export interface AuthenticationSeams {
  openSocket?: ConstructorParameters<typeof SocketMessageTransport>[2]
  watchSignIn?: typeof watchSignIn
}

// Authentication owns the only protocol-2 connection for registration and server
// revocation monitoring. Account readers consume its verified lifetime.
export class AuthenticationController {
  private readonly api: FirebaseAuthenticationAPI | null
  // A16: where a signed-in account offers its session to prove this app.
  private readonly proofSessions: DesktopAuthConfiguration['proof'] | null
  private readonly identity: DeviceIdentity
  private value: AuthenticationSnapshot
  private operation: AbortController | null = null
  private owner: CredentialOwner | null = null
  private closed = false
  private loggingOut = false
  private operationTask: Promise<void> | null = null
  // A sign-in of an account this device did not have, on its way: cancelled, its record goes again. One over a saved account
  // (#715) leaves the account saved, as it was before — and so its store.
  private newlySavedOperation: AbortController | null = null
  // #830: the recovery code of an account being made: kept already, and its box is this request's to open.
  signingUp: string | null = null
  // #868: a sign-up no answer came to. Asked for again with the same ID, it is sent again as it was: «already used» may be the account it made.
  private unsureSignup: { userId: string; backupCode: string; pair: ReturnType<typeof newKeypair>; waiting: string } | null = null
  private logoutTask: Promise<void> | null = null
  private logoutAbort: AbortController | null = null
  private failure: AuthFailureCode | null = null
  // The account this operation is about, once known (the recovery code's answer, or the saved sign-in): a ban refused
  // after that point still names it in the «도움» mail. Never the code itself.
  private known: AccountProfile | null = null
  // A13: the QR code on screen (the link and what it waits for), and the operation a quiet stop ends.
  private qr: QrSignIn | null = null
  private qrOperation: AbortController | null = null
  // B182: not drawn until the switch is known to be on (tdesktop decides its first step before drawing it).
  private qrOff = true
  private quietStop: AbortController | null = null
  // A13-2 ②: the password step on screen, and the person's next action it waits for.
  private passwordStep: PasswordStep | null = null
  private passwordAction: ((action: PasswordAction) => void) | null = null
  // «지금 다시 시도» running.
  private checkingProof = false

  constructor(configuration: DesktopAuthConfiguration | null, private readonly vault: CredentialVault,
    private readonly version: string, private readonly changed: () => void, private readonly accounts: AuthenticatedAccountHooks,
    private boundUid: string | null = null, private readonly admission: AccountAdmission | null = null,
    private readonly seams: AuthenticationSeams = {}) {
    this.api = configuration ? new FirebaseAuthenticationAPI(configuration) : null
    this.proofSessions = configuration?.proof ?? null
    this.qrOff = accounts.qrSwitch?.known() !== true
    this.identity = new DeviceIdentity(vault.location)
    this.value = { available: this.api !== null, phase: this.api ? 'signed-out' : 'unavailable', account: null,
      message: this.api ? tr('복구 코드로 기존 계정을 연결하세요.') : tr('Desktop 계정 연결을 준비하고 있습니다.') }
  }
  get uid(): string | null { return this.boundUid }
  get connected(): boolean { return Boolean(this.owner?.established) }
  // Why the last connection attempt or connection ended, for the domain's reconnect decision.
  get lastFailure(): AuthFailureCode | null { return this.failure }
  get snapshot(): AuthenticationSnapshot { return { ...this.value, account: this.value.account ? { ...this.value.account } : null, ...(this.qr ? { qr: { ...this.qr } } : {}), qrOff: this.qrOff,
    ...(this.value.phase === 'password' && this.passwordStep ? { password: { ...this.passwordStep } } : {}),
    ...(this.securityCheck ? { securityCheck: this.securityCheck } : {}), ...(googleConfigured() ? { google: true } : {}) } }
  // A failed security check before sign-in, for «지금 다시 시도»: running again, refused (a low score — VPN), or lost.
  private get securityCheck(): AuthenticationSnapshot['securityCheck'] {
    if (this.checkingProof) return 'checking'
    if (this.value.phase !== 'error') return undefined
    return this.failure === 'app-proof-refused' ? 'refused' : this.failure === 'app-proof' ? 'failed' : undefined
  }
  private showQr(qr: QrSignIn | null): void { this.qr = qr; this.changed() }
  private set(phase: AuthenticationSnapshot['phase'], message: string, owner: CredentialOwner | null = null): void {
    const banned = phase === 'error' && this.failure === 'banned', updateRequired = phase === 'error' && this.failure === 'update-required'
    const vaultUnreadable = phase === 'error' && this.failure === 'vault-unreadable'
    const account = owner ? owner.record.profile : banned ? this.known : null
    this.value = { available: this.api !== null, phase, message, account: account ? { ...account } : null, ...(banned ? { banned: true } : {}),
      ...(updateRequired ? { updateRequired: true } : {}), ...(vaultUnreadable ? { vaultUnreadable: true } : {}) }
    this.changed()
  }
  private requireAPI(): FirebaseAuthenticationAPI {
    if (!this.api || this.closed) throw new AuthenticationFailure('unavailable')
    return this.api
  }
  private assertCurrent(controller: AbortController): void {
    if (this.closed || controller.signal.aborted || this.operation !== controller) throw new AuthenticationFailure('cancelled')
  }
  private async operationScope(restoring: boolean, execute: (api: FirebaseAuthenticationAPI, controller: AbortController) => Promise<void>, message?: string): Promise<void> {
    const api = this.requireAPI()
    // Review 11-21 21:4x #3: not «이 버전에서는 …» — what is in the way, said as it is.
    if (this.loggingOut) throw new AuthenticationFailure('signing-out')
    if (this.operation || this.owner) throw new AuthenticationFailure('busy')
    const controller = new AbortController()
    // What this device kept for the account goes with its saved sign-in (#842): only an account it had already can lose any.
    const had = this.boundUid !== null
    this.operation = controller
    this.failure = null
    this.known = null
    this.set(restoring ? 'restoring' : 'verifying', restoring ? tr('저장된 계정을 확인하고 있습니다.') : message ?? tr('복구 코드를 확인하고 있습니다.'))
    const task = (async () => {
      try {
        await this.vault.ready()
        this.assertCurrent(controller)
        await execute(api, controller)
      } catch (error) {
        const failure = controller.signal.aborted ? new AuthenticationFailure('cancelled') : asAuthFailure(error)
        // Cut off half way — the computer going to sleep, a sign-in stopped: not a sign-out, and nothing kept for the account goes. A sign-in the
        // server ended takes the folder below, once its credential is gone.
        if (this.owner?.controller === controller) this.detach(false)
        if (this.operation === controller && !this.closed) {
          const gone = signInGone(failure.code)
          if (gone) noteSignOut(`${restoring ? 'restore' : 'sign-in'} ${failure.code}`)
          if (gone || (failure.code === 'cancelled' && this.newlySavedOperation === controller)) {
            try { if (this.boundUid) await this.vault.remove(this.boundUid, failure.code === 'cancelled') }
            catch { this.set('error', new AuthenticationFailure('sign-out-left').message); return }
            // Its folder too: without the sign-in that is gone, the next one would only clear it (delivery-worker.ts keepsStore).
            if (gone && this.boundUid) this.accounts.forgetStored?.(this.boundUid)
          }
          this.failure = failure.code
          // A QR code stopped because the screen went away is not «cancelled» for the person: the screen is as before.
          const quiet = failure.code === 'cancelled' && this.quietStop === controller
          this.set(failure.code === 'cancelled' ? 'signed-out' : 'error', quiet ? tr('복구 코드로 기존 계정을 연결하세요.') : gone && had ? signInGoneText(failure.code) : failure.message)
        }
      } finally {
        if (this.operation === controller) this.operation = null
        if (this.newlySavedOperation === controller) this.newlySavedOperation = null
        if (this.qrOperation === controller) { this.qrOperation = null; this.showQr(null) }
        if (this.quietStop === controller) this.quietStop = null
      }
    })()
    this.operationTask = task
    try { await task }
    finally { if (this.operationTask === task) this.operationTask = null }
  }
  async signIn(rawCode: unknown): Promise<void> {
    const code = normalizeBackupCode(rawCode)
    await this.operationScope(false, async (api, controller) => {
      const stored = this.boundUid ? await this.vault.read(this.boundUid) : null
      this.assertCurrent(controller)
      const verified = await api.verifyBackupCode(code, controller.signal)
      this.assertCurrent(controller)
      // A saved account reconnects only as itself; a new one must fit the device's account limit.
      if (stored && stored.profile.uid !== verified.profile.uid) throw new AuthenticationFailure('other-account')
      this.known = verified.profile
      if (!this.boundUid) this.admission?.admit(verified.profile.uid)
      // Signing in again to a saved account keeps its device session ID.
      const { previous, unread } = stored || this.boundUid ? { previous: stored, unread: false } : await this.savedBefore(verified.profile.uid)
      this.assertCurrent(controller)
      const tokens = await api.exchange(verified.customToken, verified.profile.uid, controller.signal)
      this.assertCurrent(controller)
      const record: SavedCredential = { version: 1, profile: verified.profile,
        sessionId: await this.identity.sessionId(verified.profile.uid, previous?.sessionId), refreshToken: tokens.refreshToken, authTime: tokens.authTime }
      Object.assign(record, unread ? { earlierScopes: [unreadScope] } : earlierScopesOf(previous, record))
      const left = await this.leaveBehind(previous, record)
      // The stable session ID must survive an unknown startSession response.
      // A stored credential is only a restore candidate, never authorization.
      await this.vault.save(record)
      if (left) this.accounts.endSessionsNow?.()
      this.boundUid = record.profile.uid
      if (!previous && !unread) this.newlySavedOperation = controller
      this.assertCurrent(controller)
      await this.establish(api, controller, record, tokens)
    })
  }
  // The sign-in saved here before for this account. One that could not be read now is not «none»: the account is not a new one,
  // so a cancel does not take it and its kept recovery code away, and its store — unsent messages, drafts — stays (store-owner.ts).
  private async savedBefore(uid: string): Promise<{ previous: SavedCredential | null; unread: boolean }> {
    try { return { previous: await this.vault.read(uid), unread: false } } catch { return { previous: null, unread: true } }
  }
  // A saved sign-in of the same account with another session, replaced on this device by `next`, would stay on the
  // server: it is ended with its own credential (auth/session-enders.ts — tdesktop moves the old keys to its keys to
  // destroy and signs in with a new one). Written down before the credential is replaced; tried once `next` is saved.
  private async leaveBehind(previous: SavedCredential | null, next: SavedCredential): Promise<boolean> {
    if (!previous || previous.profile.uid !== next.profile.uid || previous.sessionId === next.sessionId || !this.accounts.endSession) return false
    await this.accounts.endSession({ uid: previous.profile.uid, sessionId: previous.sessionId, refreshToken: previous.refreshToken, authTime: previous.authTime })
      .catch(() => {})
    return true
  }
  // A13 · 08 §3.1 (Telegram's first sign-in step is the QR code, tdesktop intro/intro_qr.cpp): a code for this computer,
  // renewed every 30 s and polled every 2 s, that a phone of the account approves at once. Approved, the sign-in goes the
  // way a recovery code's does (exchange, the session the server made, establish); a two-step password stops at its
  // screen (§24). While it waits the sign-in screen stays usable — another way in stops it first (the domain).
  // B182: the device learned the switch (its reading at start, or again on «계정 추가») before this screen started its
  // own QR — it draws or hides the area by it. Once the QR runs, its own readings decide.
  qrSwitchKnown(on: boolean): void {
    if (this.qrOperation || this.qrOff === !on) return
    this.qrOff = !on; this.changed()
  }
  async signInWithQr(exceptUids: string[]): Promise<void> {
    await this.operationScope(false, async (api, controller) => {
      this.qrOperation = controller
      const stored = this.boundUid ? await this.vault.read(this.boundUid) : null
      for (;;) {
        this.assertCurrent(controller)
        const enabled = await api.qrLoginEnabled(controller.signal)
        this.assertCurrent(controller)
        // Switched off: the code area goes away, quietly — not a failure the person has to read.
        this.accounts.qrSwitch?.changed(enabled)
        if (this.qrOff !== !enabled) { this.qrOff = !enabled; this.changed() }
        if (!enabled) { this.quietStop = controller; throw new AuthenticationFailure('cancelled') }
        this.set('signed-out', tr('복구 코드로 기존 계정을 연결하세요.'))
        const round = await this.qrRound(api, controller, exceptUids)
        if (!round) continue
        const { answer: outcome, secret } = round
        const { profile, customToken } = outcome
        let sessionId = outcome.sessionId
        // The code's part is over (tdesktop: the QR step hands off once importLoginToken answers): what follows is a
        // sign-in that only «Cancel» ends — the QR panel leaving the screen, as it does for the password step, does not.
        this.qrOperation = null
        this.showQr(null)
        // Whose account came in is said by name (08 §3.5): a third party who scanned this screen is seen at once.
        this.set('verifying', tr('@{0} 계정으로 연결하고 있습니다.', [profile.userId]))
        if (stored && stored.profile.uid !== profile.uid) throw new AuthenticationFailure('other-account')
        this.known = profile
        if (!this.boundUid) this.admission?.admit(profile.uid)
        let tokens = await api.exchange(customToken, profile.uid, controller.signal)
        this.assertCurrent(controller)
        // A13-2 ②: a held sign-in (no morsePwdOk) goes on once the password passes; the server then writes the session it
        // kept back (checkMorsePassword with this attempt's secret) and hands a token of the new generation.
        if (outcome.state === 'password-needed') {
          const passed = await this.passPassword(api, controller, tokens, { hint: outcome.hint, resetAt: null }, secret)
          tokens = passed.tokens
          sessionId = passed.sessionId ?? sessionId
          this.set('verifying', tr('@{0} 계정으로 연결하고 있습니다.', [profile.userId]))
        }
        // The server made this session when it handed over the sign-in (08 §3.7): its id is the one used, and this
        // installation's for the account from now on (A6 §4). A saved one of the same account — this row's, or a
        // disconnected row this new one replaces — is left behind for its own credential to end.
        const record: SavedCredential = { version: 1, profile, sessionId, refreshToken: tokens.refreshToken, authTime: tokens.authTime, provider: 'qr' }
        const { previous, unread } = stored ? { previous: stored, unread: false } : await this.savedBefore(profile.uid)
        Object.assign(record, unread ? { earlierScopes: [unreadScope] } : earlierScopesOf(previous, record))
        const left = await this.leaveBehind(previous, record)
        await this.vault.save(record)
        void this.identity.sessionId(profile.uid, sessionId).catch(() => {})
        if (left) this.accounts.endSessionsNow?.()
        this.boundUid = record.profile.uid
        if (!previous && !unread) this.newlySavedOperation = controller
        this.assertCurrent(controller)
        await this.establish(api, controller, record, tokens)
        return
      }
    }, tr('QR 코드를 준비하고 있습니다.'))
  }
  // One attempt: a secret, its codes, the polls. Over (ten minutes, or the server's «expired») → null, a new attempt.
  private async qrRound(api: FirebaseAuthenticationAPI, controller: AbortController, exceptUids: string[]): Promise<{ answer: Exclude<QrRedeem, { state: 'waiting' }>; secret: string } | null> {
    const attempt = newQrAttempt(), signal = controller.signal
    let settled = false, refreshAt = 0, poll = qrPollMs
    const issue = async (): Promise<void> => {
      const code = await api.issueLoginCode(attempt.binding, exceptUids, this.version, signal)
      this.assertCurrent(controller)
      if (code.state === 'pending') { this.showQr({ state: 'code', link: qrLoginLink(code.token) }); refreshAt = Date.now() + code.refreshAfterMs }
      else { refreshAt = Number.POSITIVE_INFINITY; poll = code.pollAfterMs }
    }
    try {
      this.showQr({ state: 'preparing' })
      await issue()
      for (;;) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, poll)
          signal.addEventListener('abort', () => { clearTimeout(timer); reject(new AuthenticationFailure('cancelled')) }, { once: true })
        })
        this.assertCurrent(controller)
        const answer = await api.redeemLoginCode(attempt.secret, signal)
        this.assertCurrent(controller)
        if (answer.state !== 'waiting') { settled = true; return { answer, secret: attempt.secret } }
        poll = answer.pollAfterMs
        if (Date.now() - attempt.startedAt >= qrAttemptLifetimeMs) return null
        if (Date.now() >= refreshAt) await issue()
      }
    } catch (error) {
      if (error instanceof AuthenticationFailure && error.code === 'qr-expired') return null
      if (error instanceof AuthenticationFailure && error.code === 'qr-disabled') { this.accounts.qrSwitch?.changed(false); this.qrOff = true; this.quietStop = controller; throw new AuthenticationFailure('cancelled') }
      throw error
    } finally {
      // An attempt left behind is ended on the server too (it would expire anyway).
      if (!settled) void api.cancelLoginCode(attempt.secret, AbortSignal.timeout(5000)).catch(() => {})
    }
  }
  // The sign-in screen went away (hidden, closed, another way chosen): the QR attempt ends without a word.
  async stopQr(): Promise<void> {
    const operation = this.qrOperation
    if (!operation || this.operation !== operation) return
    this.quietStop = operation
    operation.abort()
    await this.operationTask
  }
  // Onboarding sign-up (iOS AuthService.signUp): the server creates the user from an
  // eight-character ID, a new recovery code and a Curve25519 public key, then returns
  // a custom token that signs in like a recovery code.
  // backlog #66: with the name typed on «새 계정» (tdesktop intro_signup.cpp:160-187 asks for one before it sends).
  async createAccount(rawUserId: unknown, rawName: unknown): Promise<AccountCreationResult | null> {
    const userId = morseUserId(rawUserId), displayName = signupName(rawName)
    let created: AccountCreationResult | null = null
    await this.operationScope(false, async (api, controller) => {
      // Main::Domain::addActivated: a new account must fit the device's account limit.
      if (this.boundUid) throw new AuthenticationFailure('saved-account')
      this.admission?.admitNew()
      const earlier = this.unsureSignup?.userId === userId ? this.unsureSignup : null
      const backupCode = earlier?.backupCode ?? generateBackupCode()
      const pair = earlier?.pair ?? newKeypair()
      const deviceVendorId = await this.identity.vendorId()
      this.assertCurrent(controller)
      // A signed-in account's token lets the server apply that account's premium slots (iOS additionalAccount).
      const creator = await this.admission?.creationToken(controller.signal).catch(() => null) ?? null
      this.assertCurrent(controller)
      // #830: this code is the only way into the account, and it is made here — so it is kept before the server is asked. An answer that does not come
      // leaves it, to be tried; one that says no, or a request that never left, takes it away again.
      const waiting = earlier?.waiting ?? `signup-${randomUUID()}`
      this.signingUp = backupCode
      await this.vault.keepShown({ uid: waiting, code: backupCode, userId, unsure: true })
      const unsure = (): void => { this.unsureSignup = { userId, backupCode, pair, waiting }; created = { userId, backupCode, connected: false, unsure: true } }
      const forget = (): Promise<void> => {
        if (this.unsureSignup?.waiting === waiting) this.unsureSignup = null
        return this.vault.dropShown(entry => entry.uid === waiting)
      }
      let name = displayName
      const ask = async () => { this.assertCurrent(controller); return api.createAccount({ userId, displayName, backupCode, publicKey: pair.publicKey, deviceVendorId }, controller.signal, creator) }
      const account = await ask().catch(async (error: unknown) => {
        // An answer to this try says nothing of the earlier one — but «already used» may be its account, and its own code says whether it is (iOS c9343efea).
        const taken = earlier !== null && error instanceof AuthenticationFailure && error.code === 'id-taken'
        const opened = taken ? await api.verifyBackupCode(backupCode, controller.signal).catch((refusal: unknown) => {
          if (refusal instanceof AuthenticationFailure && refusal.code === 'invalid-code') return null
          unsure(); throw refusal
        }) : null
        if (opened?.profile.userId.toLowerCase() === userId.toLowerCase()) { name = opened.profile.displayName; return { uid: opened.profile.uid, customToken: opened.customToken } }
        if (opened || (earlier && !taken) || (error instanceof AuthenticationFailure && error.unanswered)) unsure()
        else await forget().catch(() => {})
        throw error
      })
      // From here the account exists: the recovery code must reach the user even if connecting fails.
      const result: AccountCreationResult = { userId, backupCode, connected: false }
      created = result
      // #579: and stay until the person says it is written down.
      await this.vault.keepShown({ uid: account.uid, code: backupCode, userId }).then(forget).catch(() => {})
      await this.identity.saveKeypair(account.uid, pair).catch(() => {})
      this.assertCurrent(controller)
      const tokens = await api.exchange(account.customToken, account.uid, controller.signal)
      this.assertCurrent(controller)
      const record: SavedCredential = { version: 1, profile: { uid: account.uid, userId, displayName: name },
        sessionId: await this.identity.sessionId(account.uid), refreshToken: tokens.refreshToken, authTime: tokens.authTime }
      await this.vault.save(record)
      this.boundUid = record.profile.uid
      this.newlySavedOperation = controller
      this.assertCurrent(controller)
      await this.establish(api, controller, record, tokens)
      result.connected = true
    }, tr('Morse 계정을 만들고 있습니다.')).finally(() => { this.signingUp = null })
    return created
  }
  // A name comes from «새 계정»'s buttons only; it is used when the sign-in makes a new account (complete()).
  async signInWithApple(rawName?: unknown): Promise<void> { await this.signInWithProvider('apple.com', optionalSignupName(rawName)) }
  async signInWithGoogle(rawName?: unknown): Promise<void> { await this.signInWithProvider('google.com', optionalSignupName(rawName)) }
  // iOS OnboardingView.handleAppleSignIn, and Android continueWithGoogle the same way: the provider's sign-in, then
  // Firebase. A Firebase user that already has a Morse profile connects as that account; otherwise the server makes one
  // with a new anonymous ID, key pair and recovery code, and iOS keeps that code without showing it
  // (AuthService.completeAppleSignupProfile). Apple signs in in a window of its own (apple-authorization.ts); Google in
  // the person's browser (google-authorization.ts). The rest is one path (3-1c).
  private async signInWithProvider(provider: 'apple.com' | 'google.com', name: string | null = null): Promise<void> {
    const apple = provider === 'apple.com'
    await this.operationScope(false, async (api, controller) => {
      if (this.boundUid) throw new AuthenticationFailure('saved-account')
      // How long a sign-in takes, step by step, so a slow one can be told apart from a slow link.
      // Only the seconds each step took; nothing of the account is written.
      let step = Date.now()
      const took = (name: string): void => { recordConnectionStep(name, `${Date.now() - step}ms`); step = Date.now() }
      const identity: ProviderIdentity = apple ? { provider: 'apple.com', ...await authorizeWithApple(controller.signal) }
        : { provider: 'google.com', ...await authorizeWithGoogle(controller.signal) }
      took(apple ? 'sign-in-apple' : 'sign-in-google')
      this.assertCurrent(controller)
      const verifying = apple ? tr('Apple 계정을 확인하고 있습니다.') : tr('Google 계정을 확인하고 있습니다.')
      this.set('verifying', verifying)
      // A two-step account's new generation is held (heldForPassword): its password first, then its profile — the
      // rules let a held token read nothing, its own users document included. Apple and Google alike.
      const signedIn = await api.signInWithIdp(identity, controller.signal)
      took('sign-in-firebase')
      this.assertCurrent(controller)
      const first = await profileAfterPassword(signedIn, async held => {
        const passed = (await this.passPassword(api, controller, held, null)).tokens
        this.set('verifying', verifying)
        return passed
      }, async passed => {
        this.assertCurrent(controller)
        return this.morseProfile(api, passed, controller.signal)
      })
      let tokens = first.tokens, profile = first.profile
      took('sign-in-profile')
      this.assertCurrent(controller)
      if (profile) this.admission?.admit(profile.uid)
      else {
        this.admission?.admitNew()
        // completeAppleSignupProfile: «already exists» also means this user's profile was just made.
        const complete = async (): Promise<AccountProfile> => {
          let userId = ''
          while (userId.length < 8) userId += morseUserIdAlphabet[randomInt(morseUserIdAlphabet.length)]
          const displayName = name ?? userId
          const pair = newKeypair(), backupCode = generateBackupCode(), deviceVendorId = await this.identity.vendorId()
          this.assertCurrent(controller)
          try { await api.completeProfile({ userId, displayName, backupCode, publicKey: pair.publicKey, deviceVendorId }, tokens.idToken, controller.signal) }
          catch (error) {
            if (asAuthFailure(error).code !== 'id-taken') throw error
            const existing = await this.morseProfile(api, tokens, controller.signal)
            if (!existing) throw error
            return existing
          }
          await this.identity.saveKeypair(tokens.uid, pair).catch(() => {})
          await this.vault.saveBackupCode(tokens.uid, backupCode).catch(() => {})
          return { uid: tokens.uid, userId, displayName }
        }
        try { profile = await complete() }
        catch (error) {
          // completeAppleSignupProfileRetryingStaleIdentity: the server removed a withdrawn account's leftover
          // Firebase user, so the same answer signs in once more as a new one.
          if (asAuthFailure(error).code !== 'stale-identity') throw error
          this.assertCurrent(controller)
          tokens = await api.signInWithIdp(identity, controller.signal)
          this.assertCurrent(controller)
          profile = await complete()
        }
        this.assertCurrent(controller)
        // iOS reads a fresh ID token once the profile exists.
        tokens = await api.refresh(tokens.refreshToken, tokens.uid, tokens.authTime, controller.signal)
      }
      this.assertCurrent(controller)
      // Signing in again to a saved account keeps its device session ID.
      const { previous, unread } = await this.savedBefore(profile.uid)
      this.assertCurrent(controller)
      const record: SavedCredential = { version: 1, profile, sessionId: await this.identity.sessionId(profile.uid, previous?.sessionId),
        refreshToken: tokens.refreshToken, authTime: tokens.authTime, provider }
      Object.assign(record, unread ? { earlierScopes: [unreadScope] } : earlierScopesOf(previous, record))
      const left = await this.leaveBehind(previous, record)
      await this.vault.save(record)
      if (left) this.accounts.endSessionsNow?.()
      this.boundUid = record.profile.uid
      if (!previous && !unread) this.newlySavedOperation = controller
      this.assertCurrent(controller)
      await this.establish(api, controller, record, tokens)
    }, apple ? tr('Apple 로그인 창에서 계속해 주세요.') : tr('브라우저에서 Google 로그인을 계속해 주세요.'))
  }
  // iOS AuthService.fetchMorseUser: the users document is a Morse profile once it has an ID.
  private async morseProfile(api: FirebaseAuthenticationAPI, tokens: AuthTokens, signal: AbortSignal): Promise<AccountProfile | null> {
    const reader = new FirestoreReader({ signal, authorize: bounded => api.readAuthorization(tokens.idToken, tokens.expiresAt, bounded) })
    try {
      const doc = await reader.getDocument(`${documents}/users/${tokens.uid}`, signal)
      const userId = doc ? stringField(doc.fields, 'userId', 160) : ''
      if (!doc || !userId) return null
      return { uid: tokens.uid, userId, displayName: stringField(doc.fields, 'displayName', 512) || userId }
    } catch (error) {
      if (signal.aborted) throw new AuthenticationFailure('cancelled')
      throw profileReadFailure(error)
    } finally { reader.close() }
  }
  // A13-2 ②: the password step (./password-gate), on this sign-in — the held token's calls, its screen, its cancel.
  private async passPassword(api: FirebaseAuthenticationAPI, controller: AbortController, held: AuthTokens, needed: { hint: string; resetAt: number | null } | null, qrSecret?: string): Promise<PasswordPassed> {
    const twoStep = new TwoStepApi((name, data) => callMorseFunction({ signal: controller.signal, authorize: bounded => api.readAuthorization(held.idToken, held.expiresAt, bounded) },
      name, data, controller.signal, { timeout: 30000 }))
    try {
      return await runPasswordStep({
        twoStep,
        exchange: customToken => api.exchange(customToken, held.uid, controller.signal),
        refresh: () => api.refresh(held.refreshToken, held.uid, held.authTime, controller.signal),
        show: step => this.showPassword(step),
        action: () => new Promise<PasswordAction>((resolve, reject) => {
          const cancelled = (): void => reject(new AuthenticationFailure('cancelled'))
          if (controller.signal.aborted) return cancelled()
          controller.signal.addEventListener('abort', cancelled, { once: true })
          this.passwordAction = picked => { controller.signal.removeEventListener('abort', cancelled); resolve(picked) }
        }),
        current: () => this.assertCurrent(controller)
      }, needed, qrSecret)
    } finally {
      this.passwordAction = null
      this.passwordStep = null
    }
  }
  private showPassword(step: PasswordStep): void {
    this.passwordStep = step
    if (this.value.phase === 'password') this.changed()
    else this.set('password', tr('이 계정은 추가 비밀번호로 보호되고 있어요.'))
  }
  private takePasswordAction(action: PasswordAction): void {
    const waiting = this.passwordAction
    if (!waiting || this.value.phase !== 'password' || this.passwordStep?.busy) return
    this.passwordAction = null
    waiting(action)
  }
  async submitPassword(password: unknown): Promise<void> {
    if (typeof password !== 'string' || !password || password.length > 1024) return
    this.takePasswordAction({ kind: 'submit', password })
  }
  async requestPasswordReset(): Promise<void> { this.takePasswordAction({ kind: 'reset' }) }
  // Review 11-21 21:4x #3: the same account pressed again while it connects is that connect (as signOut's logoutTask) —
  // no word on screen.
  private restoreTask: Promise<void> | null = null
  async restore(): Promise<void> {
    if (this.restoreTask) return this.restoreTask
    const task = this.restoreOnce()
    this.restoreTask = task
    try { await task } finally { if (this.restoreTask === task) this.restoreTask = null }
  }
  private async restoreOnce(): Promise<void> {
    // Which step a failed restore stopped at, for connection-check.log.
    const progress = { stage: 'saved' }
    await this.operationScope(true, async (api, controller) => {
      try {
        const record = this.boundUid ? await this.vault.read(this.boundUid) : null
        this.assertCurrent(controller)
        if (!record) { this.set('signed-out', tr('복구 코드로 기존 계정을 연결하세요.')); return }
        this.known = record.profile
        // A credential saved by an earlier build: its session ID is written down so a later sign-in reuses it (A6 §4).
        void this.identity.sessionId(record.profile.uid, record.sessionId).catch(() => {})
        progress.stage = 'token'
        this.accounts.opening?.(record.profile.uid)
        const tokens = await api.refresh(record.refreshToken, record.profile.uid, record.authTime, controller.signal)
        this.assertCurrent(controller)
        // Commit rotated credentials before any later network operation can fail. One that cannot be written — a full disk —
        // still opens the account (#587): establish writes it again, and goes on trying.
        if (record.refreshToken !== tokens.refreshToken) {
          record.refreshToken = tokens.refreshToken
          progress.stage = 'saved'
          await this.vault.save(record).catch(() => {})
          this.assertCurrent(controller)
        }
        // A16: the saved sign-in proves the app while it is restored — the server checks its session — so a restart on a
        // network where reCAPTCHA scores low (B99, a VPN exit) still opens. The open account takes this over (establish);
        // a session the server refuses leaves it to the hidden page as before.
        const restoring = this.proofSessions?.useSession?.(record.profile.uid, signal => api.desktopAppCheckToken(tokens.idToken, signal))
        try { await this.establish(api, controller, record, tokens, progress) }
        finally { restoring?.() }
      } catch (error) {
        if (!controller.signal.aborted) recordRetry('restore', progress.stage, error)
        throw error
      }
    })
  }
  private async establish(api: FirebaseAuthenticationAPI, controller: AbortController, record: SavedCredential, tokens: AuthTokens, progress = { stage: '' }): Promise<void> {
    this.set('connecting', tr('이 기기의 로그인을 확인하고 있습니다.'))
    progress.stage = 'session'
    this.accounts.opening?.(record.profile.uid)
    // A13-2 ②: an account with a two-step password is held here — a recovery code's, Apple's or a restored sign-in's —
    // until the password passes; the new generation's token is saved and the session asked for again.
    for (;;) {
      try { await api.startSession(tokens.idToken, record.sessionId, this.version, record.provider ?? 'custom', controller.signal); break }
      catch (error) {
        if (!(error instanceof PasswordNeeded)) throw error
        this.assertCurrent(controller)
        tokens = (await this.passPassword(api, controller, tokens, error)).tokens
        const before = { ...record }
        record.refreshToken = tokens.refreshToken
        record.authTime = tokens.authTime
        Object.assign(record, earlierScopesOf(before, record))
        await this.vault.save(record).catch(() => {})
        this.assertCurrent(controller)
        this.set('connecting', tr('이 기기의 로그인을 확인하고 있습니다.'))
      }
    }
    this.assertCurrent(controller)
    let owner: CredentialOwner
    const transport = new SocketMessageTransport(this.version, {
      rejected: reason => { owner.rejection = reason },
      // A socket refusal that may mean the sign-in is gone is asked of the server; only its «session-revoked» ends it.
      confirm: () => this.confirmSession(api, owner),
      state: state => { recordConnectionStep('state', state); this.connectionChanged(owner, state) },
      step: (step, detail) => recordConnectionStep(step, detail),
      reactionUpdated: body => { if (this.owner === owner && !controller.signal.aborted && owner.established) this.accounts.reactionUpdated(record.profile.uid, body) },
      message: message => {
        if (this.owner === owner && !controller.signal.aborted && owner.established && message.senderId !== record.profile.uid) {
          this.accounts.notificationHint(record.profile.uid, { chatId: message.chatId, id: message.id })
          // #962: nothing is made of the sender's being here. When they last were comes from the server alone, which moves it with each message they
          // send themselves (onChatMessageCreated) and not with one it sent at a time set before — so no message has to say that it was.
        }
      },
      // A lapsed connection also stops every Firestore read's authorization, so each
      // watch re-listens by itself and brings the account up to date (the desktop's
      // getDifference); a renewal in place keeps them running. Nothing else to request here.
      needsReconciliation: () => {}
    }, this.seams.openSocket)
    owner = { controller, record, tokens, established: false, rejection: '', refresh: null, transport, writing: Promise.resolve() }
    this.owner = owner
    // A15-5 (§31, user «권장대로» 10-03 18:3x): the account opens on the session the server has just confirmed
    // (startMorseDeviceSession above, the same answer the socket's registration asks for: revoked, banned, too old) and
    // on Firestore, not on the message server's socket — where that socket does not carry (Russia, B95) the account
    // still opens, reads, and sends through the callables (send-fallback.ts). The socket is connected once the account
    // is open and its refusals end the account as they always did (connectionChanged); until it is there the list and
    // the chat say «연결 중…» and nothing waits for it, as Telegram's title says «Connecting...» without stopping the
    // window (tdesktop window/window_connecting_widget.cpp:31, 307-345; history/view/history_view_top_bar_widget.cpp
    // :276-296, 770-786).
    progress.stage = 'save'
    await this.writeRecord(owner).catch(() => { this.assertCurrent(controller); this.writeAgain(owner) })
    this.assertCurrent(controller)
    owner.established = true
    // A15: sending no longer waits for the socket — a message the socket cannot carry goes through the callable
    // (send-fallback.ts) — so the sender is this account's for as long as it is established. Reactions stay on the
    // socket while it is there and otherwise use their own callable (message-actions.ts).
    const isCurrent = (): boolean => this.owner === owner && !controller.signal.aborted && owner.established
    const isCurrentSender = (): boolean => isCurrent() && owner.transport.ready
    // Reading is not sending: Telegram downloads over its own connections, so a socket that went down does not
    // stop a watch or a picture. Only the account being gone (another one, signed out, aborted) does.
    const authorize = async (signal: AbortSignal, force: boolean) => {
      const bounded = AbortSignal.any([signal, controller.signal])
      const assertOwner = (): void => {
        if (bounded.aborted || this.owner !== owner || !owner.established) throw new AuthenticationFailure('cancelled')
      }
      assertOwner()
      const idToken = await this.idToken(owner, force)
      assertOwner()
      const authorization = await api.readAuthorization(idToken, owner.tokens.expiresAt, bounded)
      assertOwner()
      return authorization
    }
    const socket: SocketPath = {
      turns: new RoomTurns(),
      whenSendable: (ms, signal) => owner.transport.whenSendable(ms, signal),
      notSendableSince: () => owner.transport.notSendableSince(),
      quiet: signal => owner.transport.quiet(signal),
      silent: () => owner.transport.silent(),
      again: signal => owner.transport.again(signal),
      inOrder: () => owner.transport.inOrder(),
      send: (wire, signal, after) => owner.transport.send(wire, signal, after),
      markRead: (chatId, target, signal) => owner.transport.markRead(chatId, record.profile.uid, target, signal),
      markContentRead: (chatId, messageId, signal) => owner.transport.markContentRead(chatId, messageId, signal)
    }
    // Which way a send or read went past the socket, once per run (send-fallback.ts PathNote).
    const pathNote: PathNote = detail => recordConnectionStep('send-fallback', detail)
    const callable: CallablePath = (name, data, signal) => callMorseFunction({ signal: controller.signal, authorize }, name, data, signal, { timeout: 30000 })
    this.accounts.activated({ ...record.profile }, {
      uid: record.profile.uid,
      signal: controller.signal,
      storageScope: storageScopeOf(record),
      ...(record.earlierScopes ? { earlierScopes: record.earlierScopes } : {}),
      sender: {
        get ready() { return isCurrent() },
        get inOrder() { return isCurrentSender() && owner.transport.inOrder() !== null },
        send: (wire, signal) => {
          if (!isCurrent() || wire.senderId !== record.profile.uid) throw new NotEmitted(tr('계정 연결이 변경되었습니다.'))
          return sendWithFallback(wire, AbortSignal.any([signal, controller.signal]), socket, callable, pathNote)
        },
        markRead: (chatId, target, signal) => {
          if (!isCurrent()) throw new NotEmitted(tr('계정 연결이 변경되었습니다.'))
          return markReadWithFallback(chatId, record.profile.uid, target, AbortSignal.any([signal, controller.signal]), socket, callable, pathNote)
        },
        // #179: «played», by the socket or the callable (send-fallback.ts markContentReadWithFallback).
        markContentRead: (chatId, messageId, signal) => {
          if (!isCurrent()) throw new NotEmitted(tr('계정 연결이 변경되었습니다.'))
          return markContentReadWithFallback(chatId, messageId, AbortSignal.any([signal, controller.signal]), socket, callable, pathNote)
        },
        // #418: a reaction is not put on a line that has fallen silent. One already out there waits for its answer or the line's end
        // and never goes both ways at once as a message does: the server remembers an account's last revision only
        // (talky morse-message-reactions.js:133), so a late copy would put an older reaction back over a newer one.
        get reactions() { return isCurrentSender() && owner.transport.reactionsReady && !owner.transport.silent() },
        react: (payload, signal) => {
          if (!isCurrentSender() || payload.expectedUid !== record.profile.uid) throw new NotEmitted(tr('계정 연결이 변경되었습니다.'))
          return owner.transport.setReaction(payload, AbortSignal.any([signal, controller.signal]))
        },
        // #414: an edit the same way — one path at a time, for the server remembers the last request only.
        get edits() { return isCurrentSender() && owner.transport.editsReady && !owner.transport.silent() },
        edit: (payload, signal) => {
          if (!isCurrentSender() || payload.expectedUid !== record.profile.uid) throw new NotEmitted(tr('계정 연결이 변경되었습니다.'))
          return owner.transport.editMessage(payload, AbortSignal.any([signal, controller.signal]))
        }
      },
      authorize
    })
    this.set('signed-in', tr('계정이 연결되었습니다.'), owner)
    // A16: this account's session proves the app from now on (web-app-proof.ts): the server gives the token. A sign-in
    // token about to run out is renewed first (idToken) — renewing needs no proof (firebase-rest.ts refresh) — so after a
    // long sleep the saved sign-in alone leads back: refresh token → ID token → this app's token, with no page.
    const stopProof = this.proofSessions?.useSession?.(record.profile.uid, async signal =>
      owner.established && this.owner === owner ? api.desktopAppCheckToken(await this.idToken(owner, false), signal) : null)
    if (stopProof) controller.signal.addEventListener('abort', stopProof, { once: true })
    // What the socket's registration watched for this sign-in is watched on Firestore too (sign-in-watch.ts).
    const watchReader = new FirestoreReader({ signal: controller.signal, authorize })
    controller.signal.addEventListener('abort', () => watchReader.close(), { once: true })
    const watch = this.seams.watchSignIn ?? watchSignIn
    watch(watchReader, record.profile.uid, record.sessionId, record.authTime, controller.signal, reason => void this.checkSignIn(api, owner, reason))
    progress.stage = 'socket'
    owner.transport.connect({ uid: record.profile.uid, sessionId: record.sessionId, idToken: force => this.idToken(owner, force) })
  }
  private connectionChanged(owner: CredentialOwner, state: ConnectionState): void {
    if (this.owner !== owner || owner.controller.signal.aborted) return
    if (owner.established && state !== 'rejected') this.accounts.connection(owner.record.profile.uid, state)
    if (state === 'ready') {
      if (owner.established) this.set('signed-in', tr('계정이 연결되었습니다.'), owner)
    } else if (state === 'rejected') {
      const outcome = owner.revokedByServer ? 'revoked' : registrationOutcome({ reason: owner.rejection, error: owner.rejection })
      const revoked = outcome === 'revoked'
      const error = new AuthenticationFailure(rejectionFailure(outcome))
      // The socket is connected only once the account is open (establish), so its refusal always ends an open account.
      if (!owner.established) return
      if (revoked) noteSignOut(`startMorseDeviceSession session-revoked, asked after ${owner.rejection.startsWith('watch-') ? owner.rejection : `socket ${owner.rejection}`}`)
      // Only a sign-in the server says is gone clears what this device kept for the account: the messages not yet
      // sent, uploads, drafts, what it hid. Anything else leaves them for the next connection (Telegram logs out
      // on 401 alone).
      this.detach(purgesAccountData(outcome))
      this.failure = error.code
      this.set('error', revoked ? signInGoneText('revoked') : error.message)
      if (revoked) void this.vault.remove(owner.record.profile.uid).catch(() => {
        if (!this.closed && !this.owner && !this.operation) this.set('error', new AuthenticationFailure('sign-out-left').message)
      })
    }
    // A15-5: any other state of the socket leaves an open account as it is — it is shown as «연결 중…» (registry →
    // session.setSocket) and nothing waits for it.
  }
  // A5 contract §3-1: whether the server still holds this device's session, asked with a fresh token. «session-revoked»
  // is the answer that signs out; a token the Firebase servers refuse signs out on the way (idToken, their answer too);
  // anything else — the network, a proof, a slow server — is no answer, and the socket registers again later.
  // A15-5: the account's or the session's document says the sign-in may be gone (sign-in-watch.ts). The server is asked
  // as for a socket refusal, one question at a time; its «session-revoked» ends the account the way the socket's does —
  // the connection stops as rejected and connectionChanged signs out and clears what this device kept.
  private async checkSignIn(api: FirebaseAuthenticationAPI, owner: CredentialOwner, reason: string): Promise<void> {
    if (this.owner !== owner || !owner.established || owner.checking) return
    owner.checking = true
    try {
      const answer = await this.confirmSession(api, owner)
      recordConnectionStep('session-confirm', `watch-${reason}:${answer}`)
      if (answer === 'revoked' && this.owner === owner) { owner.rejection = `watch-${reason}`; owner.transport.stop('rejected') }
    } finally { owner.checking = false }
  }
  private async confirmSession(api: FirebaseAuthenticationAPI, owner: CredentialOwner): Promise<'revoked' | 'confirmed' | 'unknown'> {
    if (this.owner !== owner || owner.controller.signal.aborted) return 'unknown'
    try {
      const idToken = await this.idToken(owner, true)
      await api.startSession(idToken, owner.record.sessionId, this.version, owner.record.provider ?? 'custom', owner.controller.signal)
      return 'confirmed'
    } catch (error) {
      // A10 §4: the server says the account is banned — the socket stops asking, and the account says so with «도움».
      if (asAuthFailure(error).code === 'banned' && this.owner === owner) {
        this.detach(false); this.failure = 'banned'; this.set('error', asAuthFailure(error).message)
        return 'unknown'
      }
      if (asAuthFailure(error).code !== 'revoked' || this.owner !== owner) return 'unknown'
      owner.revokedByServer = true
      return 'revoked'
    }
  }
  private async idToken(owner: CredentialOwner, force: boolean): Promise<string> {
    if (this.owner !== owner || owner.controller.signal.aborted) throw new AuthenticationFailure('cancelled')
    if (!force && owner.tokens.expiresAt > serverNow() + 60000) return owner.tokens.idToken
    if (owner.refresh) return owner.refresh
    const task = (async () => {
      const tokens = await this.requireAPI().refresh(owner.tokens.refreshToken, owner.record.profile.uid, owner.record.authTime, owner.controller.signal)
      if (this.owner !== owner || owner.controller.signal.aborted) throw new AuthenticationFailure('cancelled')
      await this.keepRenewed(owner, tokens.refreshToken)
      if (this.owner !== owner || owner.controller.signal.aborted) throw new AuthenticationFailure('cancelled')
      owner.tokens = tokens
      return tokens.idToken
    })()
    owner.refresh = task
    try { return await task }
    catch (error) {
      const failure = asAuthFailure(error), effect = tokenFailureEffect(failure.code)
      if (this.owner === owner && effect !== 'none') {
        if (effect === 'sign-out') noteSignOut(`token refresh ${failure.code}`)
        this.detach(effect === 'sign-out'); this.failure = failure.code; this.set('error', effect === 'sign-out' ? signInGoneText(failure.code) : failure.message)
        if (effect === 'sign-out') await this.vault.remove(owner.record.profile.uid)
      }
      throw failure
    } finally { if (owner.refresh === task) owner.refresh = null }
  }
  // B488: the one way an open account's saved sign-in is written. tdesktop writes the session's user as it is when the
  // write runs (storage_account.cpp:636-680), never a copy taken earlier: each write here is built when its turn comes,
  // from the record as it is then, so a token renewal and a new name never put back each other's old value.
  private writeRecord(owner: CredentialOwner, change: Partial<Pick<SavedCredential, 'refreshToken' | 'authTime'>> = {}): Promise<void> {
    const task = owner.writing.then(async () => {
      if (this.owner !== owner || owner.controller.signal.aborted) throw new AuthenticationFailure('cancelled')
      await this.vault.save({ ...owner.record, ...change })
      owner.record = { ...owner.record, ...change }
    })
    owner.writing = task.catch(() => {})
    return task
  }
  // #587: a renewed token this device could not write down is still the account's: it goes on with it in memory — the saved one
  // stays, which the server takes too — and the write is tried again. Unchanged, as it mostly comes back, there is nothing to write.
  private async keepRenewed(owner: CredentialOwner, refreshToken: string): Promise<void> {
    if (refreshToken === owner.record.refreshToken) return
    try { await this.writeRecord(owner, { refreshToken }) }
    catch (error) {
      if (this.owner !== owner || owner.controller.signal.aborted) throw error
      owner.record = { ...owner.record, refreshToken }
      this.writeAgain(owner)
    }
  }
  private writeAgain(owner: CredentialOwner): void {
    const tries = (owner.unsaved?.tries ?? 0) + 1
    if (owner.unsaved) clearTimeout(owner.unsaved.timer)
    recordConnectionStep('credential-save', 'waits')
    const timer = setTimeout(() => {
      if (this.owner !== owner || owner.controller.signal.aborted) return
      void this.writeRecord(owner).then(() => { owner.unsaved = undefined }, () => { if (this.owner === owner && !owner.controller.signal.aborted) this.writeAgain(owner) })
    }, Math.min(600000, credentialWriteDelayMs * 2 ** (tries - 1)))
    timer.unref?.()
    owner.unsaved = { tries, timer }
  }
  // B488 (tdesktop main_session.cpp:205-224): the open account's session read its own profile. Its name and userId are
  // taken at once — the accounts list and the next sign-in screen show them — and the saved sign-in follows a second
  // later (writeMapDelayed), so a quick run of changes is one write and an unchanged name is none. A write that fails
  // leaves one line in connection-check.log and nothing else: the next write of this record (a token renewal, the next
  // name, or the next start reading the profile again) carries the name.
  profileSeen(profile: AccountProfile): void {
    const owner = this.owner
    if (!owner?.established || owner.controller.signal.aborted || profile.uid !== owner.record.profile.uid) return
    const saved = owner.record.profile, userId = profile.userId, displayName = profile.displayName || profile.userId
    if (!userId || userId.length > 160 || displayName.length > 512) { recordConnectionStep('profile-save', 'invalid'); return }
    if (saved.userId === userId && saved.displayName === displayName) return
    owner.record = { ...owner.record, profile: { uid: saved.uid, userId, displayName } }
    this.known = { ...owner.record.profile }
    if (this.value.account?.uid === saved.uid) { this.value = { ...this.value, account: { ...owner.record.profile } }; this.changed() }
    if (owner.nameWrite) clearTimeout(owner.nameWrite)
    owner.nameWrite = setTimeout(() => {
      owner.nameWrite = undefined
      this.writeRecord(owner).catch(error => {
        if (this.owner === owner && !owner.controller.signal.aborted) recordConnectionStep('profile-save', `failed ${asAuthFailure(error).code}`)
      })
    }, profileWriteDelayMs)
  }
  private detach(purge = true): CredentialOwner | null {
    const owner = this.owner
    this.owner = null
    if (owner?.nameWrite) clearTimeout(owner.nameWrite)
    if (owner) this.accounts.closed(owner.record.profile.uid, purge)
    owner?.controller.abort()
    owner?.transport.stop()
    return owner
  }
  async creationIdToken(signal: AbortSignal): Promise<string | null> {
    const owner = this.owner
    if (!owner?.established || signal.aborted) return null
    return this.idToken(owner, false)
  }
  // «지금 다시 시도» (tdesktop window_connecting_widget.cpp:473·:640 lng_reconnecting_try_now): the security check
  // again at once, its wait skipped. Passed, the failure line goes and the person signs in with the proof in hand; the
  // way they tried is not repeated for them (a code typed is not sent again behind their back).
  // Whether it passed: only then does the screen ask for the QR code again (a failed one keeps its failure line).
  async retrySecurityCheck(): Promise<boolean> {
    const proof = this.proofSessions
    if (!proof?.retryNow || this.checkingProof || this.closed || this.operation || this.owner?.established) return false
    this.checkingProof = true
    this.changed()
    try {
      await proof.retryNow(AbortSignal.timeout(35000))
      if (this.value.phase === 'error' && (this.failure === 'app-proof' || this.failure === 'app-proof-refused')) {
        this.failure = null
        this.set('signed-out', tr('복구 코드로 기존 계정을 연결하세요.'))
      }
      return true
    } catch (error) {
      const failure = asAuthFailure(error)
      if (failure.code !== 'cancelled' && !this.operation) { this.failure = failure.code; this.set('error', failure.message) }
      return false
    } finally {
      this.checkingProof = false
      this.changed()
    }
  }
  async cancel(): Promise<void> {
    if (this.owner?.established || this.loggingOut) return
    this.operation?.abort()
    await this.operationTask
  }
  async signOut(): Promise<void> {
    if (this.logoutTask) return this.logoutTask
    this.loggingOut = true
    const task = this.performSignOut()
    this.logoutTask = task
    try { await task }
    finally { this.logoutTask = null; this.loggingOut = false }
  }
  private async performSignOut(): Promise<void> {
    try {
      this.operation?.abort()
      await this.operationTask
      const owner = this.detach()
      // Release security pass 12-01 (C ⓒ): an account not open this run has no session to purge on close; its folder goes
      // all the same (registry purgeStored), as tdesktop's logOut resets the account's local storage (main_account.cpp:558).
      if (!owner && this.boundUid) { this.accounts.closed(this.boundUid, true); this.accounts.forgetStored?.(this.boundUid) }
      // A saved account not connected now is signed out of the server too, by the list below (tdesktop's logOut waits
      // for auth.logOut; a key it could not log out goes to the keys to destroy).
      const saved = owner?.record ?? (this.boundUid ? await this.vault.read(this.boundUid).catch(() => null) : null)
      // Persist local sign-out before awaiting the network. Quitting offline
      // must not leave a restorable credential after an explicit sign-out.
      if (this.boundUid) await this.vault.remove(this.boundUid)
      if (!this.closed) this.set(this.api ? 'signed-out' : 'unavailable', tr('이 기기에서 로그아웃했습니다.'))
      let remoteFailed = false, endLater = owner === null || !this.api || this.closed
      if (owner && this.api && !this.closed) {
        // Explicit sign-out attempts the existing server revoke command. The
        // local credential is removed even if that remote operation is offline.
        this.logoutAbort = new AbortController()
        const signal = AbortSignal.any([this.logoutAbort.signal, AbortSignal.timeout(35000)])
        try {
          // A token about to run out is renewed first: an expired one would only be refused as unauthenticated.
          const idToken = owner.tokens.expiresAt > serverNow() + 60000 ? owner.tokens.idToken
            : (await this.api.refresh(owner.record.refreshToken, owner.record.profile.uid, owner.record.authTime, signal)).idToken
          await this.api.signOutSession(idToken, owner.record.sessionId, signal)
        } catch (error) { remoteFailed = true; endLater = endingOutcome(error) === 'later' }
      }
      // Not through: its own credential ends it once it can — written down after the credential left the vault, so the
      // list never meets a saved sign-in of this session (and a sign-in again with this session takes it off).
      if (saved && endLater && this.accounts.endSession) {
        await this.accounts.endSession({ uid: saved.profile.uid, sessionId: saved.sessionId, refreshToken: saved.refreshToken, authTime: saved.authTime }).catch(() => {})
        this.accounts.endSessionsNow?.()
      }
      if (!this.closed && remoteFailed) this.set('signed-out', tr('이 기기에서 로그아웃했습니다. 서버의 로그인 해제는 확인하지 못했습니다.'))
    } catch { if (!this.closed) this.set('error', new AuthenticationFailure('sign-out-left').message) }
    finally { this.logoutAbort = null }
  }
  // The server already deleted the account; only this device's credential is left to forget.
  async forgetDeletedAccount(): Promise<void> {
    this.operation?.abort()
    await this.operationTask
    const owner = this.detach()
    if (!owner && this.boundUid) { this.accounts.closed(this.boundUid, true); this.accounts.forgetStored?.(this.boundUid) }
    try { if (this.boundUid) await this.vault.remove(this.boundUid) } catch { if (!this.closed) this.set('error', new AuthenticationFailure('sign-out-left').message); return }
    if (!this.closed) this.set(this.api ? 'signed-out' : 'unavailable', tr('계정을 삭제했습니다.'))
  }
  suspend(): void {
    if (!this.owner?.established) { this.operation?.abort(); return }
    this.owner.transport.suspend()
  }
  resume(): void { this.owner?.transport.resume() }
  async close(): Promise<void> {
    this.closed = true
    this.operation?.abort()
    this.logoutAbort?.abort()
    this.detach(false)
    await this.operationTask
    await this.logoutTask
    await this.vault.flush()
  }
}

// A5 contract §4: before an account is signed out, which of the server's answers it was (§3-1) — nothing that names
// the account or the session.
function noteSignOut(basis: string): void { recordSignOutBasis(basis) }
// Self-review 4 S1 (review 09:3x): what the sign-in's and the restore's profile read answers. A failure at the read's token
// step is the network for the history (firestore-rpc.ts readAuthorizationFailure), but here it is what it was — a failed
// app check keeps its notice and «지금 다시 시도» (securityCheck) and its proof retries (restore-retry.ts).
export function profileReadFailure(error: unknown): AuthenticationFailure {
  if (error instanceof AuthenticationFailure) return error
  // Self-review 5 R1: a cancel here is the read's own bound running out (morseProfile throws the sign-in's cancel before) —
  // a slow app check past getDocument's 35 s — not the person: the network.
  if (error instanceof ReadFailure && error.reason === 'auth' && error.origin instanceof AuthenticationFailure)
    return error.origin.code === 'cancelled' ? new AuthenticationFailure('network') : error.origin
  return new AuthenticationFailure(error instanceof ReadFailure && error.code === 'network' ? 'network' : 'protocol')
}
