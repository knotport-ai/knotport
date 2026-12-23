import { createContext, useContext } from 'react'
import {
  BookOpen,
  CirclePlay,
  ListChecks,
  ListTodo,
  MessageSquare,
  SearchCheck
} from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { NativeChatRiseText } from '@/components/native-chat/streaming-text/NativeChatRiseText'
import { useStreamingTextEffect } from '@/components/native-chat/streaming-text/use-streaming-text-effect'
import { chatStarterPrompts } from './chat-starter-prompts'
import type { HomeChatNextAction } from './home-chat-next-actions'

export const BotHomeNextActionsContext = createContext<readonly HomeChatNextAction[]>([])

const ICONS = {
  continue: CirclePlay,
  review: ListChecks,
  revisit: MessageSquare,
  plan: ListTodo,
  explain: BookOpen,
  check: SearchCheck
}

export function BotHomeNextActions({
  onChoose
}: {
  onChoose: (draft: string) => void
}): React.JSX.Element | null {
  const history = useContext(BotHomeNextActionsContext)
  const { label, prompts } = chatStarterPrompts(useIntlLocale(), history)
  const t = useTranslate()
  const rises = useStreamingTextEffect() !== 'off'
  return (
    <ul
      data-bot-home-next-actions=""
      data-native-chat-starter-prompts=""
      aria-label={t('bots.home.nextActions', label)}
      className="mb-2 flex min-w-0 flex-col items-start gap-0.5 px-4 text-muted-foreground"
    >
      {prompts.map(({ kind, draft }) => {
        const Icon = ICONS[kind]
        return (
          <li key={draft} className="min-w-0 max-w-full">
            <button
              type="button"
              onClick={() => onChoose(draft)}
              className="flex min-h-7 max-w-full cursor-pointer items-start gap-2.5 rounded-sm py-1 text-left text-sm leading-[1.46] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              <span className="[overflow-wrap:anywhere]">
                <NativeChatRiseText text={draft} enabled={rises} />
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
