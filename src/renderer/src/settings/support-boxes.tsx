import { useState } from 'react'
import { Bug, ChevronDown, ChevronRight, Lock, Megaphone, MessageCircle, ShieldCheck, UserRoundX, Users } from 'lucide-react'
import { showProblemReportBox } from './problem-report-box'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { Box } from '../ui/layers'
import { Spinner } from '../ui/controls'
import { language, tr } from '../../../shared/i18n'
import { supportDeviceName } from '../../../shared/support-device'
import { useDesktop } from '../app/store'
import { legalPageURL, type LegalPage } from '../../../shared/legal-links'

// Privacy policy v2: Desktop has no secret chats (history-reader.ts reads them as unsupported); where the help talks of
// them, it says they are on the phone apps only.
const secretOnPhones = (): string => tr('비밀 대화는 휴대폰 앱에서만 쓸 수 있어요.')
// iOS SupportCenterView: frequently asked questions, a chat with Morse's support account, and the app's details.
const faq = [
  { q: tr('Morse는 어떤 개인정보를 받나요?'), a: tr('전화번호와 실명을 묻지 않아요. 가입할 때 받는 사용자 ID로 쓰고, 복구 코드로 다른 기기에서 계정을 되찾을 수 있어요. Apple·Google로 로그인할 때 받는 정보는 개인정보처리방침에 적혀 있어요.') },
  { q: tr('비밀 대화는 정말 안전한가요?'), a: tr('비밀 대화는 Curve25519 키 교환 + AES-GCM 256비트로 종단간 암호화돼요. 내 키는 내 기기에만 저장되고, 운영자도 메시지를 읽을 수 없어요. 화면을 녹화하면 대화가 검은 화면으로 가려져요.') + ' ' + secretOnPhones() },
  { q: tr('복구 코드를 잃어버렸어요'), a: tr('휴대폰에 로그인돼 있으면, 휴대폰 앱의 설정 → 개인 계정 및 보안 → 복구 코드에서 저장된 코드를 볼 수 있어요. Apple이나 Google 계정을 연결해 뒀다면, 이 앱의 설정 → 개인 계정 및 보안 → 복구 코드에서 새 코드를 만들 수도 있어요. 모든 기기에서 로그아웃됐고 복구 코드도 연결해 둔 계정도 없으면 계정을 되찾을 수 없어요.') },
  { q: tr('계정 여러 개를 사용하려면?'), a: tr('설정 → 계정 → 계정 추가에서 다른 계정을 연결할 수 있어요. 한 기기에 계정은 두 개까지예요.') + ' ' + tr('설정의 계정 목록에서 계정을 누르면 바로 전환돼요.') },
  { q: tr('메시지가 도착하지 않아요'), a: tr('1) 알림 설정이 켜져 있는지 확인 2) 인터넷 연결 확인 3) 앱을 종료 후 재시작. 그래도 안 되면 설정 → 고객 센터에서 채팅으로 문의해 주세요.') },
  { q: tr('광고나 트래킹은 정말 없나요?'), a: tr('네. 광고 SDK, 행동 분석, 데이터 판매, 제3자 트래킹 모두 없어요. Firebase Analytics도 비활성화했고, 추적 권한도 요청하지 않아요.') },
  { q: tr('신고 처리는 얼마나 걸리나요?'), a: tr('신고는 운영자가 24시간 안에 확인합니다.') }
]
// iOS AppGuideView (MorseFeature): the features Morse is built around, each with its details.
const features = [
  { icon: UserRoundX, title: tr('ID로 가입'), summary: tr('전화번호도, 이메일도 필요 없어요'), detailTitle: tr('전화번호 없이 시작'), detailBody: tr('전화번호와 실명을 묻지 않아요. 사용자 ID는 가입할 때 자동으로 만들어지고, 복구 코드 한 줄로 다른 기기에서 계정을 되찾을 수 있어요.'), bullets: [tr('전화번호 인증 없음'), tr('이메일 인증 없음'), tr('휴대폰 연락처를 읽지 않음'), tr('사용자 ID 임의 생성'), tr('복구 코드로 계정 복구')] },
  { icon: Lock, title: tr('비밀 대화'), summary: tr('내 기기와 상대 기기에서만 열려요'), detailTitle: tr('종단간 암호화'), detailBody: tr('비밀 대화는 종단간 암호화로 보호돼요. 내 키는 내 기기에만 저장되고, 운영자도 메시지를 읽을 수 없어요.') + ' ' + secretOnPhones(), bullets: [tr('Curve25519 키 교환'), tr('AES-GCM 256비트 암호화'), tr('내 키는 내 기기에만'), tr('화면 녹화·미러링 감지 시 내용 가림 (스크린샷 차단은 보장되지 않음)'), tr('화면 녹화 시 검은 오버레이')] },
  { icon: Megaphone, title: tr('채널'), summary: tr('관심사로 연결'), detailTitle: tr('공감대로 모이는 채널'), detailBody: tr('관심사가 같은 사람들과 채널로 연결돼요.'), bullets: [tr('구독 / 게시 / 댓글'), tr('초대 링크로 구독'), tr('구독자 목록은 소유자와 관리자만 볼 수 있어요. 토론방에서는 참여자끼리 이름이 보여요.'), tr('알림 끄기 / 음소거')] },
  { icon: Users, title: tr('멀티 계정'), summary: tr('한 기기에서 여러 계정 전환'), detailTitle: tr('여러 자아, 한 앱에서'), detailBody: tr('공적인 나, 사적인 나 — 상황에 맞게 분리할 수 있어요.') + ' ' + tr('설정의 계정 목록에서 계정을 누르면 바로 전환돼요.'), bullets: [tr('한 기기에 계정 두 개까지'), tr('계정 목록에서 바로 전환'), tr('알림 탭 시 해당 계정으로 전환'), tr('계정마다 대화와 연락처가 따로예요')] },
  { icon: ShieldCheck, title: tr('광고 0, 트래킹 0'), summary: tr('당신의 데이터를 팔지 않아요'), detailTitle: tr('광고도 데이터 판매도 없어요'), detailBody: tr('광고 SDK가 없고, 행동 분석도 하지 않아요. 데이터를 팔지도 않아요.'), bullets: [tr('광고 SDK 없음'), tr('사용자 행동 분석 없음'), tr('데이터 판매 없음'), tr('제3자 트래킹 없음'), tr('Firebase Analytics 비활성화')] }
]

function SupportBox({ accountUid, version, close }: { accountUid: string; version: string; close(): void }) {
  const platform = useDesktop(snapshot => snapshot?.platform ?? 'unsupported')
  const [open, setOpen] = useState<number | null>(null), [busy, setBusy] = useState(false)
  async function chat(): Promise<void> {
    if (busy) return
    setBusy(true)
    try { const chatId = await window.morse.openSupportChat(accountUid); close(); controller.closeAllLayers(); controller.openChat(chatId) }
    catch (reason) { controller.toast(errorText(reason, tr('채팅을 열 수 없어요. 네트워크를 확인하거나 잠시 후 다시 시도해 주세요.')), 'error') }
    finally { setBusy(false) }
  }
  return <Box title={tr('고객 센터')} width={440} className="plain-headings" onClose={close} buttons={<button className="button flat" onClick={close}>{tr('닫기')}</button>}>
    <div className="settings-hero"><strong>{tr('도움이 필요하신가요?')}</strong><span>{tr('자주 묻는 질문을 먼저 확인해 보세요.\n해결되지 않으면 앱 안에서 고객 센터와 채팅으로 문의할 수 있어요.')}</span></div>
    <div className="section-label">{tr('자주 묻는 질문')}</div>
    <div className="faq-list">{faq.map((item, index) => <div key={index} className="faq-item">
      <button type="button" className="faq-question" aria-expanded={open === index} onClick={() => setOpen(open === index ? null : index)}><span>{item.q}</span>{open === index ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</button>
      {open === index && <p className="faq-answer">{item.a}</p>}
    </div>)}</div>
    <div className="section-label">{tr('문의하기')}</div>
    <button type="button" className="support-chat" disabled={busy} onClick={() => { void chat() }}>
      <span className="shared-media-icon">{busy ? <Spinner size={18} /> : <MessageCircle size={20} />}</span>
      <span className="shared-media-text"><strong>{tr('채팅으로 문의하기')}</strong><small>{tr('버그·기능 제안도 같은 대화에 남겨 주세요. 이메일 주소는 표시되지 않아요.')}</small></span>
    </button>
    {/* F-ST-004 B (contract §7-1 1): right under the chat, as tdesktop keeps «Ask a Question» in its help group
        (settings/sections/settings_main.cpp:581-612). */}
    <button type="button" className="support-chat" onClick={() => { close(); showProblemReportBox(accountUid) }}>
      <span className="shared-media-icon"><Bug size={20} /></span>
      <span className="shared-media-text"><strong>{tr('문제 보고')}</strong><small>{tr('앱이 멈추거나 닫힌 기록을 고객 센터에 보내요')}</small></span>
    </button>
    <div className="section-label">{tr('앱 정보')}</div>
    <div className="support-info"><span>{tr('버전')}</span><span>{version}</span></div>
    <div className="support-info"><span>{tr('기기')}</span><span>{supportDeviceName(platform)}</span></div>
    <p className="box-note">{tr('신고는 운영자가 24시간 안에 확인합니다.')}</p>
  </Box>
}

function GuideBox({ close }: { close(): void }) {
  const [detail, setDetail] = useState<number | null>(null)
  const feature = detail === null ? null : features[detail]!
  return <Box title={feature ? feature.title : tr('기능 소개')} width={440} onClose={close} buttons={<>
    {feature && <button className="button flat" onClick={() => setDetail(null)}>{tr('뒤로')}</button>}
    <button className="button flat" onClick={close}>{tr('닫기')}</button>
  </>}>
    {feature ? <>
      <div className="settings-hero"><feature.icon size={36} /><strong>{feature.detailTitle}</strong><span>{feature.detailBody}</span></div>
      <ul className="guide-bullets">{feature.bullets.map(item => <li key={item}>{item}</li>)}</ul>
    </> : <>
      <div className="settings-hero"><strong>{tr('Morse의 모든 기능')}</strong><span>{tr('전화번호 없이도\n편하게 대화할 수 있어요')}</span></div>
      {features.map((item, index) => <button key={item.title} type="button" className="support-chat" onClick={() => setDetail(index)}>
        <span className="shared-media-icon"><item.icon size={20} /></span>
        <span className="shared-media-text"><strong>{item.title}</strong><small>{item.summary}</small></span>
        <ChevronRight size={16} className="guide-chevron" />
      </button>)}
    </>}
  </Box>
}

export function showSupportBox(accountUid: string, version: string): void {
  controller.showLayer(close => <SupportBox accountUid={accountUid} version={version} close={close} />)
}
export function showGuideBox(): void {
  controller.showLayer(close => <GuideBox close={close} />)
}
// SettingsView.openPolicyURL: the hosted page in the app's language (shared/legal-links.ts).
export function openPolicy(page: LegalPage): void {
  void window.morse.openMessageLink(legalPageURL(page, language())).catch(reason => controller.toast(errorText(reason, tr('페이지를 열지 못했습니다.')), 'error'))
}
