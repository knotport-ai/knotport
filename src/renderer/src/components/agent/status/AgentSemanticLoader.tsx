import { useLayoutEffect, useRef } from 'react'
import type { AgentLoaderState } from '../../../../../shared/native-chat/transcript/turns/native-chat-loader-state'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'
import { joinFrameLoop, type FrameLoopHandle } from './semantic-loader/animation-frame-loop'
import { onLoaderThemeChange, readLoaderInk } from './semantic-loader/loader-ink'
import {
  createLoaderMotion,
  loaderMotionActive,
  setLoaderMotionState,
  stepLoaderMotion,
  type LoaderMotion
} from './semantic-loader/semantic-loader-motion'
import { paintLoader } from './semantic-loader/semantic-loader-paint'

/** 1.5x a 14px label. */
const DEFAULT_SIZE = 21
const SMALLEST_DENSITY = 2
/** A figure this small and slow reads the same at half the usual rate, and each frame uploads its canvas. */
const FRAMES_PER_SECOND = 30

type Drawing = {
  motion: LoaderMotion
  show: (state: AgentLoaderState) => void
}

function startDrawing(
  canvas: HTMLCanvasElement,
  state: AgentLoaderState,
  size: number,
  reduced: boolean
): { drawing: Drawing; stop: () => void } {
  const motion = createLoaderMotion(state, reduced)
  const context = canvas.getContext('2d')
  let ink = readLoaderInk(canvas)
  let loop: FrameLoopHandle | null = null
  const paint = (): void => {
    if (!context || !ink) {
      return
    }
    // Read per frame: a window dragged to another screen, or zoomed, changes density.
    const pixels = Math.round(size * Math.max(SMALLEST_DENSITY, window.devicePixelRatio || 1))
    if (canvas.width !== pixels) {
      canvas.width = pixels
      canvas.height = pixels
    }
    paintLoader(context, pixels, motion, ink)
  }
  stepLoaderMotion(motion, 0)
  paint()
  if (!reduced) {
    loop = joinFrameLoop(
      canvas,
      (seconds) => {
        stepLoaderMotion(motion, seconds)
        paint()
        return loaderMotionActive(motion)
      },
      FRAMES_PER_SECOND
    )
  }
  const stopTheme = onLoaderThemeChange(() => {
    ink = readLoaderInk(canvas)
    paint()
  })
  return {
    drawing: {
      motion,
      show: (next) => {
        setLoaderMotionState(motion, next)
        if (loop) {
          loop.wake()
          return
        }
        stepLoaderMotion(motion, 0)
        paint()
      }
    },
    stop: () => {
      loop?.stop()
      stopTheme()
    }
  }
}

/** The turn-level progress figure, in its text colour: a rose whose petals and pace say what the agent is doing, then a tick or a cross.
 *  Give it `label` only where no visible text beside it says the same. */
export function AgentSemanticLoader({
  state,
  size = DEFAULT_SIZE,
  label,
  className
}: {
  state: AgentLoaderState
  size?: number
  label?: string
  className?: string
}): React.JSX.Element {
  const reduced = usePrefersReducedMotion()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawingRef = useRef<Drawing | null>(null)
  const stateRef = useRef(state)
  useLayoutEffect(() => {
    stateRef.current = state
    drawingRef.current?.show(state)
  }, [state])
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }
    const { drawing, stop } = startDrawing(canvas, stateRef.current, size, reduced)
    drawingRef.current = drawing
    return () => {
      drawingRef.current = null
      stop()
    }
  }, [size, reduced])
  return (
    <span
      data-agent-semantic-loader={state}
      {...(label ? { role: 'status', 'aria-live': 'polite' as const } : {})}
      className={cn('inline-flex shrink-0 text-foreground', className)}
      style={{ width: size, height: size }}
    >
      <canvas ref={canvasRef} aria-hidden="true" className="size-full" />
      {label ? <span className="sr-only">{label}</span> : null}
    </span>
  )
}
