import type { AgentLoaderState } from '../../../../../../shared/native-chat/transcript/turns/native-chat-loader-state'
import { loaderStateCurve, measureLoaderCurve, type LoaderCurve } from './rose-curve'
import {
  LOADER_FADE_OUT_MS,
  LOADER_FOLLOW_RATE,
  LOADER_FOLLOW_RATE_DONE,
  LOADER_FOLLOW_RATE_ERROR,
  LOADER_MARK_DELAY_MS,
  LOADER_MARK_LEAVE_MS,
  LOADER_MARK_WRITE_MS,
  LOADER_MORPH_MS,
  LOADER_PACE,
  LOADER_REST_ANGLE,
  LOADER_REST_RATE,
  LOADER_RETURN_MS,
  LOADER_SHAKE_DECAY,
  LOADER_SHAKE_HZ,
  LOADER_SHAKE_MS,
  LOADER_SHAKE_UNITS,
  type LoaderLiveState,
  type LoaderPace
} from './semantic-loader-tokens'

export type LoaderMark = 'tick' | 'cross'

export type LoaderMotion = {
  state: AgentLoaderState
  /** The shape on screen, or the one last shown under a mark. */
  live: LoaderLiveState
  reduced: boolean
  pace: LoaderPace
  curve: LoaderCurve
  lengths: Float64Array
  morph: { from: LoaderCurve; ms: number } | null
  /** Share of the lap the head has reached. */
  head: number
  angle: number
  /** 0..1, drawn as a paler opaque tone and never as alpha. */
  visibility: number
  mark: LoaderMark | null
  markVisibility: number
  /** Time since the loader settled. */
  settledMs: number
}

export const easeOutCubic = (share: number): number => 1 - (1 - share) ** 3

const isLive = (state: AgentLoaderState): state is LoaderLiveState => state in LOADER_PACE

function markOf(state: AgentLoaderState): LoaderMark | null {
  return state === 'done' ? 'tick' : state === 'error' ? 'cross' : null
}

/** `settled` is a state the loader is mounted in, so its mark is already drawn. */
export function createLoaderMotion(state: AgentLoaderState, reduced: boolean): LoaderMotion {
  const live = isLive(state) ? state : 'thinking'
  const curve = new Float64Array(loaderStateCurve(live))
  const settled = !isLive(state)
  return {
    state,
    live,
    reduced,
    pace: { ...LOADER_PACE[live] },
    curve,
    lengths: measureLoaderCurve(curve),
    morph: null,
    head: 0.18,
    angle: 0,
    visibility: settled ? 0 : 1,
    mark: markOf(state),
    markVisibility: settled ? 1 : 0,
    settledMs: settled ? Number.POSITIVE_INFINITY : 0
  }
}

export function setLoaderMotionState(motion: LoaderMotion, next: AgentLoaderState): void {
  if (next === motion.state) {
    return
  }
  motion.state = next
  if (!isLive(next)) {
    motion.mark = markOf(next)
    motion.markVisibility = motion.mark === null ? 0 : 1
    motion.settledMs = 0
    return
  }
  motion.live = next
  if (motion.reduced) {
    motion.curve = new Float64Array(loaderStateCurve(next))
    motion.lengths = measureLoaderCurve(motion.curve)
    motion.morph = null
    return
  }
  motion.morph = { from: new Float64Array(motion.curve), ms: 0 }
}

/** Live loaders always move; a settled one stops once its fade, mark and shake are over. */
export function loaderMotionActive(motion: LoaderMotion): boolean {
  if (motion.reduced) {
    return false
  }
  if (isLive(motion.state)) {
    return true
  }
  return (
    motion.settledMs <
    (motion.mark === null
      ? LOADER_FADE_OUT_MS
      : LOADER_MARK_DELAY_MS +
        LOADER_MARK_WRITE_MS +
        (motion.mark === 'cross' ? LOADER_SHAKE_MS : 0))
  )
}

function stepMorph(motion: LoaderMotion, ms: number): void {
  if (!motion.morph) {
    return
  }
  motion.morph.ms += ms
  const share = easeOutCubic(Math.min(1, motion.morph.ms / LOADER_MORPH_MS))
  const { from } = motion.morph
  const to = loaderStateCurve(motion.live)
  for (let i = 0; i < to.length; i++) {
    motion.curve[i] = from[i]! + (to[i]! - from[i]!) * share
  }
  if (motion.morph.ms >= LOADER_MORPH_MS) {
    motion.curve.set(to)
    motion.morph = null
  }
  // Measured as drawn, so the head keeps its pace while the shape changes under it.
  measureLoaderCurve(motion.curve, motion.lengths)
}

function stepVisibility(motion: LoaderMotion, ms: number): void {
  if (isLive(motion.state)) {
    motion.markVisibility = Math.max(0, motion.markVisibility - ms / LOADER_MARK_LEAVE_MS)
    motion.visibility = Math.min(1, motion.visibility + ms / LOADER_RETURN_MS)
    return
  }
  motion.settledMs += ms
  motion.visibility = Math.max(0, motion.visibility - ms / LOADER_FADE_OUT_MS)
}

export function stepLoaderMotion(motion: LoaderMotion, seconds: number): void {
  const live = isLive(motion.state)
  const { pace } = motion
  const target = live ? LOADER_PACE[motion.live] : { ...pace, speed: 0, spin: 0 }
  if (motion.reduced) {
    Object.assign(pace, target)
    motion.visibility = live ? 1 : 0
    motion.markVisibility = live || motion.mark === null ? 0 : 1
    motion.settledMs = live ? 0 : Number.POSITIVE_INFINITY
    return
  }
  const rate =
    motion.state === 'error'
      ? LOADER_FOLLOW_RATE_ERROR
      : motion.state === 'done'
        ? LOADER_FOLLOW_RATE_DONE
        : LOADER_FOLLOW_RATE
  const follow = Math.min(1, seconds * rate)
  pace.speed += (target.speed - pace.speed) * follow
  pace.spin += (target.spin - pace.spin) * follow
  pace.trail += (target.trail - pace.trail) * follow
  pace.guide += (target.guide - pace.guide) * follow
  stepVisibility(motion, seconds * 1000)
  stepMorph(motion, seconds * 1000)
  motion.head = (motion.head + (pace.speed * seconds) / motion.lengths.at(-1)!) % 1
  motion.angle += pace.spin * seconds
  if (target.spin === 0) {
    const repeat = LOADER_REST_ANGLE[motion.live]
    const rest = Math.round(motion.angle / repeat) * repeat
    motion.angle += (rest - motion.angle) * Math.min(1, seconds * LOADER_REST_RATE)
  }
}

/** Share of the mark written so far. */
export function loaderMarkProgress(motion: LoaderMotion): number {
  if (motion.reduced) {
    return 1
  }
  return Math.min(1, Math.max(0, (motion.settledMs - LOADER_MARK_DELAY_MS) / LOADER_MARK_WRITE_MS))
}

/** Sideways offset of the cross, in units; it starts once the cross is drawn. */
export function loaderShakeOffset(motion: LoaderMotion): number {
  const seconds = (motion.settledMs - LOADER_MARK_DELAY_MS - LOADER_MARK_WRITE_MS) / 1000
  if (motion.reduced || motion.mark !== 'cross' || !(seconds > 0) || !Number.isFinite(seconds)) {
    return 0
  }
  return (
    LOADER_SHAKE_UNITS *
    Math.sin(2 * Math.PI * LOADER_SHAKE_HZ * seconds) *
    Math.exp(-LOADER_SHAKE_DECAY * seconds)
  )
}
