import { matchUiLocaleParts } from '../../../../../shared/i18n/ui-locale'
import type { HomeChatNextAction } from './home-chat-next-actions'
import localized from './chat-starter-prompts-copy.json'

const LIMIT = 3
const EXAMPLE_KINDS = ['plan', 'explain', 'check'] as const
export type ChatStarterKind = HomeChatNextAction['kind'] | (typeof EXAMPLE_KINDS)[number]

export function chatStarterPrompts(locale: string, history: readonly HomeChatNextAction[]) {
  let language: keyof typeof localized = 'en'
  try {
    language = matchUiLocaleParts(new Intl.Locale(locale)) ?? 'en'
  } catch {
    // A plugin locale with no matching built-in resource uses the English copy.
  }
  const copy = localized[language]
  const seen = new Set<string>()
  const prompts: { kind: ChatStarterKind; draft: string }[] = []
  const append = (kind: ChatStarterKind, draft: string): void => {
    const key = draft.normalize('NFKC').trim().toLocaleLowerCase()
    if (key && !seen.has(key) && prompts.length < LIMIT) {
      seen.add(key)
      prompts.push({ kind, draft })
    }
  }
  for (const { kind, title } of history) {
    append(
      kind,
      copy.history[kind].replace('{{title}}', () => title)
    )
  }
  copy.examples.forEach((draft, index) => append(EXAMPLE_KINDS[index]!, draft))
  return { label: copy.label, prompts }
}
