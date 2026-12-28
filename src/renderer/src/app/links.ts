import { classifyLink, suspiciousLink } from '../../../shared/text-links'
import { showChannelDiscoveryBox } from '../channels/channel-discovery-box'
import { showInviteBox } from '../boxes/invite-box'
import { showGroupInviteJoinBox } from '../boxes/group-invite-box'
import { confirmBox, informBox } from '../ui/layers'
import { showSettingsBox } from '../settings/settings-box'
import { errorText } from './format'
import { controller, ui } from './ui'
import { desktop } from './store'
import { showStickerPackSheetById } from '../history/sticker-pack-sheet'
import type { StickerSheetTarget } from '../history/sticker-sheet-target'
import { tr } from '../../../shared/i18n'

// A link pressed in a message or a story. Morse's own addresses open inside the app like the iOS router (an invite, a
// channel preview, a profile); anything else goes to the browser, and a lookalike domain is confirmed first as Telegram does.
// place: where the link was pressed when that is a room of its own (an inquiry room's StickerSheetPlace). skipConfirmation: P2 gaps-22
// #2, pressed with Cmd/Ctrl held — tdesktop's HiddenUrlClickHandler skips its box then (click_handler_types.cpp:436); main's
// check of what may open outside (openMessageLink) stays.
export async function openLink(accountUid: string, url: string, place: StickerSheetTarget | null = null, skipConfirmation = false): Promise<void> {
  const target = classifyLink(url)
  if (target.kind === 'invite') return showInviteBox(accountUid, target.url)
  // #118: a group's invite link shows the group first, then joins (group-invite-box.tsx).
  if (target.kind === 'groupInvite') return showGroupInviteJoinBox(accountUid, target.token)
  if (target.kind === 'channel') return showChannelDiscoveryBox(accountUid, target.url)
  if (target.kind === 'profile') return openProfileLink(accountUid, target.morseId)
  // Review 11-23 11:24: a sticker pack's sheet, sending where the link was pressed, as tdesktop's set box sends into its
  // window's peer: an inquiry room (11:4x O-a, B246), else the chat on screen; with neither it sends nowhere.
  if (target.kind === 'stickerSet') return showStickerPackSheetById(accountUid, target.setId, place ?? (ui().chatId ? { kind: 'chat', chatId: ui().chatId! } : null))
  if (suspiciousLink(url) && !skipConfirmation && !await confirmBox({ title: tr('링크 열기'), text: tr('이 링크를 열까요?\n{0}', [encodedForDisplay(url)]), confirm: tr('열기') })) return
  try { await window.morse.openMessageLink(url) }
  catch (reason) { controller.toast(errorText(reason, tr('링크를 열지 못했습니다.')), 'error') }
}

// N-49 (iOS openProfileLink, tdesktop resolveUsername → showPeerInfo): the person's profile beside what is open, this
// account's own ID its profile settings, and an ID nobody has (or a private account) says so (MakeInformBox). One
// lookup at a time for the same ID, however often the link is pressed.
let resolving: string | null = null
async function openProfileLink(accountUid: string, morseId: string): Promise<void> {
  // P2 gaps-80 I2 (tdesktop local_url_handlers.cpp:2143): one's own ID is oneself before any lookup — in «비공개 모드» the server
  // answers it as nobody.
  const own = desktop.value?.accounts.find(account => account.uid === accountUid)?.userId
  if (own && own.toLowerCase() === morseId.toLowerCase()) { showSettingsBox(accountUid, 'profile'); return }
  if (resolving === morseId) return
  resolving = morseId
  try {
    const found = await window.morse.resolveProfileLink(accountUid, morseId)
    if (!found) informBox({ text: tr("'{0}' 사용자를 찾을 수 없어요", [morseId]) })
    else if (found.uid === accountUid) showSettingsBox(accountUid, 'profile')
    else controller.openPersonInfo(found.uid, found.displayName, morseId)
  } catch (reason) { controller.toast(errorText(reason, tr('프로필을 열지 못했습니다.')), 'error') }
  finally { if (resolving === morseId) resolving = null }
}

// UrlClickHandler::ShowEncoded: the confirmation shows the punycode form, so the imitation is visible.
function encodedForDisplay(url: string): string {
  try { return new URL(url).href } catch { return url }
}
