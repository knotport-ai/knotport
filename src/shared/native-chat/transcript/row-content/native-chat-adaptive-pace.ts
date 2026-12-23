// The pace streamed text is put on screen at: it follows how much is waiting, so a large chunk
// speeds the text up instead of landing at once, and a slow stream still moves.

/** Characters a second a steady stream is drawn at. */
export const STREAMING_TEXT_SPEED = 110
/** The slowest pace, as a share of the speed above. */
export const STREAMING_TEXT_MIN_SPEED_SHARE = 0.4
/** Seconds of waiting text the pace keeps on its way to the screen. */
export const STREAMING_TEXT_LAG_S = 0.4
/** How quickly the pace turns towards its target, per second. */
export const STREAMING_TEXT_PACE_FOLLOW = 5
/** Once the stream ends, what is left is shown within this many seconds. */
export const STREAMING_TEXT_END_S = 0.3

export const STREAMING_TEXT_MIN_RATE = STREAMING_TEXT_MIN_SPEED_SHARE * STREAMING_TEXT_SPEED

/** The next rate (characters a second) for `backlog` waiting characters, `dt` seconds later. */
export function followStreamingTextPace(
  rate: number,
  backlog: number,
  dt: number,
  lagSeconds = STREAMING_TEXT_LAG_S,
  follow = STREAMING_TEXT_PACE_FOLLOW
): number {
  const target = Math.max(STREAMING_TEXT_MIN_RATE, backlog / lagSeconds)
  return rate + (target - rate) * Math.min(1, dt * follow)
}

/** Where an adaptively paced reveal has got to. */
export type NativeChatAdaptivePace = {
  /** Fractional position in the source; `shown` rounds it to whole words. */
  position: number
  rate: number
  at: number
  /** The rate that finishes what was left when the stream ended. */
  endRate?: number
}

export type NativeChatAdaptivePacing = { readonly ended: boolean }

/** Stable, so an effect can depend on them. */
export const STREAMING_TEXT_PACING: NativeChatAdaptivePacing = { ended: false }
export const ENDED_TEXT_PACING: NativeChatAdaptivePacing = { ended: true }

/** Moves the pace to `now`. `waitingSince` is when the oldest text not yet shown arrived, so time
 *  spent with nothing to show moves nothing. */
export function stepNativeChatAdaptivePace(
  previous: NativeChatAdaptivePace | undefined,
  {
    shown,
    length,
    waitingSince,
    now,
    ended
  }: NativeChatAdaptivePacing & {
    shown: number
    length: number
    waitingSince: number
    now: number
  }
): NativeChatAdaptivePace {
  const from = previous?.position ?? shown
  const dt = Math.max(0, now - Math.max(previous?.at ?? waitingSince, waitingSince)) / 1000
  const backlog = length - from
  const endRate = ended ? (previous?.endRate ?? backlog / STREAMING_TEXT_END_S) : undefined
  const followed = followStreamingTextPace(previous?.rate ?? STREAMING_TEXT_MIN_RATE, backlog, dt)
  const rate = Math.max(followed, endRate ?? 0)
  const position = from + rate * dt
  return {
    // Half a character short is there.
    position: position > length - 0.5 ? length : position,
    rate,
    at: now,
    ...(endRate === undefined ? {} : { endRate })
  }
}
