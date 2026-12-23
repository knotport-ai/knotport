import type { AgentLoaderState } from '../../../../../../shared/native-chat/transcript/turns/native-chat-loader-state'

/** The loader is drawn in a 64-unit square centred on (32, 32); no curve leaves the radius. */
export const LOADER_BOX_UNITS = 64
export const LOADER_RADIUS_UNITS = 26
/** Every curve is resampled to this many points, evenly by arc length, so any two morph point to point. */
export const LOADER_CURVE_POINTS = 240

export type LoaderLiveState = Extract<AgentLoaderState, 'thinking' | 'working' | 'waiting'>

export type LoaderPace = {
  /** Units a second along the curve. */
  speed: number
  /** Radians a second. */
  spin: number
  /** Share of the curve. */
  trail: number
  /** Strength of the faint whole curve. */
  guide: number
}

export const LOADER_PACE: Record<LoaderLiveState, LoaderPace> = {
  thinking: { speed: 60, spin: 0, trail: 0.28, guide: 1 },
  working: { speed: 96, spin: 0.9, trail: 0.22, guide: 1 },
  waiting: { speed: 26, spin: 0, trail: 0.42, guide: 0.6 }
}

/** k of r = 26 cos(kθ): 3, 5 and 4 petals. */
export const LOADER_ROSE_K: Record<LoaderLiveState, number> = {
  thinking: 3,
  working: 5,
  waiting: 2
}

/** The angle each rose repeats at, which a shape no longer turning settles to. */
export const LOADER_REST_ANGLE: Record<LoaderLiveState, number> = {
  thinking: (Math.PI * 2) / 3,
  working: (Math.PI * 2) / 5,
  waiting: (Math.PI * 2) / 4
}

export const LOADER_GUIDE_WIDTH = 2.8
export const LOADER_GUIDE_TONE = 0.16
export const LOADER_HEAD_WIDTH = 5.2
export const LOADER_TONE_CURVE = 1.6
export const LOADER_WIDTH_CURVE = 1.1

/** Pace follows a change of state at min(1, dt * rate) a frame. */
export const LOADER_FOLLOW_RATE = 7
export const LOADER_FOLLOW_RATE_ERROR = 16
export const LOADER_FOLLOW_RATE_DONE = 4
export const LOADER_REST_RATE = 3

export const LOADER_MORPH_MS = 520
export const LOADER_FADE_OUT_MS = 240
export const LOADER_RETURN_MS = 240
export const LOADER_MARK_DELAY_MS = 140
export const LOADER_MARK_WRITE_MS = 420
export const LOADER_MARK_LEAVE_MS = 160
export const LOADER_MARK_WIDTH = 4.8

/** The cross shakes sideways by 1.6 sin(2π·7t) e^(-7t) once it is drawn. */
export const LOADER_SHAKE_UNITS = 1.6
export const LOADER_SHAKE_HZ = 7
export const LOADER_SHAKE_DECAY = 7
/** By then the shake is under a hundredth of a unit, so the loader can stop drawing. */
export const LOADER_SHAKE_MS = 750

type LoaderPoint = readonly [number, number]
export const LOADER_TICK: readonly (readonly LoaderPoint[])[] = [
  [
    [17, 33],
    [27, 43],
    [47, 22]
  ]
]
export const LOADER_CROSS: readonly (readonly LoaderPoint[])[] = [
  [
    [21, 21],
    [43, 43]
  ],
  [
    [43, 21],
    [21, 43]
  ]
]
