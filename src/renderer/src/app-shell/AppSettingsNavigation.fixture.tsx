import App from '../App'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../shared/knotport-profiles/constants'
import { MCP_SERVERS_RUNTIME_CAPABILITY } from '../../../shared/mcp-servers/mcp-servers-capability'

export const navigation = defineFixture({
  setup: () => {
    const params = new URLSearchParams(window.location.search)
    const theme = params.get('theme') === 'light' ? 'light' : 'dark'
    const settings = { ...getDefaultSettings('/home/fixture'), theme } as const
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
    window.api.runtime.call = (request) =>
      request.method === 'bots.list'
        ? Promise.resolve({
            id: 'fixture-bots',
            ok: true,
            result: { bots: [] },
            _meta: { runtimeId: 'fixture' }
          })
        : runtimeCall(request)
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
