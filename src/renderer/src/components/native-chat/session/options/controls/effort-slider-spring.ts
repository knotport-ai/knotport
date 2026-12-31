// The physics behind the effort slider's thumb: one state stepped in small fixed slices, so the motion
// is the same at 60Hz and 120Hz.

type Spec = { stiffness: number; damping: number }

/** Lands on a stop: underdamped (ratio 0.51), so the thumb runs past it once and settles back. */
export const SETTLE_SPRING: Spec = { stiffness: 420, damping: 21 }
const PRESS_SPRING: Spec = { stiffness: 520, damping: 26 }
const READOUT_SPRING: Spec = { stiffness: 480, damping: 24 }

const SUBSTEP = 1 / 240
/** A stalled tab resumes from where it was instead of jumping. */
const MAX_FRAME = 0.032
/** How far, as a share of the track, the thumb gives past either end. */
const END_GIVE = 0.026
/** A pointer far outside the track pulls no harder than one just past its end. */
const MAX_PULL = 0.12
/** How long the thumb's speed takes to build under a moving pointer, and to fade under a still one. */
const POINTER_SPEED_TIME = 0.04
/** A flick carries no more speed than this (tracks a second) into the settling spring. */
const MAX_POINTER_SPEED = 3
/** The speed the readout gets when the thumb crosses a stop. */
const READOUT_KICK = 4.2

export type EffortSliderSpring = {
  /** 0 at the first stop, 1 at the last; past them while an end gives. */
  position: number
  velocity: number
  target: number
  /** 0 at rest, 1 while held. */
  press: number
  pressVelocity: number
  readout: number
  readoutVelocity: number
  /** Pressed: the thumb swells, and springs toward the pointer until it moves. */
  held: boolean
  /** The pointer has moved: the thumb is wherever it is. */
  tracking: boolean
}

export const restingEffortSlider = (position: number): EffortSliderSpring => ({
  position,
  velocity: 0,
  target: position,
  press: 0,
  pressVelocity: 0,
  readout: 0,
  readoutVelocity: 0,
  held: false,
  tracking: false
})

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value))

/** Past an end the thumb follows less and less, and never leaves the control. */
export function rubberBand(position: number): number {
  const give = (past: number): number => END_GIVE * (1 - Math.exp(-past / END_GIVE))
  return position < 0 ? -give(-position) : position > 1 ? 1 + give(position - 1) : position
}

export const effortPointerTarget = (ratio: number): number => clamp(ratio, -MAX_PULL, 1 + MAX_PULL)

export function nearestEffortStop(position: number, count: number): number {
  return Math.round(clamp(position, 0, 1) * (count - 1))
}

export const kickEffortReadout = (state: EffortSliderSpring): void => {
  state.readoutVelocity = READOUT_KICK
}

/** Puts the thumb under the pointer at once; only its speed, which shapes it, is smoothed. */
export function trackEffortPointer(
  state: EffortSliderSpring,
  ratio: number,
  seconds: number
): void {
  const next = effortPointerTarget(ratio)
  // The first move ends the spring toward the press, whose remaining distance is not pointer speed.
  const speed = state.tracking ? (next - state.position) / Math.max(seconds, 0.001) : 0
  const share = state.tracking ? 1 - Math.exp(-seconds / POINTER_SPEED_TIME) : 1
  state.velocity = clamp(
    state.velocity + (speed - state.velocity) * share,
    -MAX_POINTER_SPEED,
    MAX_POINTER_SPEED
  )
  state.position = next
  state.target = next
  state.tracking = true
}

export function stepEffortSlider(state: EffortSliderSpring, seconds: number): void {
  const held = state.held ? 1 : 0
  for (let left = clamp(seconds, 0, MAX_FRAME); left > 1e-9; left -= SUBSTEP) {
    const dt = Math.min(SUBSTEP, left)
    if (state.tracking) {
      state.velocity *= Math.exp(-dt / POINTER_SPEED_TIME)
    } else {
      state.velocity +=
        ((state.target - state.position) * SETTLE_SPRING.stiffness -
          state.velocity * SETTLE_SPRING.damping) *
        dt
      state.position += state.velocity * dt
    }
    state.pressVelocity +=
      ((held - state.press) * PRESS_SPRING.stiffness - state.pressVelocity * PRESS_SPRING.damping) *
      dt
    state.press += state.pressVelocity * dt
    state.readoutVelocity +=
      (-state.readout * READOUT_SPRING.stiffness - state.readoutVelocity * READOUT_SPRING.damping) *
      dt
    state.readout += state.readoutVelocity * dt
  }
}

export function effortSliderSettled(state: EffortSliderSpring): boolean {
  return (
    !state.held &&
    Math.abs(state.target - state.position) < 0.0005 &&
    Math.abs(state.velocity) < 0.005 &&
    Math.abs(state.press) < 0.002 &&
    Math.abs(state.pressVelocity) < 0.02 &&
    Math.abs(state.readout) < 0.002 &&
    Math.abs(state.readoutVelocity) < 0.02
  )
}

/** What the state looks like: where the thumb is, and how far it and the track are squashed. */
export function effortSliderShape(state: EffortSliderSpring) {
  const position = rubberBand(state.position)
  const speed = Math.min(1, Math.abs(state.velocity) * 0.22)
  const held = 1 + state.press * 0.14
  const past = Math.max(0, -position, position - 1)
  return {
    position,
    thumbX: held * (1 + speed * 0.26),
    thumbY: held * (1 - speed * 0.14),
    trackX: 1 + past * 0.7,
    trackY: 1 + state.press * 0.28,
    readout: 1 + Math.max(0, state.readout) * 0.08
  }
}
