// Review 12-05 15:58 (a) ④: the help center's «기기» line names the platform this Desktop runs on — main's snapshot
// platform, from process.platform (main/index.ts): macOS, Windows, and Linux for the rest.
export function supportDeviceName(platform: string): string {
  return platform === 'macOS' ? 'macOS' : platform === 'Windows' ? 'Windows' : 'Linux'
}
