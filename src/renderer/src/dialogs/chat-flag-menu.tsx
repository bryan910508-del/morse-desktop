// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { Archive, ArchiveRestore, Bell, BellOff, Clock, FolderPlus, Volume2, VolumeX } from 'lucide-react'
import type { DialogSummary } from '../../../shared/model'
import { popupMenu, type MenuEntry } from '../ui/popup-menu'
import { muteForChoices } from '../../../shared/mute-for'
import { setChatFlag } from '../app/chat-flags'
import { showFolderPickerBox } from '../boxes/chat-folder-boxes'
import { tr } from '../../../shared/i18n'

// One rule for the chat's mute, archive and «add to folder» items, read by the list row's menu and the chat header's ⋮
// menu — tdesktop fills both from one Filler: addToggleMuteSubmenu (window_peer_menu.cpp:587; the history menu's first,
// :1937-1938), addToggleArchive (:828; row :1916) and addToggleFolder (:675-701; profile :1981, row :1924). Mute and archive
// are Telegram's «Mute» / «Archive», kept on this device's account; they wait for the chat list, as the row's always did.
// The official notice chat is never archived (B154 §2-4, Telegram DialogsActivity:9786).
// P2 gaps-12 ★2: the profile's «알림» button opens it on the right button too (info_profile_top_bar.cpp:1070-1089 → SetupMuteMenu); muted,
// its last item unmutes, as FillMuteMenu's MuteItem does (menu/menu_mute.cpp:369-373).
export function muteMenu(accountUid: string, dialog: DialogSummary): MenuEntry[] {
  return [
    { label: dialog.soundOff ? tr('알림 소리 켜기') : tr('알림 소리 끄기'), icon: dialog.soundOff ? <Volume2 size={18} /> : <VolumeX size={18} />,
      onSelect: () => { void setChatFlag(accountUid, dialog.id, { silent: !dialog.soundOff }) } },
    'separator',
    ...muteForChoices.map(choice => ({ label: tr('{0} 동안', [choice.label]), icon: <Clock size={18} />,
      onSelect: () => { void setChatFlag(accountUid, dialog.id, { muted: true, muteFor: choice.seconds }) } })),
    dialog.muted
      ? { label: tr('알림 켜기'), icon: <Bell size={18} />, onSelect: () => { void setChatFlag(accountUid, dialog.id, { muted: false }) } }
      : { label: tr('영구'), icon: <BellOff size={18} />, onSelect: () => { void setChatFlag(accountUid, dialog.id, { muted: true }) } }
  ]
}

export function chatFlagMenu(accountUid: string, dialog: DialogSummary, ready: boolean): { mute: MenuEntry; archive: MenuEntry; folder: MenuEntry } {
  return {
    // gaps-3 #10: muted, the item unmutes at once; unmuted, it opens the mute's choices where the menu was — tdesktop's
    // FillMuteMenu (menu/menu_mute.cpp:305-374): the chat's sound off or on, the periods, and for ever. P2 gaps-66 M1
    // (window_peer_menu.cpp:272-274): a chat whose sound is off shows the silent icon.
    mute: { label: dialog.muted ? tr('알림 켜기') : tr('알림 끄기'), icon: dialog.muted ? <Bell size={18} /> : dialog.soundOff ? <VolumeX size={18} /> : <BellOff size={18} />, disabled: !ready,
      onSelect: () => { if (dialog.muted) void setChatFlag(accountUid, dialog.id, { muted: false }); else popupMenu.openAgain(muteMenu(accountUid, dialog)) } },
    archive: dialog.service ? null : { label: dialog.archived ? tr('보관 해제') : tr('보관'), icon: dialog.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />, disabled: !ready,
      onSelect: () => { void setChatFlag(accountUid, dialog.id, { archived: !dialog.archived }) } },
    // backlog #255 (rejoin): a secret chat stays out of the account's server folders.
    folder: { label: tr('폴더에 추가'), icon: <FolderPlus size={18} />, disabled: dialog.kind === 'secret', onSelect: () => showFolderPickerBox(accountUid, dialog.id) }
  }
}
