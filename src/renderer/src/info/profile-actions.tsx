// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Bell, BellOff, Ellipsis, MessageCircle, Search, Timer, UserPlus } from 'lucide-react'
import type { DialogSummary } from '../../../shared/model'
import { autoDeleteShort, canChangeAutoDelete } from '../../../shared/chat-auto-delete'
import { tr } from '../../../shared/i18n'
import { setChatFlag } from '../app/chat-flags'
import { controller } from '../app/ui'
import { showChatAutoDeleteBox } from '../boxes/auto-delete-box'
import { chatMuteMenu } from '../dialogs/chat-flag-menu'
import { pointFor, popupMenu, type MenuEntry } from '../ui/popup-menu'

// This account's chat with one person, as the phones find it (iOS ProfileView.directChatId); null before the first message.
export function directDialog(dialogs: readonly DialogSummary[], accountUid: string, uid: string): DialogSummary | null {
  return uid === accountUid ? null : dialogs.find(dialog => dialog.kind === 'direct' && !dialog.service && dialog.participantUids.includes(accountUid) && dialog.participantUids.includes(uid)) ?? null
}

// The room's auto-delete with what it is set to, in «더보기»; who may not change it still reads it there. A secret chat and the notice chat have none.
export function autoDeleteEntry(accountUid: string, dialog: DialogSummary | null): MenuEntry {
  if (!dialog || dialog.service || dialog.kind === 'secret') return null
  return { label: tr('자동 삭제'), value: autoDeleteShort(dialog.autoDeleteSeconds ?? 0), icon: <Timer size={18} />, disabled: !canChangeAutoDelete(dialog, accountUid), onSelect: () => showChatAutoDeleteBox(accountUid, dialog) }
}

function ActionButton({ icon, label, disabled, weak, open, onDown, onPress, onContext }: { icon: ReactNode; label: string; disabled?: boolean; weak?: boolean; open?: boolean; onDown?(): void; onPress(element: HTMLElement): void; onContext?(event: MouseEvent<HTMLElement>): void }) {
  return <button type="button" className={`profile-action${weak ? ' weak' : ''}${open ? ' open' : ''}`} disabled={disabled} title={label} aria-haspopup={open === undefined ? undefined : 'menu'} aria-expanded={open}
    onPointerDown={onDown} onClick={event => onPress(event.currentTarget)} onContextMenu={onContext && (event => { event.preventDefault(); onContext(event) })}>{icon}<span className="ellipsis">{label}</span></button>
}

// #810 (the user, 12-24): what a person or a group is opened for stands in a row under the name, as on the phones (iOS ProfileView · GroupProfileView
// regularGroupActionRow, Android ContactProfileView) and in tdesktop (info_profile_top_bar.cpp:923-1240 setupActions); the rest is behind «더보기», which is
// there only with something in it (:972-993 addMore). Without a chat yet there is nothing to mute or to search.
export function ProfileActions({ accountUid, dialog, chat, invite, more }: { accountUid: string; dialog: DialogSummary | null; chat?: { disabled: boolean; open(): void }; invite?: () => void; more: MenuEntry[] }) {
  const [menu, setMenu] = useState(false), ours = useRef<'more' | 'mute' | null>(null), wasOpen = useRef(false)
  // The menu goes with what it is about: another account, another chat, or the panel closed.
  useEffect(() => () => { if (ours.current) popupMenu.close() }, [accountUid, dialog?.id])
  // What an open «더보기» says follows what is read meanwhile (whether the person is blocked, the picture, the period).
  const says = more.map(entry => entry && entry !== 'separator' ? `${entry.label}\t${entry.value ?? ''}\t${entry.disabled === true}` : '').join('\n')
  useEffect(() => { if (menu && ours.current === 'more') popupMenu.renew(more) }, [says])
  function show(point: { x: number; y: number }, entries: MenuEntry[], which: 'more' | 'mute'): void {
    popupMenu.open(point, entries, { button: which === 'more', onClose: () => { ours.current = null; setMenu(false) } })
    ours.current = which; setMenu(which === 'more')
  }
  const muted = dialog?.muted === true
  return <div className="profile-actions">
    {chat && <ActionButton icon={<MessageCircle size={23} />} label={tr('채팅', [], 'profile')} disabled={chat.disabled} onPress={() => chat.open()} />}
    <ActionButton icon={muted ? <BellOff size={23} /> : <Bell size={23} />} label={muted ? tr('알림 꺼짐') : tr('알림')} weak={muted} disabled={!dialog}
      onPress={() => { if (dialog) void setChatFlag(accountUid, dialog.id, { muted: !muted }) }}
      onContext={event => { if (dialog) show(pointFor(event, event.currentTarget), chatMuteMenu(accountUid, dialog), 'mute') }} />
    <ActionButton icon={<Search size={23} />} label={tr('검색')} disabled={!dialog} onPress={() => { if (dialog) controller.openChatSearch(dialog.id) }} />
    {invite && <ActionButton icon={<UserPlus size={23} />} label={tr('초대')} onPress={invite} />}
    {more.some(Boolean) && <ActionButton icon={<Ellipsis size={23} />} label={tr('더보기')} open={menu}
      // A press on it with its menu open closes it: the menu is gone by the click, as by any press beside it (MenuHost).
      onDown={() => { wasOpen.current = ours.current === 'more' }}
      onPress={element => {
        if (wasOpen.current) { wasOpen.current = false; return }
        const bounds = element.getBoundingClientRect(); show({ x: bounds.right, y: bounds.bottom + 8 }, more, 'more')
      }} />}
  </div>
}
