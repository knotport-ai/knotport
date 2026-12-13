export type SetupGuideProgressReadinessInput = {
  refreshEnabled: boolean
  settingsLoaded: boolean
  preflightStatusChecked: boolean
  linearStatusChecked: boolean
  cliSkillDiscoveryLoading: boolean
  orchestrationSkillDiscoveryLoading: boolean
}

export function getSetupGuideProgressReady(input: SetupGuideProgressReadinessInput): boolean {
  return (
    input.refreshEnabled &&
    input.settingsLoaded &&
    input.preflightStatusChecked &&
    input.linearStatusChecked &&
    !input.cliSkillDiscoveryLoading &&
    !input.orchestrationSkillDiscoveryLoading
  )
}
