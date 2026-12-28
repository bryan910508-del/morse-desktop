import { desktop } from '../app/store'
import { controller } from '../app/ui'
import { Box, confirmBox } from '../ui/layers'
import { tr } from '../../../shared/i18n'

// #1003 (contracts/1003-block-other-accounts.md): a person is blocked alone, or with their other accounts. The choice is there only while the
// server's switch is on; until then the box asks as it did.
export type BlockChoice = 'one' | 'wider'
export const widerBlockOn = (accountUid: string): Promise<boolean> => window.morse.widerBlockOn(accountUid).then(on => on === true, () => false)
// What is said after: that no more can be widened today, when it is so. How many accounts there were is never known here.
export const blockedText = (limited: boolean): string => limited ? tr('이 계정은 차단했어요. 다른 계정까지 차단하는 건 오늘 더 할 수 없어요.') : tr('차단했습니다.')
// The same words when the answer came after the box had gone.
desktop.on(event => { if (event.type === 'wider-block-limited' && event.accountUid === desktop.value?.activeAccountUid) controller.toast(blockedText(true)) })

// The three buttons one under another, as on the phones; nothing is chosen beforehand, so Enter cancels.
export function BlockChoiceButtons({ busy = false, choose, cancel }: { busy?: boolean; choose(choice: BlockChoice): void; cancel(): void }) {
  return <>
    <button className="button flat danger" disabled={busy} onClick={() => choose('one')}>{tr('이 계정만 차단')}</button>
    <button className="button flat danger" disabled={busy} onClick={() => choose('wider')}>{tr('다른 계정까지 차단')}</button>
    <button className="button flat" disabled={busy} data-autofocus onClick={cancel}>{tr('취소')}</button>
  </>
}
let asking = false
export async function askBlock(accountUid: string, name: string): Promise<BlockChoice | null> {
  if (asking) return null
  asking = true
  try {
    // The switch is waited for: another account may be on screen by then, and its window is not asked about this one's people.
    const active = desktop.value?.activeAccountUid, wide = await widerBlockOn(accountUid)
    if (desktop.value?.activeAccountUid !== active) return null
    if (!wide) return await confirmBox({ title: tr('사용자 차단'), text: tr('{0}님을 차단할까요? 설정 → 개인 계정 및 보안 → 차단된 사용자에서 언제든 해제할 수 있어요.', [name]), confirm: tr('차단'), danger: true }) ? 'one' : null
    return await new Promise(resolve => controller.showLayer(close => {
      const settle = (choice: BlockChoice | null): void => { resolve(choice); close() }
      return <Box title={tr('{0}님을 차단할까요?', [name])} width={360} className="stacked-buttons" buttons={<BlockChoiceButtons choose={settle} cancel={() => settle(null)} />}>
        <p className="box-text">{tr('차단하면 이 사용자의 1:1 메시지가 나에게 오지 않아요.')}</p>
        <p className="box-text">{tr('다른 계정까지 차단하면 이 사람의 다른 계정도 함께 막아요. 이미 대화한 계정은 그대로예요.')}</p>
      </Box>
    }, { onClose: () => resolve(null) }))
  } finally { asking = false }
}
