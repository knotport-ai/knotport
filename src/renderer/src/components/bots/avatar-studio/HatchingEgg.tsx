import { useEffect, useRef, useState } from 'react'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'
import { HatchingEggMotion } from './hatching-egg-motion'

const CRACK = 'M5.1 11.7 8.9 13.5 12 11.5 15.1 13.5 18.9 11.7'
const SHELL = `${CRACK}C19 12.3 19 13 19 13.7A7 7 0 0 1 5 13.7C5 13 5 12.3 5.1 11.7`
const LID = 'M5.1 11.7C5.9 7 8.7 3 12 3 15.3 3 18.1 7 18.9 11.7L15.1 13.5 12 11.5 8.9 13.5Z'

/** An egg in the menus' line style; `hatched` cracks it open on two eyes looking out. */
export function HatchingEgg({
  hatched,
  strokeWidth = 1.6,
  className
}: {
  hatched: boolean
  strokeWidth?: number
  className?: string
}): React.JSX.Element {
  const shell = useRef<SVGGElement>(null)
  const lid = useRef<SVGPathElement>(null)
  const eyes = useRef<SVGPathElement>(null)
  const [motion] = useState(() => new HatchingEggMotion())
  const reduceMotion = usePrefersReducedMotion()
  useEffect(() => {
    const draw = (): void => {
      const frame = motion.frame()
      shell.current?.setAttribute('transform', frame.shell)
      lid.current?.setAttribute('transform', frame.lid)
      eyes.current?.setAttribute('d', frame.eyes)
    }
    if (reduceMotion) {
      motion.settle(hatched)
      draw()
      return
    }
    motion.hatch(hatched)
    let last = performance.now()
    let request = 0
    const tick = (now: number): void => {
      motion.advance(now - last)
      last = now
      draw()
      if (!motion.resting) {
        request = requestAnimationFrame(tick)
      }
    }
    request = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(request)
  }, [motion, hatched, reduceMotion])
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={strokeWidth}
      data-hatched={hatched || undefined}
      className={cn('shrink-0 overflow-visible', className)}
    >
      {/* Its own attributes, not React's: the loop above writes them between renders. */}
      <g ref={shell} strokeWidth={strokeWidth}>
        <path d={SHELL} />
        <path ref={lid} d={LID} />
        <path ref={eyes} fill="currentColor" stroke="none" />
      </g>
    </svg>
  )
}
