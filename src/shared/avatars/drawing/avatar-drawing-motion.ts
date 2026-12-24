// The five things a drawn avatar does, written once for every character. Every animation in a state
// divides that state's loop, so a loop recorded as stills restarts without a jump.

export type AvatarDrawingState = 'idle' | 'thinking' | 'working' | 'needs-you' | 'happy'

/** Seconds after which a state's motion starts over. */
export const AVATAR_LOOP_SECONDS: Record<AvatarDrawingState, number> = {
  idle: 8,
  thinking: 4,
  working: 3,
  'needs-you': 2,
  happy: 1.6
}

/** The moment that stands for a state when nothing may move. */
export const AVATAR_STILL_SECONDS: Record<AvatarDrawingState, number> = {
  idle: 0,
  thinking: 1,
  working: 0.75,
  'needs-you': 1.2,
  happy: 0.36
}

type Motion = { frames: string; seconds: number; delay?: number; easing?: string }
export type AvatarMotionPart = 'all' | 'head' | 'back' | 'ears' | 'gaze' | 'eye' | 'hair' | 'prop'

const REST = 'transform:none'
const move = (x: number, y: number): string => `transform:translate(${x}px,${y}px)`
const turn = (degrees: number): string => `transform:rotate(${degrees}deg)`
const sway = (from: number, to: number): string => `0%,100%{${turn(from)}}50%{${turn(to)}}`

const BLINK = `0%,93%,100%{${REST}}96%{transform:scaleY(.1)}`
const FLICK = sway(-1, 1)
const HANG = sway(0.7, -0.7)
const RIDE = `0%,100%{${REST}}50%{${move(0, -0.7)}}`

const IDLE: Partial<Record<AvatarMotionPart, Motion>> = {
  all: { frames: `0%,100%{${REST}}50%{${move(1.2, -1.8)}}`, seconds: 4 },
  head: { frames: sway(-1.3, 1.3), seconds: 8 },
  eye: { frames: BLINK, seconds: 4, easing: 'linear' },
  gaze: {
    frames: `0%,30%,100%{${REST}}37%,58%{${move(2.2, -0.6)}}66%,88%{${move(-1.8, 0.4)}}`,
    seconds: 8
  },
  hair: { frames: HANG, seconds: 8, delay: -0.5 },
  back: { frames: sway(1, -1), seconds: 8, delay: -0.9 },
  ears: {
    frames: `0%,58%,70%,100%{${REST}}61%,66%{${turn(1.8)}}63.5%{${turn(-1)}}`,
    seconds: 8
  },
  prop: { frames: RIDE, seconds: 4, delay: -0.3 }
}

/** Heights and turns are in the style's own 120-unit tile. */
export const AVATAR_MOTION: Record<
  AvatarDrawingState,
  Partial<Record<AvatarMotionPart, Motion>>
> = {
  idle: IDLE,
  thinking: {
    ...IDLE,
    head: { frames: sway(-5, -8), seconds: 4 },
    gaze: { frames: `0%,100%{${move(2.6, -3.4)}}50%{${move(-1.6, -3.4)}}`, seconds: 4 },
    hair: { frames: HANG, seconds: 4, delay: -0.5 },
    back: { frames: sway(1, -1), seconds: 4, delay: -0.9 },
    ears: { ...IDLE.ears!, seconds: 4 }
  },
  working: {
    all: { frames: `0%,100%{${move(-0.4, 2.4)}}50%{${move(0.8, -1)}}`, seconds: 0.75 },
    head: { frames: sway(1, 3.4), seconds: 1.5 },
    eye: {
      frames: '0%,92%,100%{transform:scaleY(.74)}96%{transform:scaleY(.1)}',
      seconds: 3,
      easing: 'linear'
    },
    gaze: { frames: `0%,100%{${move(-2.4, 2.2)}}50%{${move(2.4, 2.2)}}`, seconds: 1.5 },
    hair: { frames: HANG, seconds: 0.75 },
    back: { frames: sway(1, -1), seconds: 1.5, delay: -0.2 },
    ears: { frames: FLICK, seconds: 0.75 },
    prop: { frames: RIDE, seconds: 0.75 }
  },
  'needs-you': {
    all: {
      frames: `0%,52%,100%{${REST}}8%{${move(-2, 4)}}22%{${move(4, -8)}}38%{${move(-0.6, 1)}}`,
      seconds: 2,
      easing: 'cubic-bezier(.3,.7,.3,1)'
    },
    head: { frames: `0%,100%{${turn(-1)}}25%{${turn(3.5)}}`, seconds: 2 },
    eye: {
      frames: '0%,84%,100%{transform:scale(1.14,1.12)}90%{transform:scale(1.14,.1)}',
      seconds: 2
    },
    hair: { frames: HANG, seconds: 2 },
    back: { frames: sway(1, -1), seconds: 2, delay: -0.3 },
    ears: {
      frames: `0%,50%,100%{${REST}}14%,30%{${turn(2.4)}}22%{${turn(-2)}}`,
      seconds: 2
    },
    prop: { frames: RIDE, seconds: 2 }
  },
  happy: {
    all: {
      frames: `0%,100%{${move(-1, 3)}}45%{${move(1.5, -6)}}`,
      seconds: 0.8,
      easing: 'cubic-bezier(.4,0,.4,1)'
    },
    head: { frames: sway(-4.5, 4), seconds: 1.6 },
    eye: { frames: `0%,100%{${REST}}50%{transform:scale(1.06,.9)}`, seconds: 1.6 },
    hair: { frames: HANG, seconds: 0.8 },
    back: { frames: sway(1, -1), seconds: 1.6 },
    ears: { frames: FLICK, seconds: 0.8 },
    prop: { frames: RIDE, seconds: 0.8 }
  }
}
