import { ChevronDown, Ellipsis } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { BotChatGroupActivity, type BotRowActivity } from './BotChatGroupActivity'
import { BOT_TREE_DISCLOSURE_CLASS } from './BotChatRowControls'

const IDLE_TRAIL_SWAP =
  'group-hover/bot-topic:w-0 group-hover/bot-topic:overflow-hidden group-hover/bot-topic:opacity-0 group-hover/bot-topic:pointer-events-none group-has-[[data-topic-actions]:focus-within]/topic-end:w-0 group-has-[[data-topic-actions]:focus-within]/topic-end:overflow-hidden group-has-[[data-topic-actions]:focus-within]/topic-end:opacity-0 group-has-[[data-state=open]]/topic-end:w-0 group-has-[[data-state=open]]/topic-end:overflow-hidden group-has-[[data-state=open]]/topic-end:opacity-0'

const HOVER_ACTIONS_SWAP =
  'inline-flex w-0 overflow-hidden opacity-0 pointer-events-none group-hover/bot-topic:w-auto group-hover/bot-topic:overflow-visible group-hover/bot-topic:opacity-100 group-hover/bot-topic:pointer-events-auto focus-within:w-auto focus-within:overflow-visible focus-within:opacity-100 focus-within:pointer-events-auto has-[[data-state=open]]:w-auto has-[[data-state=open]]:overflow-visible has-[[data-state=open]]:opacity-100 has-[[data-state=open]]:pointer-events-auto'

export function BotFolderRowEnd({
  title,
  expanded,
  activity,
  label,
  menu
}: {
  title: string
  expanded: boolean
  activity?: BotRowActivity
  label: string
  menu?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <span className="group/topic-end flex shrink-0 items-center">
      {activity && label ? (
        <span className={cn('flex items-center', Boolean(menu) && IDLE_TRAIL_SWAP)}>
          <BotChatGroupActivity activity={activity} label={label} countPosition="before" />
        </span>
      ) : null}
      {menu ? (
        <span data-topic-actions="" className={HOVER_ACTIONS_SWAP}>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-xs"
                variant="ghost-on-accent"
                aria-label={t('bots.topics.actions', 'Group actions for {{name}}', { name: title })}
                className="relative"
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              density="sidebar"
              align="end"
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
            >
              {menu}
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      ) : null}
      <span
        aria-hidden
        data-bot-tree-disclosure=""
        className={cn(BOT_TREE_DISCLOSURE_CLASS, 'text-muted-foreground')}
      >
        <ChevronDown className={cn('size-3.5', !expanded && '-rotate-90')} />
      </span>
    </span>
  )
}
