import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { generatedAvatar } from '../../../../shared/avatars/generated-avatar'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import { BotAvatarTile } from '../bots/BotAvatar'
import { useFaceMoves } from '../bots/use-face-moves'
import { useFaceMotion } from '../bots/bot-face-motion'
import type { PersonFace } from './people-view-model'

/** A person's own picture, else their Glass face, which moves only while `moving` (their row is
 *  under the pointer, or theirs is the page open in front) and this window allows motion. */
export function PersonAvatar({
  face,
  name,
  moving = false,
  cell = false,
  className
}: {
  face: PersonFace
  name: string
  moving?: boolean
  /** One tile of a group's mosaic, with subtle inner corners. */
  cell?: boolean
  className?: string
}): React.JSX.Element {
  const seed = face.kind === 'generated' ? face.seed : null
  const motion = useFaceMotion('glass', useFaceMoves(moving && seed !== null) ? seed : null)
  const generatedSrc = generatedAvatar(
    'glass',
    face.kind === 'generated' ? face.seed : name,
    false
  ).src
  const src = face.kind === 'picture' ? face.src : (motion ?? generatedSrc)
  return (
    <BotAvatarTile
      src={src}
      fallbackSrc={face.kind === 'picture' ? generatedSrc : undefined}
      fallback={botInitial(name)}
      cell={cell}
      className={className}
    />
  )
}

/** Inline 6px green presence dot placed directly beside an online person's name. Offline and
 *  unknown states render nothing, keeping avatars clean and list rows quiet. */
export function OnlinePresenceDot({
  online,
  tooltip = false,
  className
}: {
  online: boolean
  tooltip?: boolean
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!online) {
    return null
  }
  const label = t('people.presence.online', 'Online')
  const dot = (
    <span
      role="img"
      aria-label={label}
      title={tooltip ? undefined : label}
      data-person-online=""
      className={cn('inline-block size-1.5 shrink-0 rounded-full bg-presence-online', className)}
    />
  )
  if (!tooltip) {
    return dot
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{dot}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
