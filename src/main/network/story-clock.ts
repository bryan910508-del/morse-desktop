// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.3.1),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// B555 (review 11-10, reports/desktop/2026-11-10-b555-story-time-plan.md): a story's end (expiresAt) is a time on the
// server's clock — the server sweeps it away by its own now (functions morse-expired-content.js) — so whether it has
// ended is asked of the server's time as this computer can tell it (server-clock.ts), never of this computer's clock.
// tdesktop has one clock for it: Story::expired() compares expire_date with base::unixtime::now() (data_story.cpp:302-303),
// which each answer corrects to the server's time (mtproto/session_private.cpp:1636 · :1711).
// How old a lookup is (now − observedAt, both read on this computer) stays on this computer's clock.
import { positionMilliseconds, type MessagePosition } from '../../shared/model'
import { serverNow } from './server-clock'

const end = (expires: MessagePosition | number): number => typeof expires === 'number' ? expires : positionMilliseconds(expires)
// Whether the story has ended by the server's time.
export function storyEnded(expires: MessagePosition | number, now: number = serverNow()): boolean { return end(expires) <= now }
// How long the story has left by the server's time (ms; zero or less when it has ended) — for a timer's delay.
export function storyTimeLeft(expires: MessagePosition | number, now: number = serverNow()): number { return end(expires) - now }
// #619 S21: how long an opened story's media is kept — to the story's own end (never more than a timer can count). It was a minute from the
// opening (ten for a video), so the picture went from under a longer reply; tdesktop's pause only stops the progress
// (media_stories_controller.cpp:196-212). The reading has a time of its own.
export function storyMediaLife(expires: MessagePosition | number, now?: number): number { return Math.min(24 * 60 * 60_000, storyTimeLeft(expires, now)) }
