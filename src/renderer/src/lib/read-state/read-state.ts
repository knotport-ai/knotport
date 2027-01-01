// What a screen knows about something it asked a computer for: `loading`, `away` (it can't be asked
// now), `failed`, or `ready`. The value is only inside `ready`, so "none yet" or a count can't be drawn
// from an answer nobody has. A failure holds its retry and none of the error's text.
export type { ReadFailure, ReadState } from './make-read-state'
