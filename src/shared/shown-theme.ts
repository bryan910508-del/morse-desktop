// P2 gaps-45 T1: the look in force. «시스템 설정 따르기» turns to the night theme last chosen when the system is dark — «블랙»
// too — as tdesktop's auto night mode switches to the night theme read back after the switch (core/application.cpp:564-574
// checkSystemDarkMode → window/themes/window_theme.cpp:1255-1257 readThemeAfterSwitch).
export type ThemeMode = 'system' | 'light' | 'dark' | 'black'
export function shownTheme(mode: string, nightTheme: string, systemDark: boolean): 'light' | 'dark' | 'black' {
  if (mode === 'black' || mode === 'dark') return mode
  if (mode === 'system' && systemDark) return nightTheme === 'black' ? 'black' : 'dark'
  return 'light'
}
