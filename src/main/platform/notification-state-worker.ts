import { readWindowsNotificationState, windowsApi } from './notification-state-read'

// B513: the utility process that reads Windows' notification state (notification-state.ts asks, notification-state-read.ts
// reads). One question at a time, answered with what was read or the error's name only. Nothing of Electron's main process
// is loaded here.
const errorName = (error: unknown): string => error instanceof Error ? error.name.slice(0, 40) : typeof error
const port = process.parentPort
port.on('message', event => {
  const { id, appUserModelId } = (event.data ?? {}) as { id?: unknown; appUserModelId?: unknown }
  if (typeof id !== 'number' || typeof appUserModelId !== 'string') return
  try { port.postMessage({ id, reading: readWindowsNotificationState(appUserModelId) }) }
  catch (error) { port.postMessage({ id, error: errorName(error) }) }
})
// One read before saying it is ready, so the first message does not wait for Focus Assist's first activation
// (CoCreateInstance with CLSCTX_LOCAL_SERVER can be slow on a slow PC). It answers ready either way, with what failed.
let native = ''
try { windowsApi(); readWindowsNotificationState('') } catch (error) { native = errorName(error) }
port.postMessage({ ready: true, native })
