import { useId, type ReactNode } from 'react'
import { ChevronDown, History } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { BOT_TREE_STEP_CLASS } from './BotChatRowControls'
import {
  BotChatGroupActivity,
  useChatGroupActivityLabel,
  type summarizeChatGroupActivity
} from './BotChatGroupActivity'

export function BotSidebarHomeHistory({
  open,
  onToggle,
  activity,
  children
}: {
  open: boolean
  onToggle: () => void
  activity?: ReturnType<typeof summarizeChatGroupActivity>
  children: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const label = t('bots.chats.history', 'History')
  const activityLabel = useChatGroupActivityLabel(open ? undefined : activity)
  return (
    <>
      <button
        type="button"
        data-bot-home-history=""
        data-sidebar-interactive-row=""
        aria-label={activityLabel ? `${label} · ${activityLabel}` : label}
        aria-controls={id}
        aria-expanded={open}
        onClick={onToggle}
        className="flex h-6 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md pr-0.5 pl-1 text-left text-xs font-semibold text-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <History aria-hidden="true" className="size-3 shrink-0" />
        <span className="min-w-0 flex-1 truncate leading-6">{label}</span>
        {activity && activityLabel ? (
          <BotChatGroupActivity activity={activity} label={activityLabel} />
        ) : null}
        <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
          <ChevronDown className={cn('size-3.5', !open && '-rotate-90')} />
        </span>
      </button>
      <div
        id={id}
        role="group"
        aria-label={label}
        hidden={!open}
        className={cn('min-w-0', BOT_TREE_STEP_CLASS)}
      >
        {children}
      </div>
    </>
  )
}
