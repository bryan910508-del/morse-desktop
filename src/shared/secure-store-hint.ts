import { tr } from './i18n'

// B376: what to do when this device's protected store cannot be read. macOS keeps the key in the Keychain, which asks
// and can be refused. Windows has no such prompt: safeStorage seals it with the Windows account (DPAPI), and it is lost
// when someone else resets that account's password or the profile is moved to another PC. Each place that tells the
// person says it from here, for the platform it runs on.
export function localKeyUnreadableDetail(platform: string): string {
  const why = platform === 'win32'
    ? tr('Windows 사용자 계정이 바뀌었다면(다른 사람이 비밀번호를 재설정했거나 다른 PC로 옮긴 경우) 이 기기의 보관 키를 읽지 못할 수 있어요.')
    : tr('키체인 접근을 거부했다면 다시 열어 허용해 주세요.')
  // #855: what starting over takes. The records do go to the Trash, but nothing there can be opened again by hand.
  return `${why} ${tr('새로 시작하면 이 컴퓨터에만 있던 초안과 보내지 못한 메시지는 다시 열 수 없어요. 다시 로그인해야 할 수도 있으니 복구 코드가 있는지 먼저 확인해 주세요.')}`
}
export function secureStoreReopenHint(platform: string): string {
  return platform === 'win32' ? tr('Windows에 같은 사용자로 로그인한 뒤 앱을 다시 열어 주세요.') : tr('키체인 접근을 허용한 뒤 앱을 다시 열어 주세요.')
}
