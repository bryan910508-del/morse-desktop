import { PreviewInterrupted } from '../media/preview-interrupted'

// #619 S1: the window draws a chat it held in its first frame (kept-views, #294), and each picture in it asks for itself then —
// before this process has that chat open. The answer was «no such picture»: a blurred photo with an arrow to press, a sticker as
// a word. tdesktop asks as it draws, and what it asks belongs to the photo, not to the open chat (history_view_photo.cpp:354-355,
// data_cloud_file.cpp:248-306). So the ask waits here until the chat is open; if it does not open, it is a line that dropped,
// which the tile asks again by itself (photo-load.ts), never a refusal.
export class OpeningRooms {
  private readonly waiting = new Map<string, Set<() => void>>()
  constructor(private readonly opening: (chatId: string) => boolean, private readonly waitMs = 10_000) {}
  async opened(chatId: string): Promise<void> {
    if (!this.opening(chatId)) return
    await new Promise<void>(done => {
      const waiters = this.waiting.get(chatId) ?? new Set(), finish = (): void => { clearTimeout(timer); waiters.delete(finish); if (!waiters.size) this.waiting.delete(chatId); done() }
      const timer = setTimeout(finish, this.waitMs)
      this.waiting.set(chatId, waiters.add(finish))
    })
    if (this.opening(chatId)) throw new PreviewInterrupted('Chat not open yet')
  }
  // The chat's history changed: what waited goes on once it is open, or failed to open.
  changed(chatId: string): void { if (this.waiting.has(chatId) && !this.opening(chatId)) for (const finish of [...this.waiting.get(chatId)!]) finish() }
  close(): void { for (const waiters of [...this.waiting.values()]) for (const finish of [...waiters]) finish() }
}
