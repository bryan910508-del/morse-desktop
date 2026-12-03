// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { release } from 'node:os'
import type * as KoffiModule from 'koffi'
import type { NotificationStateReading } from './notification-state'

// B513: what Windows says about notifications now, read as tdesktop reads it (platform/win/notifications_manager_win.cpp
// QuerySystemNotificationSettings, :353-360): the old quiet hours, Focus Assist, then SHQueryUserNotificationState. It
// calls into Windows through koffi, so it runs only in the utility process (notification-state-worker.ts) — a wrong call
// ends that process, never the app — and in the Windows unit test. Electron has no API for any of the three.
type Koffi = typeof KoffiModule
type Pointer = unknown

// windows_quiethours.idl (tdesktop, © Rafael Rivera, MIT): coclass QuietHoursSettings :9-13, IQuietHoursSettings :60-61,
// IQuietHoursProfile :21-22.
const clsidQuietHoursSettings = 'f53321fa-34f8-4b7f-b9a3-361877cb94cf'
const iidQuietHoursSettings = '6bff4732-81ec-4ffb-ae67-b6c1bc29631f'
// Each interface's table starts with IUnknown's QueryInterface 0, AddRef 1, Release 2, then the methods in the order the
// .idl declares them. IQuietHoursSettings (:63-77): get_UserSelectedProfile 3, put_UserSelectedProfile 4, GetProfile 5, …
// IQuietHoursProfile (:24-37): get_DisplayName 3, get_ProfileId 4, GetSetting 5, PutSetting 6, get_IsCustomizable 7,
// GetAllowedContacts 8, AddAllowedContact 9, RemoveAllowedContact 10, GetAllowedApps 11, …
export const comSlots = { release: 2, userSelectedProfile: 3, getProfile: 5, getAllowedApps: 11 } as const
const pointerSize = 8
const S_OK = 0

type ComProto = ReturnType<Koffi['proto']>
export interface ComProtos { release: ComProto; userSelectedProfile: ComProto; getProfile: ComProto; getAllowedApps: ComProto }
const protosFor = new WeakMap<object, ComProtos>()
export function comProtos(koffi: Koffi): ComProtos {
  let protos = protosFor.get(koffi)
  if (!protos) {
    protos = {
      release: koffi.proto('__stdcall', null, 'uint32_t', ['void *']),
      userSelectedProfile: koffi.proto('__stdcall', null, 'int32_t', ['void *', koffi.out(koffi.pointer('void *'))]),
      getProfile: koffi.proto('__stdcall', null, 'int32_t', ['void *', 'void *', koffi.out(koffi.pointer('void *'))]),
      getAllowedApps: koffi.proto('__stdcall', null, 'int32_t', ['void *', koffi.out(koffi.pointer('uint32_t')), koffi.out(koffi.pointer('void *'))])
    }
    protosFor.set(koffi, protos)
  }
  return protos
}
function method(koffi: Koffi, object: Pointer, slot: number): Pointer {
  return koffi.decode(koffi.decode(object, 'void *'), slot * pointerSize, 'void *')
}
function present(pointer: Pointer): boolean { return pointer !== null && pointer !== undefined && pointer !== 0n && pointer !== 0 }

export interface FocusAssist { blocks: boolean; profile: string }
// tdesktop QueryFocusAssist (:276-339), from an IQuietHoursSettings already made. «Alarms only» blocks; anything but
// «Priority only» does not; «Priority only» blocks unless this app's AppUserModelId is on the profile's allowed list, and
// blocks too when that list cannot be read (`blocked = true` before the reads, :310-319). No profile read: null, and the
// caller lets the flash go. `free` is CoTaskMemFree for what Windows handed out.
export function focusAssistFromSettings(koffi: Koffi, settings: Pointer, appUserModelId: string, free: (pointer: Pointer) => void): FocusAssist | null {
  const protos = comProtos(koffi)
  const selected: Pointer[] = [null]
  if (koffi.call(method(koffi, settings, comSlots.userSelectedProfile), protos.userSelectedProfile, settings, selected) !== S_OK || !present(selected[0])) return null
  const profileId = selected[0]
  try {
    const name = koffi.decode.string16(profileId), lower = name.toLowerCase()
    const profile = name.slice(name.lastIndexOf('.') + 1).slice(0, 40)
    if (lower.endsWith('.alarmsonly')) return { blocks: true, profile }
    if (!lower.endsWith('.priorityonly')) return { blocks: false, profile }
    const found: Pointer[] = [null]
    if (koffi.call(method(koffi, settings, comSlots.getProfile), protos.getProfile, settings, profileId, found) !== S_OK || !present(found[0])) return { blocks: true, profile }
    const quietProfile = found[0]
    try {
      const count = [0], apps: Pointer[] = [null]
      if (koffi.call(method(koffi, quietProfile, comSlots.getAllowedApps), protos.getAllowedApps, quietProfile, count, apps) !== S_OK || !present(apps[0])) return { blocks: true, profile }
      const total = Math.max(0, Math.min(4096, Number(count[0]) || 0))
      const entries: Pointer[] = total ? koffi.decode(apps[0], 'void *', total) : []
      let allowed = false
      for (const entry of entries) {
        if (present(entry) && koffi.decode.string16(entry) === appUserModelId) allowed = true
        if (present(entry)) free(entry)
      }
      free(apps[0])
      return { blocks: !allowed, profile }
    } finally { koffi.call(method(koffi, quietProfile, comSlots.release), protos.release, quietProfile) }
  } finally { free(profileId) }
}

// tdesktop UseQuietHoursRegistryEntry (:230-241): the registry's quiet hours count only on Windows 10 before build 17134,
// where Focus Assist took their place.
export function quietHoursApply(osRelease: string): boolean {
  const [major, minor, build] = osRelease.split('.').map(part => Number.parseInt(part, 10))
  return major === 10 && minor === 0 && Number.isFinite(build) && build! < 17134
}

interface WindowsApi {
  koffi: Koffi
  shQueryUserNotificationState(state: number[]): number
  coCreateInstance(clsid: object, outer: null, context: number, iid: object, out: Pointer[]): number
  coTaskMemFree(pointer: Pointer): void
  regGetValue(key: number, subKey: string, value: string, flags: number, type: null, data: number[], size: number[]): number
}
let api: WindowsApi | null = null
function guid(text: string): object {
  const hex = text.replace(/-/g, '')
  return { Data1: Number.parseInt(hex.slice(0, 8), 16), Data2: Number.parseInt(hex.slice(8, 12), 16), Data3: Number.parseInt(hex.slice(12, 16), 16),
    Data4: Array.from({ length: 8 }, (_, index) => Number.parseInt(hex.slice(16 + index * 2, 18 + index * 2), 16)) }
}
// Loads koffi and the three libraries; the worker does it once at start, so it can say whether they load at all.
export function windowsApi(): WindowsApi {
  if (api) return api
  // Loaded only where it runs, never in the main process (a Mac build carries no koffi).
  const koffi = require('koffi') as Koffi
  const GUID = koffi.struct({ Data1: 'uint32_t', Data2: 'uint16_t', Data3: 'uint16_t', Data4: koffi.array('uint8_t', 8) })
  const ole32 = koffi.load('ole32.dll'), shell32 = koffi.load('shell32.dll'), advapi32 = koffi.load('advapi32.dll')
  const coInitializeEx = ole32.func('__stdcall', 'CoInitializeEx', 'int32_t', ['void *', 'uint32_t'])
  // COINIT_MULTITHREADED: this process has no window and no message loop. Already initialized either way is fine.
  coInitializeEx(null, 0)
  api = {
    koffi,
    shQueryUserNotificationState: shell32.func('__stdcall', 'SHQueryUserNotificationState', 'int32_t', [koffi.out(koffi.pointer('int32_t'))]),
    coCreateInstance: ole32.func('__stdcall', 'CoCreateInstance', 'int32_t', [koffi.pointer(GUID), 'void *', 'uint32_t', koffi.pointer(GUID), koffi.out(koffi.pointer('void *'))]),
    coTaskMemFree: ole32.func('__stdcall', 'CoTaskMemFree', 'void', ['void *']),
    // HKEY_CURRENT_USER is ((HKEY)(ULONG_PTR)((LONG)0x80000001)), sign-extended to the pointer's width.
    regGetValue: advapi32.func('__stdcall', 'RegGetValueW', 'int32_t', ['intptr_t', 'str16', 'str16', 'uint32_t', 'void *', koffi.out(koffi.pointer('uint32_t')), koffi.inout(koffi.pointer('uint32_t'))])
  }
  return api
}

const HKEY_CURRENT_USER = -0x7fffffff, RRF_RT_REG_DWORD = 0x10, CLSCTX_LOCAL_SERVER = 0x4
export function readWindowsNotificationState(appUserModelId: string): NotificationStateReading {
  const windows = windowsApi(), { koffi } = windows
  // QueryQuietHours (:244-274): NOC_GLOBAL_SETTING_TOASTS_ENABLED = 0 means quiet hours are on.
  let quietHours = false
  if (quietHoursApply(release())) {
    const data = [0], size = [4]
    quietHours = windows.regGetValue(HKEY_CURRENT_USER, 'Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings', 'NOC_GLOBAL_SETTING_TOASTS_ENABLED',
      RRF_RT_REG_DWORD, null, data, size) === 0 && data[0] === 0
  }
  // QueryFocusAssist (:279-339), base::WinRT::TryCreateInstance with CLSCTX_LOCAL_SERVER (:280-282).
  let focus: FocusAssist | null = null
  const settings: Pointer[] = [null]
  if (windows.coCreateInstance(guid(clsidQuietHoursSettings), null, CLSCTX_LOCAL_SERVER, guid(iidQuietHoursSettings), settings) === S_OK && present(settings[0])) {
    try { focus = focusAssistFromSettings(koffi, settings[0], appUserModelId, pointer => windows.coTaskMemFree(pointer)) }
    finally { koffi.call(method(koffi, settings[0], comSlots.release), comProtos(koffi).release, settings[0]) }
  }
  // QueryUserNotificationState (:344-351).
  const state = [0]
  const quns = windows.shQueryUserNotificationState(state) === S_OK ? state[0]! : null
  return { quns, quietHours, focusAssistBlocks: focus?.blocks ?? false, profile: focus?.profile ?? 'none' }
}
