import {
  FEATURE_WALL_SETUP_STEPS,
  type FeatureWallSetupStepId
} from '../../../../../shared/feature-education/explore/feature-wall-setup-steps'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'

export type FeatureWallSetupProgressInput = {
  ready?: boolean
  settings: GlobalSettings | null
  hasProfileCard: boolean
  peopleContactCount: number
  hasConnectedConnector: boolean
  hasConnectedTaskSource: boolean
  botCount: number
  cliSkillInstalled: boolean
  orchestrationSkillInstalled: boolean
  groupCount: number
  ucpResourceCount: number
}

export type FeatureWallSetupProgress = {
  ready: boolean
  stepDone: Record<FeatureWallSetupStepId, boolean>
  coreDoneCount: number
  coreTotal: number
}

export type AgentCapabilitiesState = {
  browserUseBlocked?: boolean | undefined
  browserUseSkillInstalled: boolean
  computerUseBlocked?: boolean | undefined
  computerUseSkillInstalled: boolean
  computerUseReady: boolean
  computerUseUnavailable: boolean
  orchestrationSkillInstalled: boolean
}

export function isAgentCapabilitiesDone(state: AgentCapabilitiesState): boolean {
  return (
    (state.browserUseBlocked || state.browserUseSkillInstalled) &&
    (state.computerUseBlocked ||
      (state.computerUseSkillInstalled &&
        (state.computerUseReady || state.computerUseUnavailable))) &&
    state.orchestrationSkillInstalled
  )
}

export function getFeatureWallSetupProgress(
  input: FeatureWallSetupProgressInput
): FeatureWallSetupProgress {
  const stepDone: Record<FeatureWallSetupStepId, boolean> = {
    'permissions-appearance':
      input.settings?.notifications.enabled === true &&
      input.settings.notifications.agentTaskComplete === true,
    'default-agent':
      Boolean(input.settings?.defaultTuiAgent) && input.settings?.defaultTuiAgent !== 'blank',
    'profile-people': input.hasProfileCard || input.peopleContactCount > 0,
    'connectors-permissions': input.hasConnectedConnector || input.hasConnectedTaskSource,
    'bots-items':
      input.botCount > 0 && input.cliSkillInstalled && input.orchestrationSkillInstalled,
    'groups-delegation': input.groupCount > 0,
    'ucp-network': input.ucpResourceCount > 0
  }
  return {
    ready: input.ready ?? true,
    stepDone,
    coreDoneCount: FEATURE_WALL_SETUP_STEPS.filter((step) => stepDone[step.id]).length,
    coreTotal: FEATURE_WALL_SETUP_STEPS.length
  }
}

export function getSetupGuideProgressSnapshot(input: FeatureWallSetupProgressInput): {
  rawProgress: FeatureWallSetupProgress
} {
  return {
    rawProgress: getFeatureWallSetupProgress(input)
  }
}
