import { describe, expect, it } from 'vitest'
import {
  PRINTED_STEPS_LIMIT,
  PRINTED_STEPS_SHOWN,
  foldedStepsAfterGrowth,
  foldedStepsAtFirst
} from './native-chat-printed-steps'

describe('printed steps', () => {
  it('opens a short run whole and a long one on its newest steps, summary included', () => {
    expect(foldedStepsAtFirst(PRINTED_STEPS_SHOWN)).toBe(0)
    expect(foldedStepsAtFirst(9)).toBe(2)
    expect(30 - foldedStepsAtFirst(30) + 1).toBe(PRINTED_STEPS_SHOWN)
  })

  it('folds no line the reader has in view until the run is very long', () => {
    let folded = foldedStepsAtFirst(1)
    for (let steps = 2; steps <= PRINTED_STEPS_LIMIT; steps++) {
      folded = foldedStepsAfterGrowth(folded, steps)
      expect(folded).toBe(0)
    }
    expect(foldedStepsAfterGrowth(folded, PRINTED_STEPS_LIMIT + 1)).toBeGreaterThan(0)
  })
})
