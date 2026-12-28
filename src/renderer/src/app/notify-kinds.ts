import type { NotifyKinds } from '../../../shared/notify-kinds'

// The account's personal · group · channel switches as it last said (session.ts kindsKnown): the profile is empty while it is read again, and this device's
// own values, which are from before the switches were the account's, are not what they are.
const said = new Map<string, NotifyKinds>()
export function lastKinds(accountUid: string, now: NotifyKinds | null | undefined): NotifyKinds | null {
  if (now) said.set(accountUid, now)
  return now ?? said.get(accountUid) ?? null
}
