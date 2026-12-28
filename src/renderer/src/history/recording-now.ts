import { useEffect, useSyncExternalStore } from 'react'

// #453: whether a voice or a video message is being recorded anywhere in the window — nothing plays by itself into it.
let recording = 0
const listeners = new Set<() => void>()
const count = (by: 1 | -1): void => { recording += by; for (const listener of [...listeners]) listener() }
export function useRecordingHere(on: boolean): void { useEffect(() => { if (!on) return; count(1); return () => count(-1) }, [on]) }
export function useRecordingNow(): boolean { return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => recording > 0) }
