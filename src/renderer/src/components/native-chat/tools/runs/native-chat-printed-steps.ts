/** A run this long opens with its earlier steps summed up on one line above its newest ones. */
export const PRINTED_STEPS_SHOWN = 8
/** Steps that end in view keep printing under one another until a run would grow past this. */
export const PRINTED_STEPS_LIMIT = 40
/** Kept when it does; what folds is then far above the turn's foot. */
const PRINTED_STEPS_KEPT = 20

/** How many of a run's steps its summary line covers when the run first draws. */
export function foldedStepsAtFirst(steps: number): number {
  // The summary takes a line itself, so a run of nine folds two.
  return steps > PRINTED_STEPS_SHOWN ? steps - PRINTED_STEPS_SHOWN + 1 : 0
}

/** The same once steps have been added: unchanged, so no line in view folds away, until the limit. */
export function foldedStepsAfterGrowth(folded: number, steps: number): number {
  if (folded >= steps) {
    return foldedStepsAtFirst(steps)
  }
  return steps - folded > PRINTED_STEPS_LIMIT ? steps - PRINTED_STEPS_KEPT : folded
}
