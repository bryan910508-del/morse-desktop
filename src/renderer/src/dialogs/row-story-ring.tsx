// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useEffect, useId, useSyncExternalStore, type ReactNode } from 'react'
import type { DialogSummary } from '../../../shared/model'
import type { StoryBarEntry } from '../../../shared/story-bar'
import { storyRingArcs } from '../../../shared/story-ring'
import type { StoryBar } from '../stories/stories-row'
import { showStoryViewer } from '../stories/story-viewer'
import { tr } from '../../../shared/i18n'

// gaps-3 #9: the chat list's rows read the stories row's one answer (useStoryBar: the shown and the hidden people), so a
// row asks nothing of its own; tdesktop's rows read the peer's story state the same way (PeerData::hasActiveStories). The
// list leaves the answer here (useRowStories) and each row's picture reads it.
export interface RowStoryMap { accountUid: string; byPeer: Map<string, StoryBarEntry> }
export function rowStoryMap(accountUid: string, bar: StoryBar): RowStoryMap {
  return { accountUid, byPeer: new Map([...bar.shown, ...bar.hidden].filter(entry => entry.count > 0).map(entry => [entry.uid, entry])) }
}
let shown: RowStoryMap | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useRowStories(accountUid: string, bar: StoryBar): void {
  useEffect(() => {
    shown = rowStoryMap(accountUid, bar)
    for (const listener of [...listeners]) listener()
  }, [accountUid, bar])
}

function rowStoryPeer(dialog: DialogSummary, self: string): string | null {
  if (dialog.kind !== 'direct' || dialog.service) return null
  return dialog.participantUids.find(uid => uid !== self) ?? null
}

// tdesktop dialogs_row.cpp:520-577: the picture drawn smaller inside its ring; a press on it opens the person's stories
// rather than the chat (dialogs_widget.cpp:1057-1062). A 1:1 only — a secret chat keeps its picture hidden, a group has no
// stories, the official notice chat none.
export function RowStoryPhoto({ dialog, children }: { dialog: DialogSummary; children: ReactNode }) {
  const stories = useSyncExternalStore(subscribe, () => shown)
  const gradient = useId()
  const peer = stories ? rowStoryPeer(dialog, stories.accountUid) : null
  const entry = peer && stories ? stories.byPeer.get(peer) ?? null : null
  if (!entry || !peer || !stories) return <>{children}</>
  return <span className="row-story" role="button" tabIndex={-1} aria-label={tr('{0} 스토리{1}', [dialog.title, entry.unseen ? tr(', 새 스토리 있음') : ''])}
    onClick={event => { event.stopPropagation(); showStoryViewer(stories.accountUid, [peer], 0) }}>
    <RowStoryRing entry={entry} gradient={gradient} />
    <span className="row-story-photo">{children}</span>
  </span>
}

const size = 46, center = size / 2, radius = center - 1.5
const point = (degrees: number): string => {
  const angle = (degrees * Math.PI) / 180
  return `${(center - radius * Math.sin(angle)).toFixed(3)} ${(center - radius * Math.cos(angle)).toFixed(3)}`
}
function RowStoryRing({ entry, gradient }: { entry: StoryBarEntry; gradient: string }) {
  const arcs = storyRingArcs(entry.count, entry.unseen)
  return <svg className="row-story-ring" viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden>
    <defs><linearGradient id={gradient} x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="var(--accent)" /><stop offset="1" stopColor="#6985C1" /></linearGradient></defs>
    {arcs.map((arc, index) => {
      const stroke = arc.unseen ? `url(#${gradient})` : 'var(--icon-muted)', width = arc.unseen ? 2 : 1.2
      if (arc.to - arc.from >= 360) return <circle key={index} cx={center} cy={center} r={radius} fill="none" stroke={stroke} strokeWidth={width} />
      // Counter-clockwise from `from` to `to`: SVG's sweep 0.
      const large = arc.to - arc.from > 180 ? 1 : 0
      return <path key={index} d={`M ${point(arc.from)} A ${radius} ${radius} 0 ${large} 0 ${point(arc.to)}`} fill="none" stroke={stroke} strokeWidth={width} strokeLinecap="round" />
    })}
  </svg>
}
