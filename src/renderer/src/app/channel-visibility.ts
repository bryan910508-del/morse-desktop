// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
// Channel documents are observed while a channel surface is on screen (the
// channels folder or an open channel) and the window is visible.
const holders = new Map<string, number>()
type Reading = 'shown' | 'resting'
const sent = new Map<string, Reading>()
const rests = new Map<string, ReturnType<typeof setTimeout>>()
// Switching from the channels tab to a chat and back within this time does not even stop the listening.
const restDelay = 30000

// A channel surface in a hidden window rests: its reads stop and what they showed stays, and they carry on when the
// window is seen again (Telegram Desktop keeps a channel's posts and replies while its window is hidden). #638: so does
// one that was left — its channels, their pictures and covers are in the first frame when it is opened again, as Telegram
// keeps loaded peers while other sections are shown. It let them go, and every channel was read and drawn from nothing.
function sync(accountUid: string, immediate = false): void {
  const left = (holders.get(accountUid) ?? 0) === 0, reading: Reading = left || document.hidden ? 'resting' : 'shown'
  const pending = rests.get(accountUid)
  if (pending) { clearTimeout(pending); rests.delete(accountUid) }
  if (sent.get(accountUid) === reading) return
  if (left && !immediate && !document.hidden) {
    rests.set(accountUid, setTimeout(() => { rests.delete(accountUid); sync(accountUid, true) }, restDelay))
    return
  }
  sent.set(accountUid, reading)
  void window.morse.setChannelsVisible(accountUid, reading === 'shown', reading === 'resting').catch(() => { sent.delete(accountUid) })
}

// Every account with a channel surface open is told, not only those told before: one whose last word was refused (the
// main process was not ready for it) would otherwise never hear of the window again, and its open channel kept loading.
document.addEventListener('visibilitychange', () => { for (const accountUid of new Set([...holders.keys(), ...sent.keys()])) sync(accountUid) })

export function retainChannels(accountUid: string): () => void {
  holders.set(accountUid, (holders.get(accountUid) ?? 0) + 1)
  sync(accountUid)
  let released = false
  return () => {
    if (released) return
    released = true
    const count = (holders.get(accountUid) ?? 1) - 1
    if (count > 0) holders.set(accountUid, count); else holders.delete(accountUid)
    sync(accountUid)
  }
}
