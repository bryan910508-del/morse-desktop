// Backlog #90 (c): the strip of emoji over the field for the word being typed (tdesktop chat_helpers/
// emoji_suggestions_widget.cpp SuggestionsController), from the CLDR keyword files the three apps share
// (shared/emoji-keywords.ts, resources/emoji-keywords/). A file not built, or not whole, gives no strip.
import { useEffect, useMemo, useState } from 'react'
import { emojiKeywordLanguages, emojiQuery, readEmojiKeywords, searchEmojiKeywords, type EmojiKeywordTable } from '../../../shared/emoji-keywords'
import { language, tr } from '../../../shared/i18n'
import { readEmojiVariants } from './emoji-variants'
import { recordRecentEmoji } from './recent-emoji'

// Each language's file is its own chunk, read the first time a field needs it.
const loaders: Record<string, () => Promise<{ default: unknown }>> = {
  ko: () => import('../../../../resources/emoji-keywords/emoji-keywords-ko.json'),
  en: () => import('../../../../resources/emoji-keywords/emoji-keywords-en.json'),
  ru: () => import('../../../../resources/emoji-keywords/emoji-keywords-ru.json'),
  // #188 (12-05): CLDR 49 annotations only — flags and derived sequences come from English after it.
  ja: () => import('../../../../resources/emoji-keywords/emoji-keywords-ja.json')
}
const loaded = new Map<string, Promise<EmojiKeywordTable | null>>()
function loadTable(lang: string): Promise<EmojiKeywordTable | null> {
  let table = loaded.get(lang)
  if (!table) {
    const load = loaders[lang]
    table = load ? load().then(module => readEmojiKeywords(module.default, lang), () => null) : Promise.resolve(null)
    loaded.set(lang, table)
  }
  return table
}

// A whole-field word shows after a moment when the strip is not up yet (tdesktop kShowExactDelay, :40 · :868-870).
export const emojiShowExactDelayMs = 300

export interface EmojiSuggest { items: string[]; selected: number; shown(emoji: string): string; pick(index: number): void; key(event: KeyboardEvent): boolean }

// The app's language's tables and English, read once (each its own chunk) — the strip's and the panel's search (#143).
export function useEmojiKeywordTables(): EmojiKeywordTable[] | null {
  const langs = emojiKeywordLanguages(language())
  const [tables, setTables] = useState<EmojiKeywordTable[] | null>(null)
  const langKey = langs.join(',')
  useEffect(() => {
    let live = true
    void Promise.all(langs.map(loadTable)).then(list => { if (live) setTables(list.filter((table): table is EmojiKeywordTable => Boolean(table))) })
    return () => { live = false }
  }, [langKey]) // eslint-disable-line react-hooks/exhaustive-deps
  return tables
}

// value · caret: the field and where its caret is; apply: put the field's new text, the caret at `at`.
export function useEmojiSuggest(value: string, caret: number, enabled: boolean, apply: (next: string, at: number) => void): EmojiSuggest {
  const tables = useEmojiKeywordTables()
  const query = enabled && tables?.length ? emojiQuery(value, caret) : null
  const colon = Boolean(query && value[query.from] === ':')
  const found = useMemo(() => query && tables ? searchEmojiKeywords(tables, query.text, query.exact) : [], [query?.text, query?.exact, tables]) // eslint-disable-line react-hooks/exhaustive-deps
  const queryKey = query ? `${query.from}:${query.to}:${query.text}` : ''
  const [dismissed, setDismissed] = useState(''), [exactShown, setExactShown] = useState(''), [selected, setSelected] = useState(-1)
  const up = found.length > 0 && dismissed !== `${value}|${queryKey}`
  // A «:» query shows at once with its first emoji chosen (selectFirstResult, :871-873); a whole-field word waits a moment
  // unless the strip is already up, and nothing is chosen until the keys choose it.
  useEffect(() => {
    setSelected(colon && up ? 0 : -1)
    if (!up || colon) { setExactShown(''); return }
    if (exactShown) { setExactShown(queryKey); return }
    const timer = setTimeout(() => setExactShown(queryKey), emojiShowExactDelayMs)
    return () => clearTimeout(timer)
  }, [queryKey, up, colon]) // eslint-disable-line react-hooks/exhaustive-deps
  const visible = up && (colon || exactShown === queryKey)
  const items = visible ? found : []
  const kept = useMemo(() => readEmojiVariants(), [visible])
  const shown = (emoji: string): string => kept[emoji] ?? emoji
  const pick = (index: number): void => {
    const emoji = items[index]
    if (!query || !emoji) return
    const put = shown(emoji)
    apply(value.slice(0, query.from) + put + value.slice(query.to), query.from + put.length)
    recordRecentEmoji(put)
  }
  // tdesktop handleKeyEvent (:484-516, :1105-1121): Enter takes the chosen emoji, Tab the chosen or the first, the arrows
  // move the choice, Esc puts the strip away until the field changes. Left and Right move it only once one is chosen, so
  // the caret still moves through a word that has a strip. The mouse only lights an emoji up and presses it (#661): one it had passed over
  // stayed chosen, and Enter put it in the word's place instead of sending (tdesktop clears a mouse's choice as it leaves, :716-718).
  const key = (event: KeyboardEvent): boolean => {
    if (!items.length || event.isComposing) return false
    switch (event.key) {
      case 'Enter': if (selected < 0) return false; pick(selected); return true
      case 'Tab': if (event.shiftKey) return false; pick(selected < 0 ? 0 : selected); return true
      case 'ArrowDown': setSelected(index => Math.min(items.length - 1, index + 1)); return true
      case 'ArrowUp': setSelected(index => Math.max(-1, index - 1)); return true
      case 'ArrowRight': if (selected < 0) return false; setSelected(Math.min(items.length - 1, selected + 1)); return true
      case 'ArrowLeft': if (selected < 0) return false; setSelected(selected - 1); return true
      case 'Escape': setDismissed(`${value}|${queryKey}`); return true
      default: return false
    }
  }
  return { items, selected, shown, pick, key }
}

export function EmojiSuggestStrip({ suggest }: { suggest: EmojiSuggest }) {
  if (!suggest.items.length) return null
  return <div className="emoji-suggest" role="listbox" aria-label={tr('추천 이모지')}>{suggest.items.map((emoji, index) =>
    <button key={emoji} type="button" role="option" aria-selected={index === suggest.selected} className={`emoji-suggest-item${index === suggest.selected ? ' selected' : ''}`}
      onMouseDown={event => event.preventDefault()} onClick={() => suggest.pick(index)}>{suggest.shown(emoji)}</button>)}</div>
}
