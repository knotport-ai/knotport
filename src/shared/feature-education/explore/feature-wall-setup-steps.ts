export type FeatureWallSetupStepId =
  | 'permissions-appearance'
  | 'default-agent'
  | 'profile-people'
  | 'connectors-permissions'
  | 'bots-items'
  | 'groups-delegation'
  | 'ucp-network'

export type FeatureWallSetupStep = {
  readonly id: FeatureWallSetupStepId
  readonly name: string
  readonly subtitle: string
  readonly description: string
}

export const FEATURE_WALL_SETUP_ESSENTIALS_STEP_IDS = [
  'permissions-appearance',
  'default-agent',
  'profile-people',
  'connectors-permissions'
] as const satisfies readonly FeatureWallSetupStepId[]

export const FEATURE_WALL_SETUP_WORKFLOWS_STEP_IDS = [
  'bots-items',
  'groups-delegation',
  'ucp-network'
] as const satisfies readonly FeatureWallSetupStepId[]

export type FeatureWallSetupSectionId = 'essentials' | 'workflows'

export const FEATURE_WALL_SETUP_STEPS: readonly FeatureWallSetupStep[] = [
  {
    id: 'permissions-appearance',
    name: 'Permissions & appearance',
    subtitle: 'Permissions & appearance',
    description:
      'Turn on system notifications and choose your Light, Dark, or System color mode and App Icon.'
  },
  {
    id: 'default-agent',
    name: 'Choose your default agent',
    subtitle: 'Choose your default agent',
    description:
      'Pick your preferred Chat agent (Claude, Codex, Antigravity, Gemini, OpenCode, and more) with YOLO mode.'
  },
  {
    id: 'profile-people',
    name: 'Build your Profile Card & add People',
    subtitle: 'Build your Profile Card & add People',
    description:
      'Scan local agent markdown files (AGENTS.md, CLAUDE.md, SOUL.md, MEMORY.md) into your Profile Card, share your Invite link, or start a 1:1 DM (with optional zero-server-storage Private mode).'
  },
  {
    id: 'connectors-permissions',
    name: 'Connect your apps & set Bot permissions',
    subtitle: 'Connect your apps & set Bot permissions',
    description:
      'Connect Gmail, GitHub, Linear, and Slack once in Unified Context Connectors, then scope each Bot with Off, Read, Ask on write, or Auto write.'
  },
  {
    id: 'bots-items',
    name: 'Work with your Bots & Items',
    subtitle: 'Work with your Bots & Items',
    description:
      'Use Bots as your unified AI entry point for chat, Items lifecycle tracking, background workers, and Knotport skills.'
  },
  {
    id: 'groups-delegation',
    name: 'Collaborate in Groups & delegate',
    subtitle: 'Collaborate in Groups & delegate',
    description:
      'Create a Group with People and Bots, @mention invited Bots, delegate tasks with inline handoff cards, and right-click any message to Hand off to agent or Forward to…'
  },
  {
    id: 'ucp-network',
    name: 'Publish & negotiate on Knotport Network',
    subtitle: 'Publish & negotiate on Knotport Network',
    description:
      'Publish Bot or Group resources under knotport://<handle>/<slug> with 5-level visibility and owner-approval checkout cards so other nodes and agents can discover and negotiate directly.'
  }
] as const

export const FEATURE_WALL_SETUP_STEP_IDS = FEATURE_WALL_SETUP_STEPS.map((step) => step.id)

export function getFeatureWallSetupSteps(): readonly FeatureWallSetupStep[] {
  return FEATURE_WALL_SETUP_STEPS
}

export function getFeatureWallSetupSectionId(
  stepId: FeatureWallSetupStepId
): FeatureWallSetupSectionId {
  return FEATURE_WALL_SETUP_WORKFLOWS_STEP_IDS.some((id) => id === stepId)
    ? 'workflows'
    : 'essentials'
}

export function getFeatureWallSetupStepsForSection(
  sectionId: FeatureWallSetupSectionId
): readonly FeatureWallSetupStep[] {
  return FEATURE_WALL_SETUP_STEPS.filter(
    (step) => getFeatureWallSetupSectionId(step.id) === sectionId
  )
}

export function getFirstIncompleteFeatureWallSetupStepId(
  stepDone: Partial<Record<FeatureWallSetupStepId, boolean>>
): FeatureWallSetupStepId {
  const essentialStep = getFeatureWallSetupStepsForSection('essentials').find(
    (step) => !stepDone[step.id]
  )
  if (essentialStep) {
    return essentialStep.id
  }
  const workflowStep = getFeatureWallSetupStepsForSection('workflows').find(
    (step) => !stepDone[step.id]
  )
  return workflowStep?.id ?? FEATURE_WALL_SETUP_STEPS[0].id
}

export function isFeatureWallSetupStepId(value: unknown): value is FeatureWallSetupStepId {
  return typeof value === 'string' && FEATURE_WALL_SETUP_STEP_IDS.some((id) => id === value)
}
