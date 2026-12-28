// Chat themes (user 12-06 21:4x «권장대로», contracts/chat-themes-decisions.md · chat-themes-draft.md §0): a theme is a light
// and a dark picture with one set of colours made to match them; the app follows the mode (light → the light picture).
// «클래식» is the look as it was before themes (tokens.css as it is) — kept for everyone who used the app before (§8, (a)).
// Values as the contract's table gives them: reports/marketing/screenshots-2026-12/out/cloud-themes/tokens.json
// (tools/cloud-themes.mjs, 12-06 21:4x) — text 4.5 or more on both bubbles in all eighteen, checked by b0107-chat-themes.
// in: the received bubble (dark: drawn at inAlpha over the picture) · out: one's own · weak: time and subtitles ·
// accent: buttons and fills (3:1 on the sky) · accentText: links and text buttons (4.5) · onAccent: an icon on the accent ·
// bar: the title and compose bars' glass · chip: the date chip behind white words.
export const chatThemeIds = ['classic', 'cloud', 'dawn', 'dusk', 'aurora', 'aura', 'olive', 'stripes', 'swirl', 'drift'] as const
export type ChatThemeId = typeof chatThemeIds[number]
export type PictureThemeId = Exclude<ChatThemeId, 'classic'>
// A new install starts on «구름» (decision (d)); who used the app before gets «클래식» (settings.ts firstChatTheme).
export const defaultChatTheme: ChatThemeId = 'cloud'
export const isChatThemeId = (value: unknown): value is ChatThemeId => typeof value === 'string' && (chatThemeIds as readonly string[]).includes(value)

export interface ChatThemePalette {
  out: string; in: string; inAlpha?: number; text: string; weak: string; accent: string; accentText: string; onAccent: string
  bar: string; barText: string; chip: string
}

export const chatThemePalettes: Record<PictureThemeId, { light: ChatThemePalette; dark: ChatThemePalette }> = {
  // 구름 — 기본 · 노을 구름 / 먹구름
  cloud: {
    light: { out: '#FFDFCB', in: '#FFFCFA', text: '#382A23', weak: '#766358', accent: '#DC4C15', accentText: '#C02F00', onAccent: '#111214', bar: 'rgba(255,246,241,.74)', barText: '#382A23', chip: 'rgba(64,46,37,.68)' },
    dark: { out: '#374960', in: '#1E2227', inAlpha: 0.9, text: '#F2F1EE', weak: '#ABB7C6', accent: '#FE6526', accentText: '#FF9E64', onAccent: '#111214', bar: 'rgba(20,25,31,.74)', barText: '#F2F1EE', chip: 'rgba(16,23,31,.62)' }
  },
  // 새벽 — 새벽 구름 / 밤 구름
  dawn: {
    light: { out: '#DDE7FF', in: '#FCFDFF', text: '#292D3B', weak: '#616779', accent: '#5E7EDE', accentText: '#4562C0', onAccent: '#111214', bar: 'rgba(245,248,255,.74)', barText: '#292D3B', chip: 'rgba(45,50,66,.66)' },
    dark: { out: '#37466E', in: '#1F2228', inAlpha: 0.9, text: '#F2F1EE', weak: '#AFB6C6', accent: '#EFCC83', accentText: '#EFCC83', onAccent: '#111214', bar: 'rgba(21,24,31,.74)', barText: '#F2F1EE', chip: 'rgba(18,22,31,.62)' }
  },
  // 보랏빛 노을 — 라벤더 구름 / 폭풍 노을
  dusk: {
    light: { out: '#F3DFFF', in: '#FFFCFF', text: '#322A37', weak: '#6D6374', accent: '#9B63D3', accentText: '#834BB9', onAccent: '#111214', bar: 'rgba(251,246,254,.74)', barText: '#322A37', chip: 'rgba(56,47,62,.66)' },
    dark: { out: '#563C5E', in: '#242025', inAlpha: 0.9, text: '#F2F1EE', weak: '#BBB0BF', accent: '#FF7535', accentText: '#FF995C', onAccent: '#111214', bar: 'rgba(27,22,29,.74)', barText: '#F2F1EE', chip: 'rgba(26,19,28,.62)' }
  },
  // 오로라 — 컬러풀 오로라 / 원래 오로라
  aurora: {
    light: { out: '#EDE1FF', in: '#FEFDFF', text: '#302B39', weak: '#6A6477', accent: '#7F5BCD', accentText: '#7550C2', onAccent: '#FFFFFF', bar: 'rgba(249,247,255,.74)', barText: '#302B39', chip: 'rgba(53,47,64,.62)' },
    dark: { out: '#1D5246', in: '#1C2421', inAlpha: 0.9, text: '#F2F1EE', weak: '#A8BDB6', accent: '#52DB9C', accentText: '#52DB9C', onAccent: '#111214', bar: 'rgba(17,27,24,.74)', barText: '#F2F1EE', chip: 'rgba(12,25,21,.62)' }
  },
  // 오라 — 피치 오라 / 스틸 오라
  aura: {
    light: { out: '#FFE1C7', in: '#FFFDF9', text: '#372B21', weak: '#756456', accent: '#C3501A', accentText: '#B44200', onAccent: '#FFFFFF', bar: 'rgba(255,247,241,.74)', barText: '#372B21', chip: 'rgba(62,47,35,.62)' },
    dark: { out: '#244F59', in: '#1B2325', inAlpha: 0.9, text: '#F2F1EE', weak: '#A6BCC1', accent: '#5ECBCB', accentText: '#5ECBCB', onAccent: '#111214', bar: 'rgba(16,26,29,.74)', barText: '#F2F1EE', chip: 'rgba(11,24,28,.62)' }
  },
  // 올리브 — 올리브 라일락 / 올리브 카키
  olive: {
    light: { out: '#E8EBCD', in: '#FDFEF9', text: '#2E2F21', weak: '#686956', accent: '#4E6801', accentText: '#4E6801', onAccent: '#FFFFFF', bar: 'rgba(248,249,240,.74)', barText: '#2E2F21', chip: 'rgba(51,52,35,.6)' },
    dark: { out: '#494A2D', in: '#22221C', inAlpha: 0.9, text: '#F2F1EE', weak: '#B8B9A7', accent: '#ADCA7A', accentText: '#ADCA7A', onAccent: '#111214', bar: 'rgba(25,25,17,.74)', barText: '#F2F1EE', chip: 'rgba(22,23,12,.62)' }
  },
  // 수채 줄 — 수채 줄 / 데님 줄
  stripes: {
    light: { out: '#FFDCDE', in: '#FFFCFC', text: '#39292A', weak: '#765F60', accent: '#C44F64', accentText: '#B13D54', onAccent: '#FFFFFF', bar: 'rgba(255,245,246,.74)', barText: '#39292A', chip: 'rgba(65,45,46,.64)' },
    dark: { out: '#364868', in: '#1E2228', inAlpha: 0.9, text: '#F2F1EE', weak: '#ADB6C6', accent: '#91C3F6', accentText: '#91C3F6', onAccent: '#111214', bar: 'rgba(21,24,31,.74)', barText: '#F2F1EE', chip: 'rgba(17,22,31,.62)' }
  },
  // 소용돌이 — 오렌지 소용돌이 / 먹 소용돌이
  swirl: {
    light: { out: '#FFDFC6', in: '#FFFCFA', text: '#382B22', weak: '#766357', accent: '#AC2C00', accentText: '#AC2C00', onAccent: '#FFFFFF', bar: 'rgba(255,247,241,.74)', barText: '#382B22', chip: 'rgba(63,47,36,.6)' },
    dark: { out: '#274F51', in: '#1B2324', inAlpha: 0.9, text: '#F2F1EE', weak: '#A6BDBE', accent: '#F0834E', accentText: '#FFA16C', onAccent: '#111214', bar: 'rgba(16,26,27,.74)', barText: '#F2F1EE', chip: 'rgba(10,25,26,.62)' }
  },
  // 흐름 — 베이지 흐름 / 흑연 흐름
  drift: {
    light: { out: '#F4E6D2', in: '#FFFDF9', text: '#352C20', weak: '#726555', accent: '#9B643D', accentText: '#925B34', onAccent: '#FFFFFF', bar: 'rgba(253,247,240,.74)', barText: '#352C20', chip: 'rgba(60,49,34,.64)' },
    dark: { out: '#4E4640', in: '#26201C', inAlpha: 0.9, text: '#F2F1EE', weak: '#C4B4A8', accent: '#E2C69F', accentText: '#E2C69F', onAccent: '#111214', bar: 'rgba(30,23,17,.74)', barText: '#F2F1EE', chip: 'rgba(29,20,13,.62)' }
  },
}

// Chat themes ④: what the window puts on its root while a picture theme is in force (main.tsx useAppearance), read only
// inside the chat column (styles/chat-themes.css). The dark received bubble is drawn at the contract's inAlpha over the
// picture. «클래식» puts nothing, so the chat looks as it did.
export const chatThemeVariableNames = ['--theme-out', '--theme-in', '--theme-text', '--theme-weak', '--theme-read', '--theme-accent', '--theme-accent-text',
  '--theme-on-accent', '--theme-bar', '--theme-bar-text', '--theme-chip', '--chat-image'] as const
export type ChatThemeVariables = Record<typeof chatThemeVariableNames[number], string>

function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16))
  return `rgb(${r} ${g} ${b} / ${alpha})`
}

// #997 (the user 12-26 «응 파란색으로 통일해라»): the read mark is one blue in every theme — tokens.css --read-check, and a deeper one on a light bubble,
// where that has a contrast of 1.7. The phones measure the bubble the same way (over .705 is light).
function readMark(out: string): string {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(out.slice(at, at + 2), 16) / 255)
  return .299 * r! + .587 * g! + .114 * b! > .705 ? '#1F74DB' : '#64B5FF'
}

export function chatThemeVariables(id: ChatThemeId, dark: boolean): ChatThemeVariables | null {
  if (id === 'classic') return null
  const mode = dark ? 'dark' : 'light', p = chatThemePalettes[id][mode]
  return {
    '--theme-out': p.out, '--theme-in': p.inAlpha === undefined ? p.in : withAlpha(p.in, p.inAlpha), '--theme-text': p.text, '--theme-weak': p.weak, '--theme-read': readMark(p.out),
    '--theme-accent': p.accent, '--theme-accent-text': p.accentText, '--theme-on-accent': p.onAccent, '--theme-bar': p.bar,
    '--theme-bar-text': p.barText, '--theme-chip': p.chip, '--chat-image': `url(/themes/${id}-${mode}.webp)`
  }
}
