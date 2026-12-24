import { flushDrafts } from './drafts'

// #717: main asks the page to put its words away before the app quits, and waits for the answer. It is answered here, outside
// what React draws: the page that says «화면을 불러오지 못했습니다» has no drawing left to answer with, and the app refused to quit
// from it. What such a page can still put away it does; what it cannot does not keep the app open.
let failed = false
export const failedPageWait = 3000
export function pageFailed(): void { failed = true }
export async function putAwayForClose(flush: () => Promise<void> = flushDrafts, wait = failedPageWait): Promise<boolean> {
  const done = flush().then(() => true, () => false)
  if (!failed) return done
  await Promise.race([done, new Promise(resolve => setTimeout(resolve, wait))])
  return true
}
