/**
 * Harness arm definitions for KP-Bench ablation and parity runs.
 *
 * Every arm isolates a distinct harness configuration while holding the model,
 * seed, and immutable end-state verifier fixed.
 */

export const ARM_IDS = Object.freeze([
  'full-current',
  'frontier-native',
  'guided',
  'hobbled-control',
  'bare'
])

export const HARNESS_ARMS = Object.freeze({
  'full-current': Object.freeze({
    id: 'full-current',
    profile: 'full-current',
    label: 'Full Current (Pre-Unhobbling Baseline)',
    description:
      'Pinned pre-unhobbling Knotport harness baseline with legacy preamble rules and process scripts.',
    harnessSha: null,
    cliFlags: Object.freeze([]),
    inlinesProcessGuidance: true,
    includesMeter: false,
    defaultNestedDepth: 4
  }),
  'frontier-native': Object.freeze({
    id: 'frontier-native',
    profile: 'frontier-native',
    label: 'Frontier Native (Unhobbled)',
    description:
      'Minimal boundary-only preamble, progressive-disclosure skill guides, live resource meter, and depth cap 2.',
    harnessSha: null,
    cliFlags: Object.freeze(['--harness-profile', 'frontier-native']),
    inlinesProcessGuidance: false,
    includesMeter: true,
    defaultNestedDepth: 2
  }),
  guided: Object.freeze({
    id: 'guided',
    profile: 'guided',
    label: 'Guided (Mid/Small Model Profile)',
    description:
      'Boundary preamble plus inline process guidance and first-run guidance, with live resource meter and depth cap 4.',
    harnessSha: null,
    cliFlags: Object.freeze(['--harness-profile', 'guided']),
    inlinesProcessGuidance: true,
    includesMeter: true,
    defaultNestedDepth: 4
  }),
  'hobbled-control': Object.freeze({
    id: 'hobbled-control',
    profile: 'hobbled-control',
    label: 'Hobbled Control (Negative Control)',
    description:
      'Legacy harness plus deliberate instruction boosters and mandatory narrated self-verification.',
    harnessSha: null,
    cliFlags: Object.freeze(['--harness-profile', 'hobbled-control']),
    inlinesProcessGuidance: true,
    includesMeter: false,
    defaultNestedDepth: 4
  }),
  bare: Object.freeze({
    id: 'bare',
    profile: 'bare',
    label: 'Bare Agent CLI',
    description:
      'Raw underlying agent CLI invoked with only the task instruction and no Knotport preamble.',
    harnessSha: null,
    cliFlags: Object.freeze([]),
    inlinesProcessGuidance: false,
    includesMeter: false,
    defaultNestedDepth: 1
  })
})

export function isValidArmId(armId) {
  return typeof armId === 'string' && Object.hasOwn(HARNESS_ARMS, armId)
}

export function getArmDefinition(armId) {
  if (!isValidArmId(armId)) {
    throw new Error(
      `Unknown KP-Bench arm "${String(armId)}". Expected one of: ${ARM_IDS.join(', ')}`
    )
  }
  return HARNESS_ARMS[armId]
}

export function listArmDefinitions() {
  return ARM_IDS.map((id) => HARNESS_ARMS[id])
}

/**
 * Materialize an arm descriptor for inclusion in scorecard.json.
 */
export function buildScorecardArmEntry({
  id,
  model = null,
  agent = null,
  agentVersion = null,
  harnessSha = null
}) {
  const def = getArmDefinition(id)
  return {
    id: def.id,
    profile: def.profile,
    model: model ?? null,
    agent: agent ?? null,
    agentVersion: agentVersion ?? null,
    harnessSha: harnessSha ?? def.harnessSha
  }
}
