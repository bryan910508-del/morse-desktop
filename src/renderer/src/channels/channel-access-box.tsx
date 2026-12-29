import { useEffect, useState } from 'react'
import { channelCategories, channelChatModes, channelJoinPolicies } from '../../../shared/channel-access'
import type { ChannelAccessEditSnapshot, ChannelAccessSettings, ChannelAccessState, PendingChannelAccess } from '../../../shared/channel-access-edit'
import type { ChannelSummary } from '../../../shared/channels'
import { discussionSizeDefaultMax, discussionSizeRows, typedDiscussionSize } from '../../../shared/member-limits'
import { desktop, useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { waitFor } from '../app/contacts'
import { Spinner, Switch } from '../ui/controls'
import { Box } from '../ui/layers'
import { JoinWay, useJoinWays } from './join-way'
import { locale, tr } from '../../../shared/i18n'

// #490: two kinds, public and private, as Telegram has. One an older app wrote as 'invite' is a private one: shown so, and
// left as it is written while nobody changes the kind.
const types = { public: tr('공개', [], 'type'), private: tr('비공개', [], 'type') }
const shownType = (type: ChannelAccessSettings['type']): keyof typeof types => type === 'invite' ? 'private' : type
const submittedStates: readonly ChannelAccessState[] = ['saving', 'joining', 'syncing']
const rejectedText: Partial<Record<ChannelAccessState, string>> = {
  'save-rejected': tr('설정을 저장하지 못했습니다.'),
  'join-rejected': tr('토론방을 준비하지 못했습니다. 앞서 끝난 단계는 유지됩니다.'),
  'sync-rejected': tr('토론방 멤버를 맞추지 못했습니다. 앞서 끝난 단계는 유지됩니다.')
}

// #1215 §1-4: the server takes «구독자만» for «바로 구독»; where the two ways are shown it is that one.
function settingsText(value: ChannelAccessSettings, ways: boolean | null): string {
  return [types[shownType(value.type)], channelJoinPolicies[ways && value.joinPolicy === 'subscribers' ? 'open' : value.joinPolicy], channelChatModes[value.chatMode], tr('이전 기록 {0}', [value.historyVisible ? tr('공개', [], 'state') : tr('숨김', [], 'state')]), value.category ? channelCategories[value.category] : ''].filter(Boolean).join(' · ')
}

// The access record changes after the IPC call resolves; waits briefly for the
// published snapshot and falls back to the latest one.
async function settled(predicate: (value: ChannelAccessEditSnapshot) => boolean): Promise<ChannelAccessEditSnapshot | null> {
  try { return await waitFor(() => { const value = desktop.value?.channelAccess; return value && !value.busy && predicate(value) ? value : null }, 4000, '') }
  catch { return desktop.value?.channelAccess ?? null }
}

function Choices<T extends string>({ name, options, value, disabled, onChange }: { name: string; options: Record<T, string>; value: T; disabled?(key: T): boolean; onChange(value: T): void }) {
  return <>{(Object.keys(options) as T[]).map(key => <label key={key} className="settings-radio">
    <input type="radio" name={name} checked={value === key} disabled={disabled?.(key)} onChange={() => onChange(key)} /><span>{options[key]}</span>
  </label>)}</>
}

// #1173 (contracts/1173-discussion-size.md §3): how many people the discussion may hold. The most is the app's own; a number of one's own is typed. Only
// where the channel is a discussion, as the server counts it only there; nothing is asked when fewer than are in it now are chosen, for nobody leaves.
const people = (count: number): string => tr('{0}명', [count.toLocaleString(locale())], 'size')
function DiscussionSize({ size, saved, max, now, typed, disabled, onChange }: { size: number | null; saved: number | null; max: number; now: number | null; typed: string | null; disabled: boolean
  onChange(size: number | null | undefined, typed: string | null): void }) {
  const shown = size !== null && size < max ? size : null
  return <>
    <label className="settings-radio channel-access-size"><span>{tr('토론방 인원')}</span>
      <select value={typed !== null ? 'typed' : shown ?? 'max'} disabled={disabled} onChange={event => {
        const value = event.target.value
        if (value === 'typed') onChange(typedDiscussionSize(String(shown ?? max), max), String(shown ?? max))
        else onChange(value === 'max' ? null : Number(value), null)
      }}>
        <option value="max">{tr('{0}명 (최대)', [max.toLocaleString(locale())])}</option>
        {discussionSizeRows(saved, max).map(count => <option key={count} value={count}>{people(count)}</option>)}
        <option value="typed">{tr('직접 입력', [], 'size')}</option>
      </select>
    </label>
    {typed !== null && <div className="channel-access-select"><input value={typed} inputMode="numeric" maxLength={6} disabled={disabled} autoFocus aria-label={tr('토론방 인원')}
      aria-invalid={typedDiscussionSize(typed, max) === undefined} onChange={event => { const text = event.target.value.replace(/\D/g, ''); onChange(typedDiscussionSize(text, max), text) }} /></div>}
    {typed !== null && typedDiscussionSize(typed, max) === undefined && <p className="box-error channel-access-note" role="alert">{tr('2명부터 {0}명까지 정할 수 있어요.', [max.toLocaleString(locale())])}</p>}
    {now !== null && <p className="box-note channel-access-note">{tr('지금 {0}명이 있어요.', [now.toLocaleString(locale())])}</p>}
    <p className="box-note channel-access-note">{tr('인원이 차면 새 구독자는 토론방에 들어올 수 없어요. 채널 글을 보고 댓글을 쓰는 것은 그대로 돼요.')}</p>
    <p className="box-note channel-access-note">{tr('이미 들어온 사람은 나가지 않아요.')}</p>
  </>
}

// EditPeerTypeBox / EditPeerPermissionsBox: one save runs the stored access
// record through settings, discussion and participant steps.
function ChannelAccessBox({ accountUid, channel, close }: { accountUid: string; channel: ChannelSummary; close(): void }) {
  const state = useDesktop(value => value?.channelAccess ?? null)
  const live = useDesktop(value => value?.channels?.items.find(item => item.id === channel.id) ?? null)
  const base = live?.status === 'ready' && live.owned && live.version && live.editableAccess ? live : null
  const current = base?.editableAccess ?? null
  const [next, setNext] = useState<ChannelAccessSettings>(() => ({ ...channel.editableAccess! }))
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), ways = useJoinWays(accountUid)
  // The number being typed, null when a row is chosen; the most as the server has it, 1,000 until it is read.
  const [typed, setTyped] = useState<string | null>(null), [sizeMax, setSizeMax] = useState(discussionSizeDefaultMax), [sized, setSized] = useState(false)
  const room = base?.discussion?.status === 'known' ? base.discussion.chatId : null
  const inRoom = useDesktop(value => room ? value?.dialogs.find(dialog => dialog.id === room)?.participantUids.length || null : null)
  const sizeWrong = typed !== null && next.chatMode === 'discussion' && typedDiscussionSize(typed, sizeMax) === undefined
  const pending = state?.status === 'ready' ? state.pending : null
  const loading = !state || state.status === 'loading' || (state.busy && !busy)
  const changed = Boolean(current && JSON.stringify(current) !== JSON.stringify(next))

  useEffect(() => {
    const value = desktop.value?.channelAccess
    if (value?.status !== 'ready' && !value?.busy) void window.morse.refreshChannelAccess(accountUid).catch(reason => setError(errorText(reason, tr('설정 기록을 확인하지 못했습니다.'))))
  }, [accountUid])
  useEffect(() => {
    let alive = true
    void window.morse.memberLimits(accountUid).then(limits => { if (alive && limits.discussionMembersMax !== null) setSizeMax(limits.discussionMembersMax) }).catch(() => {})
    void window.morse.discussionSizeOn(accountUid).then(on => { if (alive) setSized(on === true) }, () => {})
    return () => { alive = false }
  }, [accountUid])
  function size(value: number | null | undefined, text: string | null): void {
    setTyped(text)
    if (value !== undefined) setNext(({ discussionSize: _before, ...rest }) => value === null ? rest : { ...rest, discussionSize: value })
  }
  // A completed record carries nothing left to do; it is closed quietly.
  useEffect(() => {
    if (busy || state?.status !== 'ready' || state.busy || pending?.state !== 'completed') return
    void window.morse.channelAccessAction(accountUid, { id: pending.id, state: pending.state, action: 'dismiss' }).catch(() => {})
  }, [busy, state?.status, state?.busy, pending?.id, pending?.state])

  async function proceed(record: PendingChannelAccess): Promise<void> {
    try { await trackWrite(window.morse.channelAccessAction(accountUid, { id: record.id, state: record.state, action: 'continue' })) }
    catch { await window.morse.refreshChannelAccess(accountUid).catch(() => {}) }
    const after = await settled(value => value.status !== 'loading' && (value.pending?.id !== record.id || value.pending.state !== record.state))
    const result = after?.pending?.id === record.id ? after.pending : null
    if (result?.state === 'completed') {
      await window.morse.channelAccessAction(accountUid, { id: result.id, state: result.state, action: 'dismiss' }).catch(() => {})
      controller.toast(record.mode === 'sync' ? tr('토론방을 다시 맞췄습니다.') : tr('채널 설정을 저장했습니다.'))
      close(); return
    }
    if (result && submittedStates.includes(result.state)) { controller.toast(tr('저장됐는지 확인하지 못했어요. 연결된 뒤 이 설정을 다시 확인해 주세요.')); close(); return }
    setError(result ? rejectedText[result.state] ?? after?.message ?? '' : after?.message || tr('설정 기록을 확인하지 못했습니다.'))
  }
  async function save(mode: 'edit' | 'sync'): Promise<void> {
    if (!base || !current || busy || pending || sizeWrong || (mode === 'edit' && !changed) || (mode === 'sync' && changed)) return
    setBusy(true); setError('')
    try {
      const id = crypto.randomUUID()
      await trackWrite(window.morse.prepareChannelAccess(accountUid, { id, channelId: base.id, version: base.version!, title: base.name, settings: { ...current }, mode, next: mode === 'sync' ? { ...current } : next }))
      const prepared = await settled(value => value.pending?.id === id)
      if (prepared?.pending?.id !== id) throw new Error(tr('설정 변경을 준비하지 못했습니다.'))
      await proceed(prepared.pending)
    } catch (reason) { setError(errorText(reason, tr('설정을 저장하지 못했습니다.'))) }
    finally { setBusy(false) }
  }
  async function act(action: 'continue' | 'check' | 'dismiss'): Promise<void> {
    if (!pending || busy) return
    setBusy(true); setError('')
    try {
      if (action === 'continue') await proceed(pending)
      else await trackWrite(window.morse.channelAccessAction(accountUid, { id: pending.id, state: pending.state, action }))
    } catch (reason) { setError(errorText(reason, tr('설정 기록을 처리하지 못했습니다.'))) }
    finally { setBusy(false) }
  }

  const locked = busy || loading || Boolean(pending) || !base
  const record = pending && pending.state !== 'completed' ? pending : null
  return <Box title={tr('접근 설정')} width={420} className="channel-access-box" buttons={record ? <>
    <button className="button flat" disabled={busy} onClick={() => { void act('dismiss') }}>{tr('기록 닫기')}</button>
    {submittedStates.includes(record.state) ? <button className="button flat" disabled={busy} onClick={() => { void act('check') }}>{tr('현재 설정 확인')}</button>
      : <button className="button flat" disabled={busy || !state?.canContinue} onClick={() => { void act('continue') }}>{busy ? <Spinner size={14} /> : tr('이어서 진행')}</button>}
  </> : <>
    <button className="button flat" disabled={locked || changed} onClick={() => { void save('sync') }}>{tr('토론방 다시 맞추기')}</button>
    <span className="box-buttons-gap" />
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" data-autofocus disabled={locked || !changed || sizeWrong} onClick={() => { void save('edit') }}>{busy ? <Spinner size={14} /> : tr('저장')}</button>
  </>}>
    {loading && !record ? <div className="empty-state"><Spinner size={22} /></div> : record ? <div className="channel-access-record">
      <p><strong>{record.channelId === channel.id ? tr('이전에 저장하던 설정이 끝나지 않았습니다.') : tr('‘{0}’ 채널의 설정 변경 기록이 남아 있습니다.', [record.title])}</strong></p>
      <p className="box-note">{settingsText(record.next, ways)}</p>
      <p className="box-note">{submittedStates.includes(record.state) ? tr('저장됐는지 확인하지 못했어요. «현재 설정 확인»을 눌러 주세요.')
        : rejectedText[record.state] ?? tr('설정 저장 → 토론방 준비 → 멤버 동기화 순서로 진행합니다.')}</p>
      {!submittedStates.includes(record.state) && !state?.canContinue && <p className="box-note">{tr('채널 정보가 바뀌어 이어서 진행할 수 없습니다. 기록을 닫고 다시 설정해 주세요.')}</p>}
      {state?.message && <p className="box-note">{state.message}</p>}
    </div> : !base ? <div className="empty-state">{tr('채널 정보를 확인할 수 없습니다.')}</div> : <>
      <div className="section-label">{tr('채널 유형')}</div>
      <Choices name="access-type" options={types} value={shownType(next.type)} disabled={key => locked || (key === 'public' && current?.type !== 'public')}
        onChange={type => setNext(value => ({ ...value, type, category: type === 'public' ? value.category : null }))} />
      {next.type !== 'public' && <p className="box-note channel-access-note">{tr('초대 링크를 받은 사람만 구독할 수 있어요')}</p>}
      {/* #823: said while it is chosen, not only after it was saved — no app can make the channel public again for now. */}
      {current?.type === 'public' && next.type !== 'public' && <p className="box-note channel-access-note">{tr('비공개로 저장하면 지금은 다시 공개 채널로 바꿀 수 없습니다.')}</p>}
      {current?.type !== 'public' && <p className="box-note channel-access-note">{tr('새로 공개 채널로 바꾸는 기능은 현재 잠겨 있습니다.')}</p>}
      {ways ? <>
        <div className="section-label">{tr('구독 방법')}</div>
        {/* An older channel's «구독자만» stays as it is written until the way is changed. */}
        <JoinWay name="access-join" asks={next.joinPolicy === 'approval'} disabled={locked} onChange={asks => setNext(value => ({ ...value, joinPolicy: asks ? 'approval' : current?.joinPolicy === 'subscribers' ? 'subscribers' : 'open' }))} />
      </> : <>
        <div className="section-label">{tr('구독 방식')}</div>
        <Choices name="access-join" options={channelJoinPolicies} value={next.joinPolicy} disabled={() => locked} onChange={joinPolicy => setNext(value => ({ ...value, joinPolicy }))} />
      </>}
      <div className="section-label">{tr('대화 방식')}</div>
      <Choices name="access-mode" options={channelChatModes} value={next.chatMode} disabled={() => locked} onChange={chatMode => setNext(value => ({ ...value, chatMode }))} />
      <div className="section-label">{tr('토론방')}</div>
      <label className="settings-radio channel-access-switch"><span>{tr('새 멤버에게 이전 토론 기록 보이기')}</span>
        <Switch checked={next.historyVisible} disabled={locked} label={tr('새 멤버에게 이전 토론 기록 보이기')} onChange={historyVisible => setNext(value => ({ ...value, historyVisible }))} />
      </label>
      {sized && next.chatMode === 'discussion' && <DiscussionSize size={next.discussionSize ?? null} saved={current?.discussionSize ?? null} max={sizeMax} now={inRoom} typed={typed} disabled={locked} onChange={size} />}
      {next.type === 'public' && <>
        <div className="section-label">{tr('카테고리')}</div>
        <div className="channel-access-select"><select value={next.category ?? ''} disabled={locked} aria-label={tr('카테고리')} onChange={event => setNext(value => ({ ...value, category: event.target.value ? event.target.value as ChannelAccessSettings['category'] : null }))}>
          <option value="">{tr('설정 없음')}</option>
          {(Object.keys(channelCategories) as (keyof typeof channelCategories)[]).map(key => <option key={key} value={key}>{channelCategories[key]}</option>)}
        </select></div>
      </>}
      <p className="box-note channel-access-note">{tr('저장하면 설정 저장, 토론방 준비, 멤버 동기화를 차례로 진행합니다. 관리자 자격만 있는 멤버는 토론방에서 빠질 수 있습니다.')}</p>
    </>}
    {error && <p className="box-error channel-access-note" role="alert">{error}</p>}
  </Box>
}

export function showChannelAccessBox(accountUid: string, channel: ChannelSummary): void {
  if (!channel.editableAccess) return
  controller.showLayer(close => <ChannelAccessBox accountUid={accountUid} channel={channel} close={close} />)
}
