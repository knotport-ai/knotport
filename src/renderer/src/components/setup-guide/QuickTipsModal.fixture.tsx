import { defineFixture } from '../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import SetupGuideModal from './SetupGuideModal'

function setupMockApis(): void {
  window.api.skills.discover = async () => ({
    skills: [],
    sources: [],
    scannedAt: Date.now()
  })
  window.api.profileCard.getLocalProfileCard = async () => null
  window.api.notifications.getPermissionStatus = async () => ({
    supported: true,
    platform: 'darwin',
    requested: true
  })
  window.api.appIcon.readCustomPreview = async () => null
  window.api.preflight.refreshAgents = async () => ({
    agents: ['claude', 'codex'],
    addedPathSegments: [],
    shellHydrationOk: true,
    pathSource: 'shell_hydrate',
    pathFailureReason: 'none'
  })
  window.api.runtime.call = async ({ method }: { method: string }) => {
    const meta = { runtimeId: 'fixture' }
    if (method === 'contextAdapters.listConnections') {
      return { id: 'fixture', ok: true, result: { connections: [] }, _meta: meta }
    }
    if (method === 'bots.groups.list') {
      return { id: 'fixture', ok: true, result: { groups: [] }, _meta: meta }
    }
    if (method === 'bots.list') {
      return { id: 'fixture', ok: true, result: { bots: [] }, _meta: meta }
    }
    if (method === 'ucp.resources.list') {
      return { id: 'fixture', ok: true, result: [], _meta: meta }
    }
    return { id: 'fixture', ok: true, result: {}, _meta: meta }
  }
}

const baseStore = {
  activeModal: 'setup-guide' as const,
  settings: {
    ...getDefaultSettings('/tmp/fixture-home'),
    defaultTuiAgent: 'claude' as const
  },
  detectedAgentIds: ['claude' as const, 'codex' as const, 'gemini' as const],
  preflightStatusChecked: true,
  preflightStatusContextKey: 'host',
  linearStatusChecked: true,
  linearStatusContextKey: 'local#0',
  setupGuideSidebarDismissed: false
}

export const essentialsConnectors = defineFixture({
  width: 1180,
  store: {
    ...baseStore,
    modalData: { setupStepId: 'connectors-permissions', telemetrySource: 'help_menu' }
  },
  setup: setupMockApis,
  render: () => (
    <div className="h-[820px] bg-background">
      <SetupGuideModal />
    </div>
  )
})

export const essentialsPermissions = defineFixture({
  width: 1180,
  store: {
    ...baseStore,
    settings: {
      ...baseStore.settings,
      notifications: {
        ...baseStore.settings.notifications,
        enabled: false
      }
    },
    modalData: { setupStepId: 'permissions-appearance', telemetrySource: 'help_menu' }
  },
  setup: setupMockApis,
  render: () => (
    <div className="h-[820px] bg-background">
      <SetupGuideModal />
    </div>
  )
})

export const essentialsAgent = defineFixture({
  width: 1180,
  store: {
    ...baseStore,
    settings: {
      ...baseStore.settings,
      defaultTuiAgent: null
    },
    modalData: { setupStepId: 'default-agent', telemetrySource: 'help_menu' }
  },
  setup: setupMockApis,
  render: () => (
    <div className="h-[820px] bg-background">
      <SetupGuideModal />
    </div>
  )
})

export const workflowsBots = defineFixture({
  width: 1180,
  store: {
    ...baseStore,
    modalData: { setupStepId: 'bots-items', telemetrySource: 'help_menu' }
  },
  setup: setupMockApis,
  render: () => (
    <div className="h-[820px] bg-background">
      <SetupGuideModal />
    </div>
  )
})
