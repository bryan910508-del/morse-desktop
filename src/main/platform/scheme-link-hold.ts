// Review 11:4x: the morse:// or talky:// link main holds (index.ts pendingSchemeLink) is handed to the window only while
// the app's local passcode lock is not up; until then it stays held, a newer link still replacing it. tdesktop keeps a
// start link while passcode-locked and opens it once unlocked (core/application.cpp:1221-1257 checkStartUrls).
export function takeHeldLink(held: string | null, locked: boolean): { taken: string | null; held: string | null } {
  return locked ? { taken: null, held } : { taken: held, held: null }
}
