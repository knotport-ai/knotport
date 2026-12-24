import React, { useCallback, useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import { handlePacedLoopStart } from '@/lib/window-activity/paced-loops'
import { readPrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import type { ChiefOfStaffAvatarState } from './chief-of-staff-avatar'
import './tomorrow-avatar.css'

const MAX_GAZE_DX = 2.8
const MAX_GAZE_DY = 2
const MIN_GAZE_SIZE_PX = 24

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export type TomorrowAvatarProps = {
  /** Live reactive state for Dawn Puff (`idle`, `working`, `needs-you`, `done`). */
  state?: ChiefOfStaffAvatarState
  /** Render slightly tighter corners when used as one tile inside a group mosaic. */
  cell?: boolean
  /** Disable subtle pointer gaze following when rendered in static previews. */
  disablePointerGaze?: boolean
  className?: string
  style?: React.CSSProperties
}

/**
 * Approved "Dawn Puff" personal Chief-of-Staff mascot for Tomorrow.
 * Pure SVG with a seamless open-bottom skirt, hand-free silhouette, matte charcoal backdrop,
 * 4 Grokbot-style reactive states, and subtle desktop pointer gaze following.
 */
export function TomorrowAvatar({
  state = 'idle',
  cell = false,
  disablePointerGaze = false,
  className,
  style
}: TomorrowAvatarProps): React.JSX.Element {
  const containerRef = useRef<HTMLSpanElement | null>(null)
  const [gaze, setGaze] = useState<{ x: number; y: number }>({ x: 0, y: 0 })

  const gazeActive = !disablePointerGaze && state !== 'working'

  useEffect(() => {
    if (!gazeActive && (gaze.x !== 0 || gaze.y !== 0)) {
      setGaze({ x: 0, y: 0 })
    }
  }, [gazeActive, gaze.x, gaze.y])

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLSpanElement>) => {
      if (!gazeActive || readPrefersReducedMotion()) {
        return
      }
      const node = containerRef.current
      if (!node) {
        return
      }
      const rect = node.getBoundingClientRect()
      if (rect.width < MIN_GAZE_SIZE_PX || rect.height < MIN_GAZE_SIZE_PX) {
        return
      }
      const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1
      const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1
      setGaze({
        x: Number(clamp(nx * MAX_GAZE_DX, -MAX_GAZE_DX, MAX_GAZE_DX).toFixed(2)),
        y: Number(clamp(ny * MAX_GAZE_DY, -MAX_GAZE_DY, MAX_GAZE_DY).toFixed(2))
      })
    },
    [gazeActive]
  )

  const handlePointerLeave = useCallback(() => {
    setGaze({ x: 0, y: 0 })
  }, [])

  const mergedStyle: React.CSSProperties = {
    ...style,
    ...({
      '--tomorrow-gaze-x': `${gazeActive ? gaze.x : 0}px`,
      '--tomorrow-gaze-y': `${gazeActive ? gaze.y : 0}px`
    } as React.CSSProperties)
  }

  return (
    <span
      ref={containerRef}
      aria-hidden
      data-tomorrow-avatar=""
      data-tomorrow-state={state}
      data-cos-avatar-state={state}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onAnimationStart={handlePacedLoopStart}
      style={mergedStyle}
      className={cn(
        'tomorrow-avatar relative flex size-6 shrink-0 items-center justify-center overflow-hidden select-none',
        cell ? 'rounded-[12%]' : 'rounded-[17%]',
        `tomorrow-avatar--${state}`,
        className
      )}
    >
      <svg viewBox="0 0 100 100" className="block h-full w-full" aria-hidden="true">
        <g className="tomorrow-body">
          {/* Sunrise sprout & orb on top */}
          <g className="tomorrow-motif">
            <circle className="tomorrow-halo" cx="56" cy="21" r="12" />
            <path
              className="tomorrow-stem"
              d="M44 37 Q48 26 55 22"
              fill="none"
              strokeWidth="3.6"
              strokeLinecap="round"
            />
            <circle className="tomorrow-beacon" cx="57" cy="21" r="6.2" strokeWidth="1.9" />
            <circle className="tomorrow-beacon-glint" cx="55.2" cy="19.2" r="1.7" />
            <path
              className="tomorrow-leaf"
              d="M47 30 Q39 25 40 20 Q47 21 49 28 Z"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          </g>

          {/* Seamless deep-skirted cloud fill (no side hand, extends past bottom & left, open-bottom outer stroke) */}
          <path
            className="tomorrow-cloud-base"
            d="M-20 130 L-20 82 C-12 68 2 60 15 58 C14 40 31 30 48 36 C62 30 78 42 75 58 C88 65 89 86 78 106 L78 130 Z"
          />
          <path
            className="tomorrow-cloud-warm"
            d="M48 37 C61 32 76 43 73 58 C85 65 86 86 76 106 L76 130 L62 130 L62 104 C72 87 72 68 63 60 C66 49 58 41 48 37 Z"
            opacity="0.9"
          />
          <path
            className="tomorrow-cloud-cool"
            d="M15 58 C16 47 23 39 33 36 C25 43 22 52 24 61 C14 65 8 78 8 104 L8 130 L-16 130 L-16 84 C-9 69 3 61 15 58 Z"
            opacity="0.62"
          />
          <path
            className="tomorrow-cloud-outline"
            d="M-14 78 C-7 66 4 60 15 58 C14 40 31 30 48 36 C62 30 78 42 75 58 C88 65 89 86 78 106 L78 128"
            fill="none"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Minimalist vertical black capsule eyes & rosy oval blush */}
          <g className="tomorrow-gaze">
            <g className="tomorrow-eyes-norm tomorrow-eyes-blink">
              <rect
                className="tomorrow-eye-capsule"
                x="21"
                y="59"
                width="7.6"
                height="14.8"
                rx="3.8"
                transform="rotate(10 24.8 66)"
              />
              <rect
                className="tomorrow-eye-capsule"
                x="44"
                y="64"
                width="7.6"
                height="14.8"
                rx="3.8"
                transform="rotate(10 47.8 71)"
              />
            </g>
            <g className="tomorrow-eyes-happy">
              <path
                className="tomorrow-eye-happy-arc"
                d="M19 67 Q25 59 30 69"
                fill="none"
                strokeWidth="4.2"
                strokeLinecap="round"
              />
              <path
                className="tomorrow-eye-happy-arc"
                d="M42 72 Q48 64 53 74"
                fill="none"
                strokeWidth="4.2"
                strokeLinecap="round"
              />
            </g>
            <ellipse
              className="tomorrow-blush"
              cx="14"
              cy="75"
              rx="6.4"
              ry="3.4"
              transform="rotate(10 14 75)"
              opacity="0.72"
            />
            <ellipse
              className="tomorrow-blush"
              cx="52"
              cy="82"
              rx="6.4"
              ry="3.4"
              transform="rotate(10 52 82)"
              opacity="0.72"
            />
          </g>
        </g>
        <g className="tomorrow-radar">
          <circle className="tomorrow-radar-cyan" cx="77" cy="22" r="2.3" />
          <circle className="tomorrow-radar-pink" cx="84" cy="30" r="1.6" />
        </g>
        <path
          className="tomorrow-spark"
          d="M80 18 L82 12 L84 18 L90 20 L84 22 L82 28 L80 22 L74 20 Z"
        />
      </svg>
    </span>
  )
}
