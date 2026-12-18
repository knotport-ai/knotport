import type { GlobalSettings } from './global-settings-types'

export const DEFAULT_EXPERIMENTAL_SETTINGS = {
  // Why: off keeps the cosmetic overlay unmounted for users who never opt in.
  experimentalPet: false,
  experimentalMobile: false,
  experimentalActivity: false,
  experimentalActivityDefaultedOffForAllUsers: true,
  experimentalAgentHibernation: false,
  experimentalSharedCodexServers: false,
  agentHibernationIdleMs: 30 * 60 * 1000,
  experimentalNewWorktreeCardStyle: true,
  experimentalWorktreeCardV2: true,
  // Compatibility values for clients that still read the former rail preferences.
  experimentalAppRail: true,
  appRailAutoHide: false,
  experimentalRustTerminalHost: false,
  experimentalActivityCenter: true,
  experimentalEphemeralVms: false,
  experimentalWslHosts: true,
  // Fresh profiles start past both one-shot WSL rollouts, so nothing in them reads as pre-rollout.
  experimentalWslHostsDefaultedOn: true,
  wslDriveLegacyGitRepoIds: [],
  experimentalOrchestrationPanel: false
} satisfies Partial<GlobalSettings>
