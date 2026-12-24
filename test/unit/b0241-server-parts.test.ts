import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { serverDoes } from '../../src/shared/server-parts'

// Review 12-24 02:18 ①: 0.241.63 is made of the code of 1-21, 2-04 and 2-18 and must work with the server that is out now (functions and rules
// bbe0d112, talky 9b5752d). What that server cannot do shows nowhere; nothing it has no name for is asked without another way.
const read = (path: string) => readFileSync(path, 'utf8')

test('nothing the server of 12-24 cannot do is on', () => {
  assert.deepEqual(serverDoes, { queuedAttachments: false, inviteAddBack: false, contactJoined: false, readTimes: false })
})

test('each such thing is shown and asked only when its server part is there', () => {
  assert.match(read('src/renderer/src/history/deferred-send.tsx'), /const later = serverDoes\.queuedAttachments && schedulable &&/)
  const page = read('src/renderer/src/settings/settings-box.tsx')
  assert.match(page, /\{serverDoes\.contactJoined && <><div className="section-label">\{tr\('이벤트'\)\}<\/div>\n\s*<ContactJoinedToggle accountUid=\{accountUid\} \/><\/>\}/)
  assert.match(page, /\{serverDoes\.inviteAddBack && <><div className="section-label">\{tr\('초대 링크'\)\}<\/div>/)
  assert.equal(page.split('<ContactJoinedToggle').length, 2); assert.equal(page.split("tr('내 초대로 들어온 사람을 내 연락처에 더하기')").length, 2)
  const boxes = read('src/renderer/src/settings/security-boxes.tsx')
  assert.equal(boxes.split('<HideReadTime').length, 2); assert.match(boxes, /serverDoes\.readTimes && privacyKey === 'lastSeen' && <HideReadTime/)
  assert.match(read('src/main/accounts/session.ts'), /if \(!serverDoes\.readTimes \|\| !reader\) return null/)
})
