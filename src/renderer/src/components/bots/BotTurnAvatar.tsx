// The bot's picture on its turn's status line: a drawing acts the turn out.
import { BotAvatarTile } from './BotAvatar'
import type { ChiefOfStaffAvatarState } from './chief-of-staff-avatar'
import { TomorrowAvatar } from './TomorrowAvatar'
import type { BotChatIdentity } from './use-bot-chat-identity'
import { useDrawnAvatarSrc } from './use-drawn-avatar'

export function BotTurnAvatar({
  bot,
  state,
  thinking,
  className
}: {
  bot: BotChatIdentity
  state: ChiefOfStaffAvatarState
  /** Works without having said on what yet. */
  thinking: boolean
  className?: string
}): React.JSX.Element {
  const drawn = useDrawnAvatarSrc(bot.upload ?? null, bot.avatar ?? null, { state, thinking })
  return bot.dawnPuff ? (
    // The mascot has no pose for finished work.
    <TomorrowAvatar state={state === 'done' ? 'idle' : state} className={className} />
  ) : (
    <BotAvatarTile
      src={drawn ?? bot.src}
      fallbackSrc={drawn ? bot.src : bot.fallbackSrc}
      fallback={bot.fallback}
      className={className}
    />
  )
}
