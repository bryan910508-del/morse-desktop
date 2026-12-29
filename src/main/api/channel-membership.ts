import { randomInt } from 'node:crypto'
import { channelInviteLetters, channelInviteURL } from '../../shared/channel-share'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { boolField, documents, numberField, stringField, timestamp } from '../network/firestore-values'
import { callChannelMembership, ChannelMembershipFailure } from '../network/channel-membership-api'
import { featureAccessPath, featureOn } from './feature-switch'
import type { ChannelStanding } from '../../shared/channel-membership-info'
import { tr } from '../../shared/i18n'

// Api::JoinChannel / LeaveChannel: one server call per user action. An unknown
// outcome is settled by reading the caller's own subscription documents; the
// request is never sent again automatically.
export class ChannelMembershipApi {
  private closed = false

  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: () => void,
    private readonly reader: () => Pick<FirestoreReader, 'getDocument' | 'createChannelInvite' | 'close'> = () => new FirestoreReader(auth)) {}

  private start(): void {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    this.allowed()
  }
  // #840: what became of a joining, a leaving or a deletion whose answer never came, for the window to look again (channel-outcome.ts).
  // To change with firestore.rules A8 step 3 (review 12-24 17:29): once a private channel's document is closed to those outside it, this read is
  // refused for one that was left, and it would say null for good — read users/{me}/subscriptions/{channel} first then.
  async standing(channelId: string): Promise<ChannelStanding | null> {
    this.start()
    const reader = this.reader()
    try { if (!await reader.getDocument(`${documents}/channels/${channelId}`, this.auth.signal)) return 'gone' } catch { return null } finally { reader.close() }
    return this.observe(channelId)
  }
  private async observe(channelId: string): Promise<'joined' | 'pending' | 'none' | null> {
    const reader = this.reader()
    try {
      if (await reader.getDocument(`${documents}/users/${this.uid}/subscriptions/${channelId}`, this.auth.signal)) return 'joined'
      const request = await reader.getDocument(`${documents}/channels/${channelId}/joinRequests/${this.uid}`, this.auth.signal)
      return request && stringField(request.fields, 'status', 32) === 'pending' ? 'pending' : 'none'
    } catch { return null }
    finally { reader.close() }
  }

  // #494: the invitation as its document says, read before it is used (iOS ChannelService.joinViaInvite does): the server
  // joins the channel the code names, so one of another channel must not go. Whether it is over decides only the words of a
  // refusal — the server answers a ban and an old link alike — and someone subscribed already is let in with either.
  private async invitation(channelId: string, code: string): Promise<{ state: 'open' | 'over' | 'other'; asks: boolean }> {
    const reader = this.reader()
    try {
      const doc = await reader.getDocument(`${documents}/channelInvites/${code}`, this.auth.signal, this.allowed)
      if (!doc) return { state: 'over', asks: false }
      if (stringField(doc.fields, 'channelId', 160) !== channelId) return { state: 'other', asks: false }
      const until = doc.fields.expiresAt?.timestampValue, uses = numberField(doc.fields, 'maxUses')
      // #490: one that asks the owner has no use limit (the server's inviteHolds).
      const asks = boolField(doc.fields, 'requiresApproval')
      return { asks, state: !boolField(doc.fields, 'isActive') || (until !== undefined && timestamp(until, '').seconds * 1000 <= Date.now()) || (!asks && uses > 0 && numberField(doc.fields, 'usedCount') >= uses) ? 'over' : 'open' }
    } finally { reader.close() }
  }
  // #519: whether this link's button says «구독 요청» (tdesktop: chatInvite's request_needed). `told` is the server's requestNeeded for it: a link
  // made before the channel's way changed follows the channel, which its own document does not say (#1215 §5). Without that answer the
  // document is read. The switch off, or anything unread: no.
  async asksApproval(channelId: string, code: string, told: boolean | null = null): Promise<boolean> {
    this.start()
    const reader = this.reader()
    try {
      const [on, invitation] = await Promise.all([this.approvalOn(reader), told === null ? this.invitation(channelId, code) : { asks: told }])
      return on && invitation.asks
    } catch { return false }
    finally { reader.close() }
  }
  // The switch itself not read throws: «not known» is not «off» (#1215).
  private async approvalOn(reader: Pick<FirestoreReader, 'getDocument'>): Promise<boolean> {
    const [config, access] = await Promise.all([
      reader.getDocument(`${documents}/app_config/channel_invite_approval`, this.auth.signal),
      reader.getDocument(`${documents}/${featureAccessPath(this.uid)}`, this.auth.signal).catch(() => null)])
    return featureOn('channel_invite_approval', config, access)
  }
  // #1214: whether the owner of a private channel may have a link ask first (iOS MorseChannelInviteApproval.isOffered).
  async offersApproval(): Promise<boolean> {
    this.start()
    const reader = this.reader()
    try { return await this.approvalOn(reader) } catch { throw new Error(tr('초대 링크를 만들지 못했습니다.')) } finally { reader.close() }
  }
  // A new link each time, as on the phones. It is given out only once the server has it: whoever it is sent to presses it at once. One that
  // is to ask, while asking is not on (any more), is not made: it would let people in without the owner.
  async makeInvite(channelId: string, asksOwner: boolean): Promise<string> {
    this.start()
    const code = Array.from({ length: 6 }, () => channelInviteLetters[randomInt(channelInviteLetters.length)]).join(''), reader = this.reader()
    try {
      if (asksOwner && !await this.approvalOn(reader)) throw new Error('approval off')
      this.start(); await reader.createChannelInvite(this.uid, channelId, code, asksOwner, this.auth.signal)
      return channelInviteURL(channelId, code)
    } catch { throw new Error(tr('초대 링크를 만들지 못했습니다.')) }
    finally { reader.close() }
  }

  async join(channelId: string, inviteCode?: string, told: boolean | null = null): Promise<'joined' | 'joined-discussion-full' | 'pending' | 'unconfirmed'> {
    this.start()
    const gone = (): Error => new Error(tr('초대 링크를 열지 못했습니다. 링크를 다시 확인해 주세요.'))
    let invitation: { state: 'open' | 'over' | 'other'; asks: boolean } | null = null
    if (inviteCode) {
      try { invitation = await this.invitation(channelId, inviteCode) } catch { throw new Error(tr('채널을 구독하지 못했습니다.')) }
      if (invitation.state === 'other') throw gone()
      this.start()
    }
    try {
      const result = await callChannelMembership(this.auth, 'joinMorseChannel', channelId, this.auth.signal, this.allowed, inviteCode)
      return result === 'pending' || result === 'joined-discussion-full' ? result : 'joined'
    }
    catch (error) {
      if (error instanceof ChannelMembershipFailure && !error.sent) throw new Error(tr('채널을 구독하지 못했어요. 연결을 확인하고 다시 시도해 주세요.'))
      if (error instanceof ChannelMembershipFailure && error.often) throw new Error(tr('요청이 많습니다. 잠시 후 다시 시도해 주세요.'))
      if (error instanceof ChannelMembershipFailure && ['INVITE_EXPIRED', 'INVITE_INVALID'].includes(error.reason)) throw new Error(tr('이 초대 링크는 더 이상 쓸 수 없어요. 채널 소유자에게 새 링크를 받아 주세요.'))
      if (!(error instanceof ChannelMembershipFailure) || !error.uncertain) throw invitation?.state === 'over' ? gone() : new Error(tr('채널을 구독할 수 없습니다. 채널이 없어졌거나 구독이 제한되었습니다.'))
      const state = await this.observe(channelId)
      // With an invitation that lets one in at once, a request seen waiting is one sent before it: whether this join went in is not
      // known. One that asks the owner makes just such a request (#519).
      return state === 'joined' || (state === 'pending' && (!inviteCode || (told ?? invitation?.asks))) ? state : 'unconfirmed'
    }
  }

  async leave(channelId: string): Promise<'done' | 'gone' | 'unconfirmed'> {
    this.start()
    try { await callChannelMembership(this.auth, 'leaveMorseChannel', channelId, this.auth.signal, this.allowed); return 'done' }
    catch (error) {
      // #839: no such channel, so there is nothing to leave (one left already is answered as left).
      if (error instanceof ChannelMembershipFailure && error.missing) return 'gone'
      if (!(error instanceof ChannelMembershipFailure) || !error.uncertain) throw new Error(error instanceof ChannelMembershipFailure && error.sent
        ? tr('구독을 취소하지 못했습니다. 잠시 후 다시 시도해 주세요.') : tr('구독을 취소하지 못했습니다. 연결을 확인해 주세요.'))
      const state = await this.observe(channelId)
      if (state === 'joined') throw new Error(tr('구독을 취소하지 못했습니다. 잠시 후 다시 시도해 주세요.'))
      return state === null ? 'unconfirmed' : 'done'
    }
  }

  close(): void { this.closed = true }
}
