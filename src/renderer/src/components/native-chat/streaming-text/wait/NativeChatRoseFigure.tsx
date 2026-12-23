import { useEffect, useRef } from 'react'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { observeTranscriptVisibility } from '../../media/images/native-chat-image-visibility'
import {
  ROSE_RADIUS,
  ROSE_SIZE,
  ROSE_SPEED_RAD_S,
  ROSE_TAIL_RAD,
  ROSE_TAIL_SEGMENTS,
  ROSE_TRACK_OPACITY,
  ROSE_TRACK_WIDTH
} from '../streaming-text-defaults'
import { streamingTextFrameLoop } from '../streaming-text-frame-loop'

const TRACK_STEPS = 160
/** The still figure's light sits here, along the first petal. */
const STILL_SECONDS = 0.8

function rosePoint(theta: number): [number, number] {
  const radius = ROSE_RADIUS * Math.cos(3 * theta)
  const center = ROSE_SIZE / 2
  return [center + radius * Math.cos(theta), center + radius * Math.sin(theta)]
}

function drawRose(canvas: HTMLCanvasElement, seconds: number): void {
  const context = canvas.getContext('2d')
  if (!context) {
    return
  }
  const pixels = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio))
  if (canvas.width !== pixels) {
    canvas.width = pixels
    canvas.height = pixels
  }
  const scale = pixels / ROSE_SIZE
  context.setTransform(scale, 0, 0, scale, 0, 0)
  context.clearRect(0, 0, ROSE_SIZE, ROSE_SIZE)
  context.strokeStyle = getComputedStyle(canvas).color
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.globalAlpha = ROSE_TRACK_OPACITY
  context.lineWidth = ROSE_TRACK_WIDTH
  context.beginPath()
  // Half a turn closes a three-petal rose.
  for (let step = 0; step <= TRACK_STEPS; step++) {
    context.lineTo(...rosePoint((Math.PI * step) / TRACK_STEPS))
  }
  context.stroke()
  const tail = seconds * ROSE_SPEED_RAD_S - ROSE_TAIL_RAD
  for (let segment = 1; segment <= ROSE_TAIL_SEGMENTS; segment++) {
    const s = segment / ROSE_TAIL_SEGMENTS
    context.globalAlpha = s ** 1.8
    context.lineWidth = 0.4 + 7 * s ** 0.9
    context.beginPath()
    context.moveTo(...rosePoint(tail + (ROSE_TAIL_RAD * (segment - 1)) / ROSE_TAIL_SEGMENTS))
    context.lineTo(...rosePoint(tail + ROSE_TAIL_RAD * s))
    context.stroke()
  }
}

/** A light running round the rose r = cos 3θ, in the text's color. Still with reduced motion, and
 *  drawn only while it is on screen. */
export function NativeChatRoseFigure({ className }: { className?: string }): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const still = usePrefersReducedMotion()
  useEffect(() => {
    const element = canvas.current
    if (!element) {
      return
    }
    if (still) {
      drawRose(element, STILL_SECONDS)
      return
    }
    let frame: number | undefined
    const draw = (at: number): void => {
      drawRose(element, at / 1000)
      frame = streamingTextFrameLoop.request(draw)
    }
    const stop = (): void => {
      if (frame !== undefined) {
        streamingTextFrameLoop.cancel(frame)
        frame = undefined
      }
    }
    const unobserve = observeTranscriptVisibility(element, (visible) => {
      stop()
      if (visible) {
        frame = streamingTextFrameLoop.request(draw)
      }
    })
    return () => {
      unobserve()
      stop()
    }
  }, [still])
  return <canvas ref={canvas} aria-hidden="true" className={className} />
}
