import { useDesktop } from '../app/store'
import { sendsOnEnter } from '../../../shared/shortcuts'
import { draftTextLimit } from '../../../shared/validation'
import { tr } from '../../../shared/i18n'

// #355 (tdesktop window_peer_menu.cpp:3576-3583 · :3756-3772 @be80088b6, share_box.cpp:2184-2191): in the box of several, once a chat is chosen, a field for
// the person's own words; they go to every chat chosen as a message of theirs, before what is forwarded. Enter follows «Enter로 보내기».
export function ShareComment({ value, disabled, change, send }: { value: string; disabled: boolean; change(value: string): void; send(): void }) {
  const platform = useDesktop(snapshot => snapshot?.platform ?? 'unsupported'), enterToSend = useDesktop(snapshot => snapshot?.preferences.enterToSend ?? true)
  return <label className="field share-comment"><textarea rows={1} maxLength={draftTextLimit} value={value} disabled={disabled} placeholder={tr('코멘트')} aria-label={tr('코멘트')}
    onChange={event => change(event.target.value)} onKeyDown={event => { if (sendsOnEnter(event.nativeEvent, platform, enterToSend)) { event.preventDefault(); if (!event.repeat) send() } }} /></label>
}
