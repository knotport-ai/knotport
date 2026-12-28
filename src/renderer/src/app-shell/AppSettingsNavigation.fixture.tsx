import App from '../App'
import {
  defineFixture,
  fixtureThemeSettings,
  parseFixtureTheme
} from '@/component-fixtures/component-fixture'
import { useAppStore } from '@/store'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { getDefaultSettings } from '../../../shared/knotport-profiles/constants'
import { MCP_SERVERS_RUNTIME_CAPABILITY } from '../../../shared/mcp-servers/mcp-servers-capability'

export const navigation = defineFixture({
  setup: () => {
    const params = new URLSearchParams(window.location.search)
    const defaults = getDefaultSettings('/home/fixture')
    const quickTips = params.has('quick-tips')
    const settings: GlobalSettings = {
      ...defaults,
      ...fixtureThemeSettings(parseFixtureTheme(params.get('theme'))),
      ...(quickTips && {
        defaultTuiAgent: 'blank',
        notifications: { ...defaults.notifications, enabled: true, agentTaskComplete: true }
      })
    }
    if (quickTips) {
      // The browser bridge treats unknown methods as RPCs; a desktop subscription returns cleanup.
      Reflect.set(
        window.api,
        'linear',
        new Proxy(window.api.linear, {
          get: (target, key) =>
            key === 'onLinkedIssueUpdated' ? () => () => {} : Reflect.get(target, key)
        })
      )
      window.api.profileCard.getLocalProfileCard = async () => ({
        displayName: 'Ada Moss',
        headline: '',
        bio: '',
        focusAreas: [],
        workingStyle: [],
        cardDesign: 'work',
        cardIcon: null,
        sources: [],
        updatedAt: 0
      })
    }
    // The App uses the fixture's browser bridge. Supply only synthetic preferences and menu IPC.
    const pending = params.has('pending')
    const preferences = pending
      ? new Promise<typeof settings>((resolve) => {
          window.addEventListener('fixture-finish-settings-read', () => resolve(settings), {
            once: true
          })
        })
      : Promise.resolve(settings)
    if (pending) {
      useAppStore.setState({ settings: null })
    }
    window.api.app.attachedDesktop = true
    window.api.mobile.canPair = true
    window.api.repos.list = async () => []
    window.api.projectGroups.list = async () => []
    window.api.folderWorkspaces.list = async () => []
    const { wslHosts, portForwards } = window.api.runtimeEnvironments
    if (wslHosts) {
      wslHosts.getCapability = async () => ({ serverFiles: false })
      wslHosts.getStatuses = async () => []
    }
    if (portForwards) {
      portForwards.takeRestoredMoves = async () => []
      portForwards.list = async () => []
    }
    Reflect.set(window.api, 'people', {
      ...window.api.people,
      nearby: {
        snapshot: async () => ({
          revision: 0,
          state: 'off',
          expiresAt: null,
          rows: [],
          requests: []
        }),
        onChanged: () => () => {}
      }
    })
    const runtimeCall = window.api.runtime.call
    window.api.runtime.getStatus = async () => ({
      runtimeId: 'fixture',
      rendererGraphEpoch: 0,
      graphStatus: 'unavailable',
      authoritativeWindowId: null,
      liveTabCount: 0,
      liveLeafCount: 0,
      capabilities: [MCP_SERVERS_RUNTIME_CAPABILITY]
    })
    window.api.runtime.call = (request) => {
      const result =
        request.method === 'bots.list'
          ? { bots: [] }
          : quickTips && request.method === 'contextAdapters.listConnections'
            ? { connections: [{ status: 'connected' }] }
            : null
      return result
        ? Promise.resolve({ id: request.method, ok: true, result, _meta: { runtimeId: 'fixture' } })
        : runtimeCall(request)
    }
    window.api.settings.get = () => preferences
    window.api.ui.onOpenSettings = (callback) => {
      window.addEventListener('fixture-open-settings', callback)
      return () => window.removeEventListener('fixture-open-settings', callback)
    }
  },
  render: () => (
    <div className="-m-4">
      <App />
    </div>
  )
})
