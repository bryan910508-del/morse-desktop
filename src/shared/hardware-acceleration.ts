// Review 12-02 18:0x ① (backlog #174, settings gaps D20): the graphics card's help, switched off for a screen that draws
// wrong — tdesktop's graphics choices under Advanced (settings/sections/settings_advanced.cpp:920; OpenGL/ANGLE :821 ·
// :872, which take effect after a restart, asked at :888-893). Electron can turn the GPU off only before the app is ready,
// so boot.ts reads the saved choice from preferences.json with the language. Off only when the file says false: anything
// missing or unreadable leaves it on. No imports, for boot.
export function hardwareAccelerationOff(saved: unknown): boolean {
  if (!saved || typeof saved !== 'object') return false
  const preferences = (saved as { preferences?: unknown }).preferences
  return Boolean(preferences && typeof preferences === 'object' && (preferences as { hardwareAcceleration?: unknown }).hardwareAcceleration === false)
}
