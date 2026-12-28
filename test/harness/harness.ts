// Renderer test harness: the real Morse renderer with a fake main-process bridge, so screens
// can be exercised in a browser without an account, a server or Electron.
import { installMockBridge } from './mock-bridge'

installMockBridge()
void import('../../src/renderer/src/main.tsx')
// One component by its name, in a layer above the window as a press would show it (boxes.ts).
;(window as unknown as { __show: unknown }).__show = async (name: string, props: object): Promise<boolean> => {
  const files = import.meta.glob('../../src/renderer/src/**/*.tsx'), held = (): Record<string, unknown> => (globalThis as unknown as { __parts?: Record<string, unknown> }).__parts ?? {}
  if (!held()[name]) for (const [file, load] of Object.entries(files)) if (!/\/main\.tsx$/.test(file)) await load().catch(() => {})
  const [{ createElement }, { controller }] = await Promise.all([import('react'), import('../../src/renderer/src/app/ui')])
  if (!held()[name]) return false
  controller.showLayer(close => createElement(held()[name] as 'div', { ...props, close } as object))
  return true
}
