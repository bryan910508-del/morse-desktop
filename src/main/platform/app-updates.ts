// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { app } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { AppUpdater } from 'electron-updater'
import type { AppUpdateSnapshot } from '../../shared/app-updates'
import { SquirrelWait } from './squirrel-wait'

// Telegram Desktop Core::UpdateChecker: a check at start and then every 8 hours plus up to 8 more at random
// (UpdateDelayConstPart / UpdateDelayRandPart), the new version downloaded in the background, and «Update
// Telegram» offered once it is ready; restarting installs it. Morse reads its releases from GitHub through
// electron-updater, which verifies the downloaded file against the release's published hash and, on macOS,
// against the app's own code signature.
const delayConst = 8 * 3600 * 1000, delayRandom = 8 * 3600 * 1000

export class AppUpdates {
  private updater: AppUpdater | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private value: AppUpdateSnapshot
  private installing = false
  private readonly squirrel = new SquirrelWait(again => { if (this.value.status !== 'downloading') return; this.fail(); if (again) this.check(); else this.schedule() })
  constructor(private readonly changed: () => void) {
    // Only a packaged release carries app-update.yml, written by electron-builder from its publish settings.
    const available = app.isPackaged && (process.platform === 'darwin' || process.platform === 'win32') && existsSync(join(process.resourcesPath, 'app-update.yml'))
    this.value = { available, status: 'idle', version: null, progress: 0 }
  }
  get snapshot(): AppUpdateSnapshot { return { ...this.value } }
  get requested(): boolean { return this.installing }
  private set(patch: Partial<AppUpdateSnapshot>): void { this.value = { ...this.value, ...patch }; this.changed() }
  // What it was at when it failed is what failed; an error told twice (the updater's event, then the check's own end) stays what it was.
  private fail(): void {
    this.set({ status: 'error', progress: 0, failed: this.value.status === 'downloading' ? 'download' : this.value.status === 'error' ? this.value.failed ?? 'check' : 'check' })
  }
  start(): void {
    if (!this.value.available || this.updater) return
    const { autoUpdater } = require('electron-updater') as typeof import('electron-updater')
    this.updater = autoUpdater
    autoUpdater.logger = null
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.on('checking-for-update', () => { if (this.value.status !== 'ready') this.set({ status: 'checking' }) })
    autoUpdater.on('update-not-available', () => { if (this.value.status !== 'ready') this.set({ status: 'latest', progress: 0 }) })
    autoUpdater.on('update-available', info => this.set({ status: 'downloading', version: info.version, progress: 0 }))
    autoUpdater.on('download-progress', progress => this.set({ status: 'downloading', progress: Math.max(0, Math.min(1, progress.percent / 100)) }))
    // #506: on macOS the archive is here before Squirrel has unpacked and checked it (MacUpdater.updateDownloaded tells first, then
    // asks Squirrel). Pressed in between, the button closed the accounts and the window stood waiting. tdesktop offers its
    // update once it is unpacked and checked (Updater::finalize → unpackDone, update_checker.cpp:1990-2014); so does this.
    const mac = process.platform === 'darwin'
    autoUpdater.on('update-downloaded', info => this.set({ status: mac ? 'downloading' : 'ready', version: info.version, progress: 1 }))
    autoUpdater.on('update-downloaded', () => { if (mac) this.squirrel.archiveHere() })
    if (mac) (require('electron') as typeof import('electron')).autoUpdater.on('update-downloaded', () => { this.squirrel.heard(); this.set({ status: 'ready', progress: 1 }) })
    autoUpdater.on('error', () => { this.squirrel.heard(); if (this.value.status !== 'ready') this.fail() })
    this.check()
  }
  private schedule(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => { this.timer = null; this.check() }, delayConst + Math.floor(Math.random() * delayRandom))
  }
  // Settings › «업데이트 확인» and the periodic check.
  check(): void {
    if (!this.updater || this.value.status === 'ready' || this.value.status === 'downloading') return
    this.schedule()
    void this.updater.checkForUpdates().catch(() => { if (this.value.status !== 'ready') this.fail() })
  }
  // «Morse 업데이트»: the normal quit (drafts saved, accounts closed) ends by installing the update.
  request(): boolean {
    if (this.value.status !== 'ready') return false
    this.installing = true
    return true
  }
  install(): void { this.updater?.quitAndInstall(true, true) }
  close(): void { if (this.timer) clearTimeout(this.timer); this.timer = null; this.squirrel.heard() }
}
