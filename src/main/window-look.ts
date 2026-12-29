// Review 21:2x ⑦ (reports/desktop/2026-11-19-plan-liquid-glass.md, plan A): on macOS the main window takes the system's
// sidebar material behind the chat list — Electron's vibrancy ('sidebar', an NSVisualEffectView; Electron 44 has no glass
// API, electron/electron#50415 was closed) — with the title bar folded into the window (hiddenInset), the traffic
// lights over the leftmost top bar. Windows keeps its window as it is.
// #1292 (the user, 12-29): nothing shows through any more. The window behind took the grey words of the list down to 3.4:1 (4.5 is asked for);
// on a ground of their own they are 4.7 or more in every theme. So every Mac takes the way «Reduce transparency» took; the title bar stays folded in.
export function windowGlass(): boolean { return false }
export function macWindowOptions(platform: NodeJS.Platform): { titleBarStyle?: 'hiddenInset'; visualEffectState?: 'followWindow' } {
  return platform === 'darwin' ? { titleBarStyle: 'hiddenInset', visualEffectState: 'followWindow' } : {}
}
// The window's own colour, behind the page: clear under glass (the material shows where the page is clear), else the
// theme's background as before (tokens.css --window-bg).
export function windowBackgroundColor(look: { glass: boolean; theme: string; dark: boolean }): string {
  if (look.glass) return '#00000000'
  return look.theme === 'black' ? '#000000' : look.dark ? '#191B1F' : '#F5F6F8'
}
