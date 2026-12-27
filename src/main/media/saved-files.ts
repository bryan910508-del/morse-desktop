import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'

// P2 gaps-21 ★13 (tdesktop OverlayWidget::showSaveMsgToast, media_view_overlay_widget.cpp:993-1003): a file just saved can be shown in
// its folder from the toast. The window holds a one-time token for it, never its path; the newest few dozen are kept while the app
// runs, and a token whose file is gone shows nothing.
const savedFilesMax = 32
export class SavedFiles {
  private readonly paths = new Map<string, string>()
  remember(path: string): string {
    const token = randomUUID()
    this.paths.set(token, path)
    if (this.paths.size > savedFilesMax) this.paths.delete(this.paths.keys().next().value!)
    return token
  }
  show(token: unknown, reveal: (path: string) => void): boolean {
    const path = typeof token === 'string' ? this.paths.get(token) : undefined
    if (!path || !existsSync(path)) return false
    reveal(path)
    return true
  }
  clear(): void { this.paths.clear() }
}
