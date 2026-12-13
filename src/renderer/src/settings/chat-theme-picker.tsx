import type { CSSProperties } from 'react'
import { chatThemePalettes, type ChatThemeId } from '../../../shared/chat-themes'
import { chatThemeName, chatThemeOrder } from '../../../shared/chat-theme-choices'
import { tr } from '../../../shared/i18n'
import type { Preferences } from '../../../shared/model'
import { useDesktop } from '../app/store'

// Chat themes ③ — the picker as decided (user 12-06 22:4x «매우 마음에 든다», contracts/chat-themes-decisions.md 22:2x ·
// 22:4x; tdesktop's theme cards are SetupDefaultThemes, settings_chat.cpp:2351-, a preview and a name each, the chosen
// one marked): a preview of the chosen theme in the mode in force above, then the strip — «클래식» first with «지금 모습»
// under it, then the picture themes — each card half light and half dark with its name.
export function ChatThemePicker({ preferences, onChoose }: { preferences: Preferences; onChoose(chatTheme: ChatThemeId): void }) {
  const systemDark = useDesktop(snapshot => snapshot?.systemDark ?? true)
  const dark = preferences.theme === 'dark' || preferences.theme === 'black' || (preferences.theme === 'system' && systemDark)
  const chosen = preferences.chatTheme
  const palette = chosen === 'classic' ? null : chatThemePalettes[chosen][dark ? 'dark' : 'light']
  const preview: CSSProperties = palette ? { backgroundImage: `url(/themes/${chosen}-${dark ? 'dark' : 'light'}-thumb.webp)` } : {}
  return <>
    <div className="chat-theme-preview" style={preview} aria-hidden="true">
      <span className="chat-theme-bubble in" style={palette ? { background: palette.in } : undefined} />
      <span className="chat-theme-bubble out" style={palette ? { background: palette.out } : undefined} />
    </div>
    <div className="chat-theme-strip" role="group" aria-label={tr('테마')}>
      {chatThemeOrder.map(id => {
        const picture: CSSProperties = id === 'classic' ? {} : { backgroundImage: `url(/themes/${id}-light-thumb.webp), url(/themes/${id}-dark-thumb.webp)` }
        return <button key={id} type="button" className="chat-theme-card" aria-pressed={chosen === id} onClick={() => onChoose(id)}>
          <span className={`chat-theme-thumb${id === 'classic' ? ' classic' : ''}`} style={picture} aria-hidden="true" />
          <span className="chat-theme-name ellipsis">{chatThemeName(id)}</span>
          {id === 'classic' && <span className="chat-theme-caption">{tr('지금 모습')}</span>}
        </button>
      })}
    </div>
  </>
}
