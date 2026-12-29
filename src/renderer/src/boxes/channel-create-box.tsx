import { useState } from 'react'
import { JoinWay, useJoinWays } from '../channels/join-way'
import { desktop } from '../app/store'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { waitFor } from '../app/contacts'
import { runJournal } from '../app/channel-publish'
import { retainChannels } from '../app/channel-visibility'
import { Spinner, TextField } from '../ui/controls'
import { Box } from '../ui/layers'
import { discardWritten, showWordsBox, type BoxWords } from '../ui/words-box'
import { tr } from '../../../shared/i18n'
import { clampChatTitle, maxChatTitle } from '../../../shared/chat-title'

// Telegram "New Channel": name and description, created in one step.
function ChannelCreateBox({ accountUid, words, close }: { accountUid: string; words: BoxWords; close(): void }) {
  const [name, setName] = useState(''), [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const ways = useJoinWays(accountUid), [asks, setAsks] = useState(false), way = ways && asks ? { joinPolicy: 'approval' as const } : {}
  words.state = busy ? 'busy' : name.trim() || description.trim() ? 'changed' : 'same'
  async function create(): Promise<void> {
    if (busy || !name.trim()) return
    setBusy(true); setError('')
    let id: string = crypto.randomUUID()
    try {
      const made = await window.morse.makeChannel(accountUid, { id, name, description, ...way })
      if (made) id = made.channelId
      const result = made ? 'done' : await runJournal({
        current: () => desktop.value?.channelCreation ?? null,
        refresh: () => window.morse.refreshChannelCreation(accountUid),
        action: action => window.morse.channelCreationAction(accountUid, action),
        prepare: requestId => window.morse.prepareChannelCreation(accountUid, { id: requestId, name, description, ...way })
      }, {
        waiting: tr('이전 채널 만들기 결과를 확인하고 있습니다. 잠시 후 다시 시도해 주세요.'),
        denied: tr('지금은 채널을 만들 수 없습니다. 프로필과 연결을 확인해 주세요.'),
        rejected: tr('서버가 받지 않아 채널을 만들지 못했어요. 이름을 확인해 주세요.'),
        unknown: { accountUid, meaning: outcome => outcome === 'absent' ? 'not' : outcome === 'matching' || outcome === 'different' ? 'done' : null,
          done: tr('채널을 만들었습니다.'), not: tr('채널을 만들지 못했습니다. 이름과 연결을 확인해 주세요.') }
      }, id)
      close()
      if (result !== 'done') { controller.toast(tr('채널이 만들어졌는지 확인하지 못했어요. 채널 목록에서 확인해 주세요.')); return }
      controller.toast(made?.earlier ? tr('앞서 만들던 채널이 이미 만들어져 있어요. 이름과 소개는 채널 정보에서 바꿀 수 있어요.') : tr('채널을 만들었습니다.'))
      const release = retainChannels(accountUid)
      try {
        await waitFor(() => desktop.value?.channels?.items.some(item => item.id === id && item.status === 'ready') ? true : null, 20000)
        controller.openChannel(id)
      } catch { controller.showChannels() }
      finally { release() }
    } catch (reason) { setError(errorText(reason, tr('채널을 만들지 못했습니다.'))); setBusy(false) }
  }
  return <Box title={tr('새 채널')} width={400} className="plain-headings" buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={busy || !name.trim()} onClick={() => { void create() }}>{busy && <Spinner size={14} />}{tr('만들기')}</button>
  </>}>
    <TextField label={tr('채널 이름')} value={name} onChange={value => setName(clampChatTitle(value))} maxLength={maxChatTitle} counter autoFocus disabled={busy} onSubmit={() => { void create() }} />
    <TextField label={tr('소개 (선택)')} value={description} onChange={setDescription} maxLength={500} multiline rows={4} counter disabled={busy} />
    {ways && <><div className="section-label">{tr('구독 방법')}</div><JoinWay name="create-join" asks={asks} disabled={busy} onChange={setAsks} /></>}
    <p className="box-note">{tr('사진과 커버는 채널을 만든 뒤 채널 정보에서 바꿀 수 있습니다.')}</p>
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

export function showChannelCreateBox(accountUid: string): void {
  showWordsBox((close, words) => <ChannelCreateBox accountUid={accountUid} words={words} close={close} />, discardWritten)
}
