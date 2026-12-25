// When the drum rests as its quiet strip and when it wakes into the full drum. It wakes at once for
// any reason the reader is at it, and rests again only a moment after the last one lets go, so a
// pointer that slips off the rail and straight back does not flicker it.

export type TimelineDrumWakeReason = 'pointer' | 'press' | 'focus' | 'search'

export const TIMELINE_DRUM_REST_DELAY_MS = 240

export class TimelineDrumWake {
  private readonly reasons = new Set<TimelineDrumWakeReason>()
  private awake = false
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly onChange: (awake: boolean) => void) {}

  hold(reason: TimelineDrumWakeReason, held: boolean): void {
    if (held) {
      this.reasons.add(reason)
    } else {
      this.reasons.delete(reason)
    }
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.reasons.size > 0) {
      this.set(true)
    } else if (this.awake) {
      this.timer = setTimeout(() => this.set(false), TIMELINE_DRUM_REST_DELAY_MS)
    }
  }

  dispose(): void {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  private set(awake: boolean): void {
    if (awake !== this.awake) {
      this.awake = awake
      this.onChange(awake)
    }
  }
}
