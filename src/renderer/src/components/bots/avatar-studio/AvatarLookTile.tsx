// A look on offer; a drawing plays live while it may move.
import { useEffect, useMemo, useState } from 'react'
import { animatedAvatarSrc } from '../../../../../shared/avatars/drawing/animated-avatar'
import type { AvatarDrawingState } from '../../../../../shared/avatars/drawing/avatar-drawing-motion'
import { BotAvatarTile } from '../BotAvatar'
import { useFaceMoves } from '../use-face-moves'
import { lookSrc, type AvatarLook } from './avatar-look'

const GREETING_MS = 1500

export function AvatarLookTile({
  look,
  moving = false,
  greets = false,
  className
}: {
  look: AvatarLook
  moving?: boolean
  /** Glad to be here for a moment before it settles. */
  greets?: boolean
  className?: string
}): React.JSX.Element {
  const [state, setState] = useState<AvatarDrawingState>(greets ? 'happy' : 'idle')
  useEffect(() => {
    const timer = setTimeout(() => setState('idle'), GREETING_MS)
    return () => clearTimeout(timer)
  }, [])
  const moves = useFaceMoves(moving && look.kind === 'drawing')
  const src = useMemo(
    () =>
      moves && look.kind === 'drawing' ? animatedAvatarSrc(look.drawing, state) : lookSrc(look),
    [look, state, moves]
  )
  return <BotAvatarTile src={src} fallback={null} className={className} />
}
