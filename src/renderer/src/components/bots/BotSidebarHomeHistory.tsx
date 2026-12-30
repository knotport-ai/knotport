import { useId, type ReactNode } from 'react'
import { History } from '@/components/icons/motion-line-icons'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { SidebarRowName } from '@/components/sidebar/SidebarRowName'
import { BotFolderRowEnd } from './BotFolderRowEnd'
import { BOT_TREE_STEP_CLASS } from './BotChatRowControls'
import { useChatGroupActivityLabel, type summarizeChatGroupActivity } from './BotChatGroupActivity'

export function BotSidebarHomeHistory({
  open,
  onToggle,
  activity,
  onShowAll,
  children
}: {
  open: boolean
  onToggle: () => void
  onShowAll?: () => void
  activity?: ReturnType<typeof summarizeChatGroupActivity>
  children: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const label = t('bots.chats.history', 'History')
  const activityLabel = useChatGroupActivityLabel(open ? undefined : activity)
  return (
    <>
      <div
        role="button"
        tabIndex={0}
        data-bot-home-history=""
        data-sidebar-interactive-row=""
        aria-label={activityLabel ? `${label} · ${activityLabel}` : label}
        aria-controls={id}
        aria-expanded={open}
        onClick={(event) => {
          if (event.detail <= 1) {
            onToggle()
          }
        }}
        onKeyDown={(event) => {
          if (
            event.target === event.currentTarget &&
            (event.key === 'Enter' || event.key === ' ')
          ) {
            event.preventDefault()
            if (!event.repeat) {
              onToggle()
            }
          }
        }}
        className="group/bot-topic flex h-6 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md pr-0.5 pl-1 text-left text-xs font-semibold text-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <History aria-hidden="true" className="size-3 shrink-0" />
        <SidebarRowName className="flex-1 leading-6">{label}</SidebarRowName>
        <BotFolderRowEnd
          title={label}
          expanded={open}
          activity={open ? undefined : activity}
          label={activityLabel}
          menu={
            onShowAll ? (
              <DropdownMenuItem onSelect={onShowAll}>
                {t('bots.chats.all', 'All chats')}
              </DropdownMenuItem>
            ) : null
          }
        />
      </div>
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
