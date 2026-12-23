/** Bounds on what one kp-ui block may cost to compile, evaluate and draw. Crossing one never throws. */
export const KP_UI_LIMITS = {
  blocksPerMessage: 8,
  blockChars: 32 * 1024,
  nodesPerBlock: 400,
  depth: 12,
  tagChars: 8 * 1024,
  stateCells: 200,
  expressionChars: 2000,
  expressionDepth: 32,
  expressionNodes: 256,
  evaluationSteps: 4000,
  arrayItems: 500,
  stringChars: 4096,
  tableRows: 200,
  submissionChars: 4096
} as const
