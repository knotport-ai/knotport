// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { getProviderRuntimeContextKey } from '@/runtime/hosts/observations/provider-runtime-context'
import { useAppStore } from '@/store'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { requestSettingsTargetReveal } from '../section-layout/settings-target-highlight'
import { IntegrationsPane } from './IntegrationsPane'

const callRuntimeRpcMock = vi.fn()

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
}))

vi.mock('../../../runtime/hosts/observations/use-integration-provider-status-refresh', () => ({
  useIntegrationProviderStatusRefresh: () => {}
}))

vi.mock('../../integrations/source-control/source-control-preflight-card-status', () => ({
  usePreflightCardStatuses: () => ({
    statuses: {
      ghStatus: 'not-authenticated',
      glabStatus: 'not-installed',
      bitbucketStatus: 'not-configured',
      bitbucketAccount: null,
      azureDevOpsStatus: 'not-configured',
      azureDevOpsAccount: null,
      azureDevOpsBaseUrl: null,
      giteaStatus: 'not-configured',
      giteaAccount: null,
      giteaBaseUrl: null,
      giteaTokenConfigured: false
    },
    unavailable: false,
    host: { target: { kind: 'local' }, followsWorkspace: false },
    refresh: vi.fn()
  })
}))

vi.mock('@/runtime/source-control/bitbucket/runtime-bitbucket-credentials-client', () => ({
  bitbucketCredentialStatus: vi.fn(async () => ({
    configured: false,
    source: 'none',
    credentialProtection: null,
    account: null,
    authMode: null,
    email: null,
    baseUrl: null
  })),
  bitbucketConnect: vi.fn(),
  bitbucketDisconnect: vi.fn(),
  BitbucketCredentialsHostOutdatedError: class extends Error {}
}))

vi.mock('../../skills/setup/linear-agent-skill-install-cta', () => ({
  LinearAgentSkillInstallCta: () => null
}))

beforeEach(() => {
  callRuntimeRpcMock.mockReset()
  callRuntimeRpcMock.mockImplementation(async (_target: unknown, method: string) => {
    if (method === 'contextAdapters.listConnections') {
      return { connections: [] }
    }
    if (method === 'bots.composio.key') {
      return { key: 'none', hint: null }
    }
    return {}
  })
  const initial = useAppStore.getInitialState()
  useAppStore.setState({
    ...initial,
    linearStatus: { connected: false, viewer: null, workspaces: [] },
    linearStatusChecked: true,
    linearStatusContextKey: getProviderRuntimeContextKey(initial.settings)
  })
  Object.defineProperty(window, 'api', {
    configurable: true,
    writable: true,
    value: {
      ui: { writeClipboardText: vi.fn(async () => {}) },
      knotportProfiles: {
        authStatus: vi.fn(async () => ({
          activeProfileId: 'local-default',
          configured: false,
          state: 'unconfigured',
          persistence: 'none'
        }))
      },
      linear: {
        status: vi.fn(async () => ({ connected: false, workspaces: [] }))
      }
    }
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function renderPane() {
  return render(
    <ConfirmationDialogProvider>
      <TooltipProvider>
        <IntegrationsPane hostScope={LOCAL_SETTINGS_HOST_SCOPE} />
      </TooltipProvider>
    </ConfirmationDialogProvider>
  )
}

describe('IntegrationsPane', () => {
  it('renders the shared accounts, More Git hosts, and unified icon badges with zero duplicate GitHub/Linear cards', async () => {
    const { container } = renderPane()

    expect(screen.getByText('Host shared accounts')).toBeTruthy()
    expect(screen.getByText('More Git hosts')).toBeTruthy()
    const groups = container.querySelectorAll('[data-settings-group-card]')
    expect(groups).toHaveLength(5)
    for (const group of groups) {
      expect(group.classList.contains('border')).toBe(false)
      expect(group.classList.contains('bg-settings-surface')).toBe(false)
    }
    expect(screen.getByText('Advanced bridges')).toBeTruthy()
    expect(screen.queryByText('Review providers')).toBeNull()
    expect(screen.queryByText('Task providers')).toBeNull()

    // GitHub and Linear each appear once as primary entries (not duplicated in separate groups).
    expect(screen.getAllByText('GitHub')).toHaveLength(1)
    expect(screen.getAllByText('Linear')).toHaveLength(1)

    // The gh CLI and Linear's issue tracker wait inside their closed rows, which open to them.
    for (const [subrow, name] of [
      ['github-cli-subrow', 'GitHub'],
      ['linear-task-provider-subrow', 'Linear']
    ] as const) {
      const closed = screen.getByTestId(subrow).closest('[inert]')
      expect(closed).not.toBeNull()
      fireEvent.click(screen.getByRole('button', { name: `Who can use ${name}` }))
      expect(screen.getByTestId(subrow).closest('[inert]')).toBeNull()
    }
    expect(screen.getByTestId('composio-status-pill').getAttribute('data-slot')).toBe(
      'status-badge'
    )
    expect(screen.getByTestId('remote-mcp-status-pill').getAttribute('data-slot')).toBe(
      'status-badge'
    )
    expect(screen.getByText('PR reviews and checks (gh CLI)')).toBeTruthy()
    expect(screen.getByText('Issue tracker')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Connect · Issue tracker' })).toBeTruthy()

    // All 11 integrations share the unified bare 20 px brand column.
    const expectedBadges = [
      'gmail',
      'github',
      'linear',
      'slack',
      'timneh',
      'gitlab',
      'bitbucket',
      'azuredevops',
      'gitea',
      'remote-mcp',
      'composio'
    ]
    for (const id of expectedBadges) {
      const badge = container.querySelector(`[data-integration-icon-badge="${id}"]`)
      expect(badge).not.toBeNull()
      expect(badge?.className).toContain('size-5')
      expect(badge?.className).not.toContain('ring-1')
      expect(badge?.querySelector('img,svg')).not.toBeNull()
    }
  })

  it('opens Linear’s row for a jump to its issue tracker', () => {
    renderPane()
    const subrow = screen.getByTestId('linear-task-provider-subrow')
    act(() => requestSettingsTargetReveal(subrow))
    expect(
      screen.getByRole('button', { name: 'Who can use Linear' }).getAttribute('aria-expanded')
    ).toBe('true')
    expect(
      screen.getByRole('button', { name: 'Issue tracker' }).getAttribute('aria-expanded')
    ).toBe('true')
  })

  it('collapses Advanced bridges by default and expands on click or matching Settings Search', async () => {
    renderPane()

    const disclosureTrigger = screen.getByRole('button', { name: /Advanced bridges/ })
    expect(disclosureTrigger.getAttribute('aria-expanded')).toBe('false')

    // Click expands Remote MCP + Composio API key.
    fireEvent.click(disclosureTrigger)
    expect(disclosureTrigger.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Remote MCP Server (ChatGPT / Claude)')).toBeTruthy()
    expect(screen.getByTestId('composio-integration-row')).toBeTruthy()

    // Collapse back.
    fireEvent.click(disclosureTrigger)
    expect(disclosureTrigger.getAttribute('aria-expanded')).toBe('false')

    // Settings Search matching "Composio" auto-expands Advanced bridges.
    act(() => {
      useAppStore.setState({ settingsSearchQuery: 'Composio' })
    })
    expect(disclosureTrigger.getAttribute('aria-expanded')).toBe('true')

    // Settings Search matching "MCP" also auto-expands Advanced bridges.
    act(() => {
      useAppStore.setState({ settingsSearchQuery: 'MCP' })
    })
    expect(disclosureTrigger.getAttribute('aria-expanded')).toBe('true')

    // Clearing search returns to collapsed state.
    act(() => {
      useAppStore.setState({ settingsSearchQuery: '' })
    })
    expect(disclosureTrigger.getAttribute('aria-expanded')).toBe('false')
  })
})
