import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Review 12-22 23:5x ⑦: the videos picked for a channel post are kept in main by the account that picked them, and
// releaseAll (channel-post-video-inputs.ts) was never called: on a switch to another account, a sign-out, the screen
// lock, the window's renderer going or the window closing, they stayed for their 30 minutes. They go now, as the story
// composer's inputs do in the same places.
const main = readFileSync('src/main/index.ts', 'utf8')
test('the picked post videos go with the account that picked them, the lock and the window', () => {
  // #554: the switch goes through windowToAccount, which every way to another account uses (b554-notification-switch-releases).
  assert.match(main, /handle\('switch-account', uid => \{\n[^\n]*\n\s+windowToAccount\(identifier\(uid\)\)/)
  assert.match(main, /function windowToAccount\(uid: string\): void \{\n\s+const left = accounts\.active\?\.profile\.uid\n\s+if \(left && left !== uid\) channelPostVideoInputs\.releaseAll\(left\)/)
  assert.match(main, /handle\('auth-sign-out', uid => \{ const id = uid === undefined \? accounts\.active\?\.profile\.uid \?\? '' : identifier\(uid\); channelPostVideoInputs\.releaseAll\(id\); return authentication\.signOut\(id\) \}\)/)
  // The lock, the renderer going and the window closing: everything, as storyVideoInputs.clear() beside it.
  assert.equal((main.match(/storyVideoInputs\.clear\(\); channelPostVideoInputs\.releaseAll\(\)/g) ?? []).length, 3)
})
