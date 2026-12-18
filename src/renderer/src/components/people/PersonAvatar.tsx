import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { generatedAvatar } from '../../../../shared/avatars/generated-avatar'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import { BotAvatarTile, useFaceMoves } from '../bots/BotAvatar'
import { useFaceMotion } from '../bots/bot-face-motion'
import type { PersonFace, Presence } from './people-view-model'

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

/** Cuts a crisp ring around the 8px online mark, matching a bot's status badge. The contact details
 *  header pairs it with `PresenceMark`; sidebar rows show presence as the picture's colour instead. */
export const PRESENCE_MARK_CUTOUT: React.CSSProperties = {
  maskImage:
    'radial-gradient(circle at calc(100% - 2px) calc(100% - 2px), transparent 5.5px, #000 6px)'
}

/** The online mark on a picture's corner; offline and unknown show none, so the difference is the
 *  mark itself, not its colour. It is named and has a tooltip for whoever cannot see it. */
export function PresenceMark({ presence }: { presence: Presence }): React.JSX.Element | null {
  const t = useTranslate()
  if (presence.kind !== 'online') {
    return null
  }
  const label = t('people.presence.online', 'Online')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="img"
          aria-label={label}
          data-person-online=""
          className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-status-success"
        />
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
