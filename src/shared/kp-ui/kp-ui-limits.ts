/** Bounds on what one kp-ui block may cost to compile, evaluate and draw. Crossing one never throws. */
export const KP_UI_LIMITS = {
  blocksPerMessage: 8,
  blockChars: 32 * 1024,
  nodesPerBlock: 400,
  depth: 20,
  tagChars: 16 * 1024,
  stateCells: 200,
  expressionChars: 12 * 1024,
  expressionDepth: 32,
  expressionNodes: 3000,
  formulaParameters: 8,
  /** How deep one evaluation may go, through formulas that call each other as well. */
  evaluationDepth: 1000,
  evaluationSteps: 40_000,
  /** Steps every expression of a message shares for one reading of its cells. */
  blockSteps: 600_000,
  /** Elements the lists of a message may repeat for one reading of its cells. */
  repeatedElements: 3000,
  listFunctionItems: 500,
  arrayItems: 500,
  stringChars: 4096,
  tableRows: 200,
  submissionChars: 4096
} as const
