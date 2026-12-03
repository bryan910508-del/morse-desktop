// B555 덧 (review 11-10): the server's time as main tells it — main's serverClock difference reaches every snapshot as
// serverClockOffset (main/index.ts, B409-2 network/server-clock.ts) and is 0 until main has a word on it. Times the
// server gave (a story's createdAt or expiresAt) are compared with this, never with this computer's clock alone, as
// tdesktop compares them with base::unixtime::now() (media/stories/media_stories_header.cpp:383 · :968, data/data_story.cpp:302-303).
import { desktop } from './store'

export function serverTimeNow(offset: number = desktop.value?.serverClockOffset ?? 0, local: number = Date.now()): number {
  return local + (Number.isFinite(offset) ? offset : 0)
}
