import {
  clamp,
  drumIndexAtY,
  drumPxPerMessage,
  drumScrubGain,
  type DrumShape
} from './timeline-drum-geometry'

/** A press that moves this far is a scrub; any less is a click. */
export const POINTER_REST_PX = 3

/** A press on the drum: where between messages it has pulled the reader. */
export class TimelineDrag {
  /** A scrub, no longer a click. */
  moved = false
  place: number
  private lastY: number

  constructor(
    private readonly startY: number,
    drum: DrumShape
  ) {
    this.lastY = startY
    this.place = drumIndexAtY(startY, drum.count, drum.radius)
  }

  /** True while it scrubs. */
  to(x: number, y: number, { count, radius }: DrumShape): boolean {
    const step = (y - this.lastY) / drumPxPerMessage(this.place, count, radius)
    this.lastY = y
    this.place = clamp(this.place + step * drumScrubGain(x), 0, count - 1)
    this.moved ||= Math.abs(y - this.startY) > POINTER_REST_PX
    return this.moved
  }
}
