import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import { emptyPollDraft, grownOptions, maxPollOptionLength, maxPollOptions, maxPollQuestionWritten, pollDraftProblems, writtenPoll, type PollDraft, type PollOptionRow, type PollSettings } from '../../../shared/poll-draft'
import type { ReplyBinding } from '../../../shared/reply-draft'
import { composingKey } from '../../../shared/shortcuts'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { unsentBox, type UnsentBox } from '../app/unsent-boxes'
import { Box, confirmBox } from '../ui/layers'
import { RoundCheck, Switch, TextField } from '../ui/controls'
import { showWordsBox, type BoxWords } from '../ui/words-box'
import { tr } from '../../../shared/i18n'

// #1191 (contracts/1191-polls-on.md; the phones' MorsePollComposerView.swift · ChatPollComposer.kt, the same fields and words): a question, answers that
// grow as the last one is filled, and five settings. What is missing is said when «보내기» is pressed, and the box goes only once the poll is in the queue.
const missing = (draft: PollDraft): string => {
  const [problem] = pollDraftProblems(draft)
  return problem === 'question-missing' || problem === 'question-long' ? tr('질문을 입력하세요') : problem === 'options-duplicate' ? tr('같은 선택지가 두 번 있어요')
    : problem === 'quiz-answer-missing' ? tr('정답을 고르세요') : problem ? tr('선택지를 두 개 이상 입력하세요') : ''
}
export interface UnsentPoll { question: string; rows: PollOptionRow[]; settings: PollSettings; correct: string | null }
function PollBox({ always, send, unsent, words, close }: { always: boolean; send(poll: PollDraft): Promise<unknown>; unsent?: UnsentBox<UnsentPoll>; words: BoxWords; close(): void }) {
  const [before] = useState(() => unsent?.value ?? null)
  const [question, setQuestion] = useState(before?.question ?? '')
  const [rows, setRows] = useState<PollOptionRow[]>(() => before?.rows ?? grownOptions([]))
  const [settings, setSettings] = useState<PollSettings>(() => before?.settings ?? ({ ...emptyPollDraft, ...(always ? { shuffleOptions: true } : {}) }))
  const [correct, setCorrect] = useState<string | null>(before?.correct ?? null)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const fields = useRef(new Map<string, HTMLInputElement>()), next = useRef<string | null>(null)
  const poll = writtenPoll(question, rows, correct, { ...settings, ...(always ? { anonymous: true } : {}) }), left = maxPollOptions - poll.options.length
  const written = Boolean(question.trim()) || poll.options.length > 0
  words.state = busy ? 'busy' : written ? 'changed' : 'same'
  // Closed by anything but the person's own answer, it is there again in this room (unsent-boxes.ts).
  useEffect(() => unsent?.keep(written ? { question, rows, settings, correct } : null), [question, rows, settings, correct])
  const done = words.drop = (): void => unsent?.keep(null)
  useEffect(() => { const id = next.current; if (id) { next.current = null; fields.current.get(id)?.focus() } })
  const set = (value: Partial<PollSettings>): void => { setSettings(current => ({ ...current, ...value })); setError('') }
  const write = (id: string, text: string): void => { setRows(current => grownOptions(current.map(row => row.id === id ? { ...row, text } : row))); setError('') }
  const remove = (id: string): void => {
    const at = rows.findIndex(row => row.id === id), beside = rows[at - 1] ?? rows[at + 1]
    if (id === correct) setCorrect(null)
    next.current = beside?.id ?? null
    setRows(grownOptions(rows.filter(row => row.id !== id))); setError('')
  }
  const key = (event: KeyboardEvent<HTMLInputElement>, at: number): void => {
    if (composingKey(event.nativeEvent)) return
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) { event.preventDefault(); const after = rows[at + 1]; if (after) fields.current.get(after.id)?.focus() }
    else if (event.key === 'Backspace' && !rows[at]!.text && at > 0 && rows.length > 2) { event.preventDefault(); remove(rows[at]!.id) }
  }
  const submit = async (): Promise<void> => {
    const problem = missing(poll)
    if (problem) { setError(problem); return }
    setBusy(true)
    try { await send(poll); done(); close() } catch (reason) { setError(errorText(reason, tr('투표를 보내지 못했어요.'))); setBusy(false) }
  }
  const row = (label: string, detail: string, checked: boolean, change: (value: boolean) => void, disabled = false) => <label className={`settings-toggle${disabled ? ' off' : ''}`}>
    <span className="settings-toggle-text"><span>{label}</span><small>{detail}</small></span>
    <Switch label={label} checked={checked} disabled={disabled || busy} onChange={change} /></label>
  return <Box title={settings.quiz ? tr('새 퀴즈') : tr('새 투표')} width={420} className="poll-box" onClose={() => words.leave()} buttons={<>
    <button className="button flat" disabled={busy} onClick={() => { done(); close() }}>{tr('취소')}</button>
    <button className={`button flat${missing(poll) ? ' faint' : ''}`} disabled={busy} onClick={() => { void submit() }}>{tr('보내기')}</button>
  </>}>
    <TextField label={tr('질문')} value={question} maxLength={maxPollQuestionWritten} placeholder={tr('질문을 입력하세요')} multiline rows={2} autoFocus disabled={busy} onChange={value => { setQuestion(value); setError('') }} />
    <div className="poll-box-options" role="group" aria-label={tr('선택지')}>
      <span className="poll-box-label">{tr('선택지')}</span>
      {rows.map((option, at) => { const last = at === rows.length - 1 && !option.text
        return <div key={option.id} className="poll-box-option">
          {settings.quiz && <button type="button" role="radio" className="poll-box-correct" aria-checked={option.id === correct} aria-label={tr('정답 정하기')} disabled={busy || !option.text.trim()} onClick={() => { setCorrect(option.id === correct ? null : option.id); setError('') }}><RoundCheck checked={option.id === correct} /></button>}
          <input ref={element => { if (element) fields.current.set(option.id, element); else fields.current.delete(option.id) }} className="text-input" value={option.text} maxLength={maxPollOptionLength} disabled={busy}
            placeholder={last && at > 1 ? tr('선택지 추가') : tr('선택지', [], 'one')} aria-label={`${tr('선택지', [], 'one')} ${at + 1}`} spellCheck={false} onChange={event => write(option.id, event.target.value)} onKeyDown={event => key(event, at)} />
          {option.text && rows.length > 2 && <button type="button" className="icon-button small" aria-label={tr('삭제')} disabled={busy} onClick={() => remove(option.id)}><X size={16} /></button>}
        </div> })}
      <small className="poll-box-left">{left > 0 ? tr('선택지를 {0}개 더 추가할 수 있어요.', [left]) : tr('선택지를 모두 추가했어요.')}</small>
    </div>
    <div className="poll-box-settings">
      {!always && row(tr('투표한 사람 공개'), tr('누가 어느 선택지에 투표했는지 보여요'), !settings.anonymous, value => set({ anonymous: !value }))}
      {row(tr('여러 개 선택 허용'), tr('선택지를 여러 개 고를 수 있어요'), settings.multipleAnswers && !settings.quiz, value => set({ multipleAnswers: value }), settings.quiz)}
      {row(tr('다시 투표 허용'), tr('투표한 뒤에도 표를 바꿀 수 있어요'), settings.canRevote && !settings.quiz, value => set({ canRevote: value }), settings.quiz)}
      {row(tr('선택지 섞기'), tr('사람마다 선택지가 다른 순서로 보여요'), settings.shuffleOptions, value => set({ shuffleOptions: value }))}
      {row(tr('정답 정하기'), tr('선택지 하나를 정답으로 표시해요 (퀴즈)'), settings.quiz, value => set({ quiz: value }))}
    </div>
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}
// One id for the box, so a press made again after an answer that did not come is the same poll; one that was changed since is another.
export function pollSender(accountUid: string, chatId: string, reply: () => ReplyBinding | null): (poll: PollDraft) => Promise<unknown> {
  let id = crypto.randomUUID(), sent = ''
  return poll => {
    const answers = reply(), said = JSON.stringify([poll, answers?.messageId])
    if (sent && sent !== said) id = crypto.randomUUID()
    sent = said
    return trackWrite(window.morse.sendPoll(accountUid, chatId, poll, id, answers))
  }
}
// always: a channel's discussion where only the channel writes — its polls never name who voted (the server fixes it), and start shuffled.
export function showPollBox(always: boolean, send: (poll: PollDraft) => Promise<unknown>, unsent?: UnsentBox<UnsentPoll>): void {
  showWordsBox((close, words) => <PollBox always={always} send={send} unsent={unsent} words={words} close={close} />, () => confirmBox({ text: tr('만들던 투표를 버릴까요?'), confirm: tr('버리기'), danger: true }))
}
export function showRoomPollBox(accountUid: string, chatId: string, always: boolean, reply: () => ReplyBinding | null): void {
  showPollBox(always, pollSender(accountUid, chatId, reply), unsentBox<UnsentPoll>(accountUid, 'poll', chatId))
}
