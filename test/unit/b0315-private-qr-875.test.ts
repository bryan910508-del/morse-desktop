import assert from 'node:assert/strict'
import { test } from 'node:test'
import './b384-dom-stub'
import { desktop } from '../../src/renderer/src/app/store'
import { controller } from '../../src/renderer/src/app/ui'
import { showProfileShareBox } from '../../src/renderer/src/boxes/profile-share-box'
import type { DesktopSnapshot } from '../../src/shared/model'
import { mounted, settle, type Mounted } from './mounted'

// #875 (marketing 12-24, screen texts 13): the server says «no such account» for a private one, also to who scans its code — the box shows it all the same.
const words = '비공개 모드에서는 이 QR 코드와 링크로 나를 찾을 수 없어요. 초대 링크를 보내 주세요.', usual = '누구나 볼 수 있는 내 링크예요.', theirs = 'QR 코드로 친구를 빠르게 추가하세요'
let revision = 0
async function box(uid: string, isPrivate: boolean | null, own = true): Promise<{ box: Mounted; layers: number }> {
  desktop.replace({ revision: ++revision, activeAccountUid: uid } as unknown as DesktopSnapshot)
  ;(globalThis as unknown as { window: Record<string, unknown> }).window.morse = { accountPrivacy: async () => { if (isPrivate === null) throw new Error('offline'); return { isPrivate, autoDeleteMonths: 6 } }, profilePhotoPrivacyOn: async () => true, privacyRule: async () => ({ mode: 'everybody' }) }
  const before = controller.showLayer, shown = { box: null as unknown as Mounted, layers: 0 }
  Object.assign(controller, { showLayer: (render: (close: () => void) => unknown) => { if (!shown.layers++) shown.box = mounted(render(() => {})); return '' } })
  try { showProfileShareBox('이름', 'someone', null, own); await settle(); if (shown.box.text.includes(words)) shown.box.press('초대 링크 만들기') } finally { Object.assign(controller, { showLayer: before }) }
  return shown
}

test('one’s own code says a private account is not found by it, and offers an invite link', async () => {
  const mine = await box('hidden', true)
  assert.ok(mine.box.text.includes(words)); assert.ok(!mine.box.text.includes(usual)); assert.equal(mine.layers, 2, 'the button opens the invite box')
  mine.box.end()
})

test('a public account, one not known yet and another person’s code stay as they were', async () => {
  for (const [uid, isPrivate, own] of [['open', false, true], ['unknown', null, true], ['hidden', true, false]] as const) {
    const one = await box(uid, isPrivate, own)
    assert.ok(one.box.text.includes(own ? usual : theirs), uid); assert.ok(!one.box.text.includes(words), uid); assert.throws(() => one.box.find('초대 링크 만들기'), uid); one.box.end()
  }
})
