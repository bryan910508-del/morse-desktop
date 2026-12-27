// D16: the folder files are saved into when the save does not ask — chosen only through main's folder picker and kept by
// main in its own small file, never written by the window (a window able to name a folder could make saves land anywhere
// without asking). A chosen folder that is gone falls back to the Downloads folder, as tdesktop falls back to its default.
import { isAbsolute } from 'node:path'
import { readFileSync, statSync, writeFileSync, rmSync } from 'node:fs'

export class DownloadFolder {
  constructor(private readonly file: string, private readonly fallback: () => string) {}
  private stored(): string | null {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as { path?: unknown }
      return typeof raw.path === 'string' && raw.path.length <= 4096 && isAbsolute(raw.path) ? raw.path : null
    } catch { return null }
  }
  get(): { path: string; custom: boolean } {
    const path = this.stored()
    try { if (path && statSync(path).isDirectory()) return { path, custom: true } } catch { /* gone: the default */ }
    return { path: this.fallback(), custom: false }
  }
  set(path: string): void {
    if (typeof path !== 'string' || !isAbsolute(path) || path.length > 4096 || !statSync(path).isDirectory()) throw new Error('Invalid download folder')
    writeFileSync(this.file, JSON.stringify({ path }), { mode: 0o600 })
  }
  reset(): void { rmSync(this.file, { force: true }) }
}
