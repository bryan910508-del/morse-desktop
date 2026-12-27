import { desktop } from './store'

// #840: a request whose answer never came — a story, a new channel, a note's deletion — was said to be «being checked», and nothing checked it: it
// was read for only when the same thing was tried again and found in its way. Now the server is read for it once this account is connected again, and the
// person is told what became of it.
export type Ending = 'done' | 'not'
export interface UnknownRequest {
  // What the server shows for it: carried out, not, or null when that cannot be told. 'closed': its record waits for nothing any more.
  look(): Promise<Ending | 'closed' | null>
  // Closes the record and says what became of it.
  ended(ending: Ending): Promise<unknown>
}
// «Not there» is believed the second time: the request itself may still be on its way when the connection comes back.
const firstLook = 3000, secondLook = 15000, nextLook = 60000, looks = 5
const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

// Resolves once this account is the one shown and connected; false when it is not on this computer any more.
function connected(accountUid: string): Promise<boolean> {
  return new Promise(resolve => {
    let over = false, stop = (): void => {}
    const check = (): void => {
      const value = desktop.value
      if (over || !value) return
      const here = value.accountStates.some(state => state.uid === accountUid)
      if (here && (value.activeAccountUid !== accountUid || value.connection !== 'ready')) return
      over = true; stop(); resolve(here)
    }
    stop = desktop.subscribe(check); check(); if (over) stop()
  })
}

const followed = new Set<string>()
export async function follow(accountUid: string, id: string, request: UnknownRequest, wait: (ms: number) => Promise<void> = sleep): Promise<void> {
  if (followed.has(id)) return
  followed.add(id)
  try {
    let missed = false
    for (let look = 0; look < looks; look++) {
      if (!await connected(accountUid)) return
      await wait(missed ? secondLook : look ? nextLook : firstLook)
      if (!await connected(accountUid)) return
      const ending = await request.look().catch(() => null)
      if (ending === 'closed') return
      if (ending === 'not' && !missed) { missed = true; continue }
      if (ending) { await request.ended(ending); return }
    }
  } catch { /* its record stays: the next one of its kind asks about it (settleNow) */ }
  finally { followed.delete(id) }
}

// The same, asked at once because the next one of its kind is in the way: what became of it, or null when that cannot be told now.
export async function settleNow(request: UnknownRequest, wait: (ms: number) => Promise<void> = sleep): Promise<Ending | 'closed' | null> {
  const first = await request.look().catch(() => null)
  if (first !== 'not') return first
  await wait(firstLook)
  return request.look().catch(() => null)
}
