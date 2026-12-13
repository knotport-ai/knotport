import { BotAvatar } from '@/components/bots/BotAvatar'
import { BotGroupMosaic } from '@/components/bots/BotGroupMosaic'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { botGroupMemberBots } from '../../../../shared/bots/bot-sidebar-entries'
import type { StartConversation } from './start-page-conversations'

/** A bot's picture or a group's mosaic, still: the line beside it says what it is doing. */
export function StartConversationFace({
  entry,
  bots,
  className
}: {
  entry: StartConversation
  bots: readonly Bot[]
  className: string
}): React.JSX.Element {
  return entry.kind === 'bot' ? (
    <BotAvatar bot={entry.bot} className={cn('shrink-0', className)} />
  ) : (
    <BotGroupMosaic members={botGroupMemberBots(entry.group, bots)} className={className} />
  )
}
