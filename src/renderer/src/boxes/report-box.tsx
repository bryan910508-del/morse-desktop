import { useRef, useState } from 'react'
import { contentReportCategories, maxReportExtra, reportAlsoBlocksByDefault, userReportCategories, type ReportTarget } from '../../../shared/reports'
import type { BlockTarget } from '../../../shared/account-tools'
import { setBlocked } from '../app/blocked-users'
import { controller } from '../app/ui'
import { hidePost } from '../channels/hide-post'
import { errorText } from '../app/format'
import { Spinner, Switch } from '../ui/controls'
import { Box } from '../ui/layers'
import { discardWritten, showWordsBox, type BoxWords } from '../ui/words-box'
import { sendReport, type ReportProgress } from './report-send'
import { tr } from '../../../shared/i18n'

// iOS UserReportView and ChannelReportView: a reason, an optional description, and for a person the choice to
// block them as well (off unless turned on: Telegram's report does not block, R-62·R-64).
function ReportBox({ accountUid, target, title, block, initialExtra, words, close }: { accountUid: string; target: ReportTarget; title: string; block: BlockTarget | null; initialExtra: string; words: BoxWords; close(): void }) {
  const user = target.type === 'user'
  const [category, setCategory] = useState(''), [extra, setExtra] = useState(initialExtra), [alsoBlock, setAlsoBlock] = useState(reportAlsoBlocksByDefault)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  // Closed while it was on its way: what comes of it is told where the person is by then.
  const done = useRef<ReportProgress>({ reported: false, blocked: false }), left = useRef(false)
  const leave = (): void => { left.current = true; close() }
  // On its way it may be left: what comes of it is told above.
  words.state = !busy && extra !== initialExtra ? 'changed' : 'same'
  words.drop = () => { left.current = true }
  async function submit(): Promise<void> {
    if (!category || busy) return
    setBusy(true); setError('')
    const outcome = await sendReport(done.current, async () => {
      await window.morse.report(accountUid, { target, category, extra })
      // #451 §4: a channel post reported is left out of the first list too.
      if (target.type === 'post' && target.channelId) hidePost(accountUid, target.channelId, target.targetId, true)
    }, user && block && alsoBlock ? () => setBlocked(accountUid, block, true) : null)
    done.current = outcome
    const refused = [outcome.reportError ? errorText(outcome.reportError, tr('신고 실패: 다시 시도해 주세요.')) : '',
      outcome.blockError ? errorText(outcome.blockError, tr('사용자를 차단하지 못했습니다.')) : ''].filter(Boolean).join('\n')
    if (outcome.reported) controller.toast(tr('신고가 접수됐어요'))
    if (!refused) { if (!left.current) close(); return }
    if (left.current) controller.toast(refused, 'error')
    else { setError(refused); setBusy(false) }
  }
  return <Box title={title} width={420} className="settings-list-box" onClose={() => words.leave()} buttons={<>
    <button className="button flat" onClick={leave}>{busy ? tr('닫기') : tr('취소')}</button>
    <button className="button flat danger" disabled={!category || busy} onClick={() => { void submit() }}>{busy ? <><Spinner size={14} />{tr('제출 중...')}</> : tr('신고 제출')}</button>
  </>}>
    <div className="section-label">{user ? tr('어떤 문제가 있나요?') : tr('어떤 점이 문제인가요?')}</div>
    {(user ? userReportCategories : contentReportCategories).map(item => <label key={item.id} className="settings-radio">
      <input type="radio" name="report-category" checked={category === item.id} disabled={busy} onChange={() => setCategory(item.id)} />
      <span>{item.title}{'detail' in item && <small>{(item as { detail: string }).detail}</small>}</span>
    </label>)}
    <label className="field"><span>{tr('추가 설명 (선택)')}</span><textarea rows={3} maxLength={maxReportExtra} value={extra} disabled={busy}
      placeholder={user ? tr('자세한 상황을 알려주시면 처리에 도움돼요.') : tr('상세한 사유를 적어주시면 처리에 도움돼요.')} onChange={event => setExtra(event.target.value)} /></label>
    {user && block && <label className="settings-toggle"><span className="settings-toggle-text"><span>{tr('이 사용자 차단')}</span><small>{tr('신고와 함께 차단해요')}</small></span>
      <Switch label={tr('이 사용자 차단')} checked={alsoBlock} disabled={busy} onChange={setAlsoBlock} /></label>}
    <p className="box-note">{tr('운영자가 24시간 안에 확인합니다.\n허위 신고 시 이용에 제한이 있을 수 있어요.')}</p>
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

// `initialExtra`: 신고 대상을 가리키는 좌표를 미리 적어 둔다. 이제 메시지·댓글·스토리는 그 자체로 신고하므로
// (A10 §3-1) 쓰는 곳은 서버가 방 참여를 확인할 수 없는 메시지(비밀 대화·멤버가 아닌 토론방)뿐이다.
export function showReportBox(accountUid: string, target: ReportTarget, title: string, block: BlockTarget | null = null, initialExtra = ''): void {
  showWordsBox((close, words) => <ReportBox accountUid={accountUid} target={target} title={title} block={block} initialExtra={initialExtra} words={words} close={close} />, discardWritten)
}
