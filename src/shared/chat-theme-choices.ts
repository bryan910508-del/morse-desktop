import { tr } from './i18n'
import type { ChatThemeId } from './chat-themes'
import type { ThemePreference } from './model'

// Chat themes ③ (user 12-06 21:4x; the picker as decided 22:4x «매우 마음에 든다», contracts/chat-themes-decisions.md): the
// order of Settings › Chat settings' strip — «클래식» (the look before themes) first, then the three clouds and the rest —
// and each theme's name as contract chat-themes-draft.md §0 «테마 이름 — 네 말» gives it.
export const chatThemeOrder: readonly ChatThemeId[] = ['classic', 'cloud', 'dawn', 'dusk', 'aurora', 'aura', 'olive', 'stripes', 'swirl', 'drift']

export function chatThemeName(id: ChatThemeId): string {
  switch (id) {
    case 'cloud': return tr('구름')
    case 'dawn': return tr('새벽')
    case 'dusk': return tr('보랏빛 노을')
    case 'aurora': return tr('오로라')
    case 'aura': return tr('오라')
    case 'olive': return tr('올리브')
    case 'stripes': return tr('수채 줄')
    case 'swirl': return tr('소용돌이')
    case 'drift': return tr('흐름')
    case 'classic': return tr('클래식')
  }
}

// A picture theme has a light and a dark picture; «블랙» is «클래식»'s alone (plan-themes §3-1, review 21:5x). One who has
// «블랙» chosen keeps seeing it, so the choice in force is never hidden — a picture theme draws it with its dark picture.
export function modeChoices(chatTheme: ChatThemeId, current: ThemePreference): ThemePreference[] {
  return chatTheme === 'classic' || current === 'black' ? ['system', 'light', 'dark', 'black'] : ['system', 'light', 'dark']
}
