// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useEffect, useMemo, useRef, useState } from 'react'
import { groupOnlineCount, groupOnlinePeers, memberSortDelayMs, presenceChangeIn, presenceText, sortMembersByPresence, type PresenceText } from '../../../shared/presence'
import { useDesktop } from './store'

// A person's last seen line, redrawn when its wording changes ("방금 전" → "1분 전" → …).
// full: a profile's form (tdesktop OnlineTextFull — a date with its time, no «N minutes ago»).
export function usePresence(uid: string | null | undefined, full = false): PresenceText | null {
  const value = useDesktop(snapshot => uid ? snapshot?.presence?.[uid] ?? null : null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!value) return
    const wait = presenceChangeIn(value, Date.now())
    if (wait === null) return
    const timer = setTimeout(() => setNow(Date.now()), wait)
    return () => clearTimeout(timer)
  }, [value, now])
  return value ? presenceText(value, Math.max(now, Date.now()), full) : null
}

// #74 ②: how many of a group are online — its other members whose hidden copy says «online», and this viewer with them;
// 0 above the watch cap (shared/presence.ts groupOnlinePeers). Main watches the open group's members (session
// showChatPresence), so the number is the open group's — and 0 when they do not all fit beside the other watches
// (1-21 release review ⑦, main accounts/presence.ts presenceTargets), the header then saying the members alone.
// `excluded`: a discussion's owner, drawn as the channel (shared/presence.ts discussionOwner, #74 ②4-1).
export function useGroupOnline(accountUid: string, participantUids: readonly string[], excluded = ''): number {
  const peers = useMemo(() => groupOnlinePeers(participantUids, accountUid, excluded), [participantUids, accountUid, excluded])
  return useDesktop(snapshot => snapshot?.groupOnlineCounted ? groupOnlineCount(peers, snapshot.presence) : 0)
}

// #74 ①: a group's member rows, online first (shared/presence.ts sortMembersByPresence) — at once when the members change,
// a second after a status does (tdesktop sortDelayed: one pending sort, not pushed back by further changes).
const noMembers: never[] = []
export function useMembersByPresence<T extends { uid: string }>(accountUid: string, members: readonly T[] | null, excluded = ''): T[] {
  const list = members ?? noMembers
  const presence = useDesktop(snapshot => snapshot?.presence ?? null)
  const wanted = useMemo(() => sortMembersByPresence(list, accountUid, presence, Math.floor(Date.now() / 1000), excluded).map(member => member.uid).join('\n'), [list, accountUid, presence, excluded])
  const setKey = useMemo(() => list.map(member => member.uid).sort().join('\n'), [list])
  const [shownKey, setShownKey] = useState(setKey), [shown, setShown] = useState(wanted)
  const latest = useRef(wanted), timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  latest.current = wanted
  useEffect(() => {
    if (shownKey !== setKey) { if (timer.current) clearTimeout(timer.current); timer.current = null; setShownKey(setKey); setShown(wanted); return }
    if (shown === wanted || timer.current) return
    timer.current = setTimeout(() => { timer.current = null; setShown(latest.current) }, memberSortDelayMs)
  }, [setKey, shownKey, wanted, shown])
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const order = shownKey === setKey ? shown : wanted
  return useMemo(() => {
    const byUid = new Map(list.map(member => [member.uid, member]))
    return order ? order.split('\n').flatMap(uid => byUid.get(uid) ?? []) : []
  }, [order, list])
}
