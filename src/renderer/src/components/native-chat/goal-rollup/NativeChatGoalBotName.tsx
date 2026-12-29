// A bot beside something it proposed: its face, still, and its name.
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import { BotAvatar, CarriedBotAvatar } from '../../bots/BotAvatar'

const FACE = 'size-4 rounded-[4px] text-3xs'

export function NativeChatGoalBotName({
  bot,
  name,
  quiet = false
}: {
  /** Undefined once its host no longer lists it; its name then is the one the card was written with. */
  bot: Bot | undefined
  name: string
  quiet?: boolean
}): React.JSX.Element {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 align-bottom">
      {bot ? (
        <BotAvatar bot={bot} className={FACE} />
      ) : (
        <CarriedBotAvatar name={name} className={FACE} />
      )}
      <span className={cn('truncate', !quiet && 'font-medium text-foreground')}>
        {bot?.name ?? name}
      </span>
    </span>
  )
}
