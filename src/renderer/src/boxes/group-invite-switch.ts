import { useEffect, useState } from 'react'

// #903: whether a group's owner sees the places its invite links are made and sent from (app_config/group_invite_links or the account's own
// switch). Not read is not on: a link nobody can open is worse than a row that comes a moment later.
export function groupInviteLinksOn(accountUid: string): Promise<boolean> { return window.morse.groupInviteLinksOn(accountUid).catch(() => false) }
export function useGroupInviteLinks(accountUid: string, wanted: boolean): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (!wanted) { setOn(false); return }
    let alive = true
    void groupInviteLinksOn(accountUid).then(next => { if (alive) setOn(next) })
    return () => { alive = false }
  }, [accountUid, wanted])
  return on
}
