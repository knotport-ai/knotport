// The picture being chosen, large: the look itself, or an egg that broods while an agent draws the next
// one and hatches into it.
import { useEffect, useState } from 'react'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'
import type { AvatarLook } from './avatar-look'
import { AvatarLookTile } from './AvatarLookTile'
import { HatchingEgg } from './HatchingEgg'
import './avatar-stage.css'

const HATCH_MS = 620

export function AvatarStage({
  look,
  drawing,
  className
}: {
  /** Null while the first one is drawn. */
  look: AvatarLook | null
  drawing: boolean
  className?: string
}): React.JSX.Element | null {
  const reduceMotion = usePrefersReducedMotion()
  const [shown, setShown] = useState({ look, landings: 0 })
  const [egg, setEgg] = useState<'none' | 'brooding' | 'hatching'>(drawing ? 'brooding' : 'none')
  if (shown.look !== look) {
    setShown({ look, landings: shown.landings + 1 })
  }
  if (drawing && egg !== 'brooding') {
    setEgg('brooding')
  }
  if (!drawing && egg === 'brooding') {
    // Stopped or failed: the picture it left is back at once.
    setEgg(shown.look === look || reduceMotion ? 'none' : 'hatching')
  }
  useEffect(() => {
    if (egg !== 'hatching') {
      return
    }
    const timer = setTimeout(() => setEgg('none'), HATCH_MS)
    return () => clearTimeout(timer)
  }, [egg])
  if (egg !== 'none') {
    return (
      <span
        aria-hidden
        data-avatar-drawing={egg}
        className={cn('flex shrink-0 items-center justify-center text-foreground', className)}
      >
        <HatchingEgg
          hatched={egg === 'hatching'}
          strokeWidth={1.1}
          className={cn('size-[64%]', egg === 'brooding' && 'avatar-brooding')}
        />
      </span>
    )
  }
  return look ? (
    <AvatarLookTile
      key={shown.landings}
      look={look}
      moving
      greets={shown.landings > 0}
      className={cn(shown.landings > 0 && 'avatar-landing', className)}
    />
  ) : null
}
