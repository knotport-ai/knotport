import { LINEAR_INTEGRATION_SECTION_ID } from '../../integrations/task-trackers/task-provider-integration-section-ids'

// Provider rows carry these ids so search results can scroll to and highlight them.
export const INTEGRATION_SETTING_TARGET_IDS = {
  contextConnectors: 'integrations-context-connectors',
  botIdentities: 'integrations-bot-identities',
  externalAgents: 'integrations-external-agents',
  sharedMcp: 'integrations-shared-mcp',
  discoveredMcp: 'integrations-discovered-mcp',
  google: 'integrations-google',
  github: 'integrations-github',
  linear: LINEAR_INTEGRATION_SECTION_ID,
  slack: 'integrations-slack',
  timneh: 'integrations-timneh',
  gitlab: 'integrations-gitlab',
  bitbucket: 'integrations-bitbucket',
  azuredevops: 'integrations-azure-devops',
  gitea: 'integrations-gitea',
  advancedBridges: 'integrations-advanced-bridges',
  remoteMcp: 'integrations-remote-mcp',
  composio: 'integrations-composio'
} as const
