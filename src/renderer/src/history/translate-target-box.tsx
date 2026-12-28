// Backlog #119: the room's «번역 언어» — tdesktop's ChooseTranslateToBox from the translate bar's «Translate to …»
// (history_view_translate_bar.cpp:441-456), TA's and TI's choice of another language. The app's language first (the
// default), then the languages this route translates into by their names in the app's language (review 11-29 23:4x,
// contract §2-3: on the Mac's own route only what Apple translates here; one still to download says so, and choosing it
// asks to download it in System Settings, as iOS asks (B259)).
import { Check } from 'lucide-react'
import { language, tr } from '../../../shared/i18n'
import { translateTargetName, type TranslateLanguage } from '../../../shared/translate-target'
import { roomTarget, setRoomTarget, useTranslateLanguages } from '../app/translate-target'
import { controller } from '../app/ui'
import { Spinner } from '../ui/controls'
import { Box, confirmBox } from '../ui/layers'

function TranslateTargetBox({ accountUid, room, close }: { accountUid: string; room: string; close(): void }) {
  const app = language(), current = roomTarget(accountUid, room), offered = useTranslateLanguages(accountUid)
  const collator = new Intl.Collator(app)
  const others = (offered ?? []).filter(item => item.code !== app).map(item => ({ ...item, name: translateTargetName(item.code, app) })).sort((a, b) => collator.compare(a.name, b.name))
  async function choose(item: TranslateLanguage | null): Promise<void> {
    setRoomTarget(accountUid, room, item?.code ?? app); close()
    if (item?.state === 'download' && await confirmBox({ title: translateTargetName(item.code, app), text: tr('이 언어로 번역하려면 이 Mac에 번역 언어를 내려받아야 해요. 시스템 설정을 열까요?'), confirm: tr('설정 열기') }))
      void window.morse.openTranslationSettings().catch(() => {})
  }
  const row = (key: string, name: string, item: TranslateLanguage | null) => <button key={key} type="button" className="translate-target-row" aria-pressed={key === current} onClick={() => { void choose(item) }}>
    <span className="ellipsis">{name}</span>{item?.state === 'download' && <small>{tr('내려받기 필요')}</small>}{key === current && <Check size={18} />}</button>
  return <Box title={tr('번역 언어')} width={360} onClose={close} className="translate-target-box">
    <p className="box-note">{tr('이 대화의 메시지를 고른 언어로 번역해요. 고른 언어는 이 기기에만 저장돼요.')}</p>
    {offered === null ? <Spinner size={20} /> : <div className="translate-target-list">
      {row(app, tr('{0} · 앱 언어 (기본)', [translateTargetName(app, app)]), null)}
      {others.map(item => row(item.code, item.name, item))}
    </div>}
  </Box>
}

export function showTranslateTargetBox(accountUid: string, room: string): void {
  controller.showLayer(close => <TranslateTargetBox accountUid={accountUid} room={room} close={close} />)
}
