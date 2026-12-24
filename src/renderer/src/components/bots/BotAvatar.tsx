import { useState } from 'react'
import { cn } from '@/lib/class-names'
import { botFaceSeed } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import { isChiefOfStaffBot } from '../../../../shared/bots/chief-of-staff-policy'
import { botFaceSrc, useBotUpload } from './bot-avatar-image'
import { useFaceMotion } from './bot-face-motion'
import {
  useChiefOfStaffAvatarOverride,
  type ChiefOfStaffAvatarState
} from './chief-of-staff-avatar'
import { TomorrowAvatar } from './TomorrowAvatar'
import type { BotOnHost } from '@/lib/bot-hosts'
import { useDrawnAvatarSrc } from './use-drawn-avatar'
import { useFaceMoves } from './use-face-moves'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'

/** The bot's uploaded picture, which acts out its state when it is a drawing; else its generated face,
 *  which may move while `moving`. */
export function BotAvatar({
  bot,
  moving = false,
  reactiveState,
  lively = false,
  large = false,
  cell = false,
  className,
  style
}: {
  bot: Pick<Bot, 'id' | 'name' | 'avatar'> & Partial<Pick<Bot, 'chiefOfStaff'>> & BotOnHost
  /** The caller's say that this face moves: its bot works and is under the pointer or open in front. */
  moving?: boolean
  /** What the bot is doing, for a picture that acts it out: a drawing, or a Chief of Staff's mascot. */
  reactiveState?: ChiefOfStaffAvatarState
  /** A drawing breathes and blinks here even while its bot is idle. */
  lively?: boolean
  /** Shown larger than a row's face, so a drawing keeps its detail. */
  large?: boolean
  /** One tile of a group's mosaic. */
  cell?: boolean
  className?: string
  style?: React.CSSProperties
}): React.JSX.Element {
  const uploaded = useBotUpload(bot)
  const upload = uploaded?.src ?? null
  const isCos = isChiefOfStaffBot(bot)
  const cosState: ChiefOfStaffAvatarState = reactiveState ?? (moving ? 'working' : 'idle')
  const drawn = useDrawnAvatarSrc(uploaded, bot.avatar, { state: cosState, lively, large })
  const customCosFrame = useChiefOfStaffAvatarOverride(bot, cosState)
  const usesDawnPuff = isCos && upload === null && customCosFrame === null
  const motion = useFaceMotion(
    'gaze-3d',
    useFaceMoves(moving && upload === null && !isCos) ? botFaceSeed(bot) : null
  )
  if (usesDawnPuff) {
    return <TomorrowAvatar state={cosState} cell={cell} className={className} style={style} />
  }
  const generatedFace = motion ?? botFaceSrc(botFaceSeed(bot))
  const resolvedSrc = drawn ?? upload ?? customCosFrame?.src ?? generatedFace
  const pixelated = upload === null && customCosFrame?.pixelated === true
  return (
    <BotAvatarTile
      src={resolvedSrc}
      fallbackSrc={drawn ? upload : upload || customCosFrame ? generatedFace : undefined}
      fallback={botInitial(bot.name)}
      cell={cell}
      pixelated={pixelated}
      dataAvatarState={customCosFrame ? customCosFrame.state : undefined}
      className={cn(customCosFrame?.accentClass, className)}
      style={style}
    />
  )
}

/** A bot on another computer, by the name its mail carried: its initial (its id, which its face is drawn
 *  from, and an upload stay on that computer). */
export function CarriedBotAvatar({
  name,
  className
}: {
  name: string
  className?: string
}): React.JSX.Element {
  return <BotAvatarTile src={null} fallback={botInitial(name)} className={className} />
}

/** The tile itself, for a picture not yet saved to a bot (the New bot dialog). */
export function BotAvatarTile({
  src,
  fallbackSrc,
  fallback,
  cell = false,
  pixelated = false,
  dataAvatarState,
  className,
  style
}: {
  src: string | null
  /** Backup image shown if `src` fails to load (e.g. generated SVG face). */
  fallbackSrc?: string | null
  fallback: React.ReactNode
  /** One tile of a group's mosaic, with subtle inner corners. */
  cell?: boolean
  /** Apply crisp `image-rendering: pixelated` scaling for pixel-cartoon sprites. */
  pixelated?: boolean
  /** Optional reactive state marker for Chief-of-Staff pixel avatars. */
  dataAvatarState?: ChiefOfStaffAvatarState
  className?: string
  style?: React.CSSProperties
}): React.JSX.Element {
  const [failedSrcs, setFailedSrcs] = useState<ReadonlySet<string>>(() => new Set())
  const displaySrc =
    src && !failedSrcs.has(src)
      ? src
      : fallbackSrc && !failedSrcs.has(fallbackSrc)
        ? fallbackSrc
        : null
  return (
    <span
      aria-hidden
      data-cos-avatar-state={dataAvatarState}
      style={style}
      className={cn(
        'relative flex size-6 shrink-0 items-center justify-center overflow-hidden border border-border bg-muted text-xs font-semibold text-foreground',
        cell ? 'rounded-[12%]' : 'rounded-[17%]',
        displaySrc && 'border-0 bg-transparent',
        className
      )}
    >
      {displaySrc ? (
        <img
          src={displaySrc}
          alt=""
          draggable={false}
          style={pixelated ? { imageRendering: 'pixelated' } : undefined}
          onError={() =>
            setFailedSrcs((prev) => {
              if (prev.has(displaySrc)) {
                return prev
              }
              const next = new Set(prev)
              next.add(displaySrc)
              return next
            })
          }
          className="size-full object-cover"
        />
      ) : (
        fallback
      )}
    </span>
  )
}
