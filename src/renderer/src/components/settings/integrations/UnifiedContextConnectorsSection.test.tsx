// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type {
  ContextConnectConnectorResult,
  ContextConnectionSummary,
  WriteApprovalRequest
} from '../../../../../shared/context-adapters/types'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import {
  UnifiedContextConnectorsSection,
  UnifiedContextConnectorsView
} from './UnifiedContextConnectorsSection'

const callRuntimeRpcMock = vi.fn()

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn()
  }
}))

beforeEach(() => {
  callRuntimeRpcMock.mockReset()
})

afterEach(() => {
  cleanup()
})

const SYNC_TIME = 1_760_000_000_000
const CONNECTIONS: ContextConnectionSummary[] = [
  {
    connectorId: 'gmail',
    displayName: 'Gmail',
    accountId: 'alex@acme.dev',
    accountLabel: 'alex@acme.dev',
    status: 'connected',
    capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true },
    indexedItemCount: 342,
    lastSyncedAt: SYNC_TIME - 5 * 60_000
  },
  {
    connectorId: 'github',
    displayName: 'GitHub',
    accountId: 'acme-org',
    accountLabel: 'acme-org',
    status: 'connected',
    capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true },
    indexedItemCount: 128,
    lastSyncedAt: SYNC_TIME - 10 * 60_000
  }
]

const APPROVALS: WriteApprovalRequest[] = [
  {
    id: 'req-1',
    botId: 'release-bot',
    connectorId: 'github',
    accountId: 'acme-org',
    action: 'comment_issue',
    payload: { owner: 'acme-org', repo: 'knotport', issueNumber: 12, body: 'Shipped' },
    summary: 'Comment on acme-org/knotport#12: "Shipped"',
    status: 'pending',
    createdAt: SYNC_TIME - 60_000
  }
]

describe('UnifiedContextConnectorsView', () => {
  it('links problems to existing account actions without moving other providers', () => {
    const reconnect = vi.fn()
    const { container } = render(
      <UnifiedContextConnectorsView
        connections={[{ ...CONNECTIONS[0]!, status: 'needs_reauth' }]}
        pendingApprovals={[]}
        onConnect={reconnect}
      />
    )
    const attention = screen.getByText('Needs attention').closest('section')
    const action = screen.getByRole('button', { name: 'Reconnect' })
    fireEvent.click(attention!.querySelector('button')!)
    expect(document.activeElement).toBe(action)
    fireEvent.click(action)
    expect(reconnect).toHaveBeenCalledWith('gmail')
    expect(screen.getByRole('button', { name: 'Sync now' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy()
    expect(container.querySelector('[data-integration-icon-badge="gmail"] img')).toBeTruthy()
    const group = container.querySelector('[data-settings-group-card]')
    expect(group?.classList.contains('bg-surface-raised')).toBe(true)
    expect(group?.className).not.toMatch(/(?:^|\s)(?:border|ring|animate-pulse)\b/)
  })

  it('renders Connect buttons and unified icon badges for every unconnected row and invokes onConnect', () => {
    const onConnect = vi.fn()
    const { container } = render(
      <UnifiedContextConnectorsView connections={[]} pendingApprovals={[]} onConnect={onConnect} />
    )

    expect(screen.getByText('Connected apps')).toBeTruthy()
    const badges = container.querySelectorAll('[data-integration-icon-badge]')
    expect(badges).toHaveLength(5)
    for (const badge of badges) {
      expect(badge.className).toContain('size-5')
      expect(badge.className).not.toContain('ring-1')
      expect(badge.querySelector('img,svg')).not.toBeNull()
    }

    const connectButtons = screen.getAllByRole('button', { name: 'Connect' })
    expect(connectButtons).toHaveLength(5)

    fireEvent.click(connectButtons[4])
    expect(onConnect).toHaveBeenCalledWith('timneh')
  })

  it('renders all registered connectors, indexed counts, sync/disconnect controls, and per-bot note', () => {
    const onSync = vi.fn()
    const onDisconnect = vi.fn()
    const onConnect = vi.fn()
    render(
      <UnifiedContextConnectorsView
        connections={CONNECTIONS}
        pendingApprovals={[]}
        onConnect={onConnect}
        onSync={onSync}
        onDisconnect={onDisconnect}
      />
    )

    expect(screen.getByText('Gmail')).toBeTruthy()
    expect(screen.getByText('GitHub')).toBeTruthy()
    expect(screen.getByText('Linear')).toBeTruthy()
    expect(screen.getByText('Slack history (read-only token)')).toBeTruthy()
    expect(screen.getByText('Timneh')).toBeTruthy()
    expect(screen.getByText('342 items indexed')).toBeTruthy()
    expect(screen.getByText('128 items indexed')).toBeTruthy()
    expect(
      screen.getByText(
        'Individual bot access levels (Off, Read, Ask on write, Auto write) are configured per bot in the bot right panel.'
      )
    ).toBeTruthy()

    const connectButtons = screen.getAllByRole('button', { name: 'Connect' })
    expect(connectButtons).toHaveLength(3)
    fireEvent.click(connectButtons[0])
    expect(onConnect).toHaveBeenCalledWith('linear')

    const syncButtons = screen.getAllByRole('button', { name: 'Sync now' })
    expect(syncButtons).toHaveLength(2)
    fireEvent.click(syncButtons[0])
    expect(onSync).toHaveBeenCalledWith('gmail', 'alex@acme.dev')

    const disconnectButtons = screen.getAllByRole('button', { name: 'Disconnect' })
    fireEvent.click(disconnectButtons[1])
    expect(onDisconnect).toHaveBeenCalledWith(CONNECTIONS[1])
  })

  it('renders pending write approvals and invokes approve/reject callbacks', () => {
    const onApproveWrite = vi.fn()
    const onRejectWrite = vi.fn()
    render(
      <UnifiedContextConnectorsView
        connections={CONNECTIONS}
        pendingApprovals={APPROVALS}
        onApproveWrite={onApproveWrite}
        onRejectWrite={onRejectWrite}
      />
    )

    expect(screen.getByText('1 pending approval')).toBeTruthy()
    expect(screen.getByText('Pending write approvals')).toBeTruthy()
    expect(screen.getByText('Comment on acme-org/knotport#12: "Shipped"')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(onApproveWrite).toHaveBeenCalledWith('req-1')

    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    expect(onRejectWrite).toHaveBeenCalledWith('req-1')
  })
})

describe('UnifiedContextConnectorsSection connect flow', () => {
  const hostScope = {
    available: true,
    target: { kind: 'local' as const }
  } as Parameters<typeof UnifiedContextConnectorsSection>[0]['hostScope']

  it('executes one-click connect for Timneh and transitions row to Connected', async () => {
    const liveConnections: ContextConnectionSummary[] = []
    callRuntimeRpcMock.mockImplementation(
      async (_target, method: string, params: Record<string, unknown>) => {
        if (method === 'contextAdapters.listConnections') {
          return { connections: [...liveConnections] }
        }
        if (method === 'contextAdapters.listPendingApprovals') {
          return { approvals: [] }
        }
        if (method === 'contextAdapters.connectConnector') {
          const connected: ContextConnectionSummary = {
            connectorId: 'timneh',
            displayName: 'Timneh',
            accountId: 'default',
            accountLabel: 'Local memory node (~/.timneh)',
            status: 'connected',
            capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true },
            indexedItemCount: 12,
            lastSyncedAt: SYNC_TIME
          }
          liveConnections.push(connected)
          const result: ContextConnectConnectorResult = {
            status: 'connected',
            connection: connected
          }
          expect(params).toEqual({ connectorId: 'timneh', mode: 'auto' })
          return result
        }
        return {}
      }
    )

    render(<UnifiedContextConnectorsSection hostScope={hostScope} />, {
      wrapper: ConfirmationDialogProvider
    })

    const connectButtons = await screen.findAllByRole('button', { name: 'Connect' })
    expect(connectButtons).toHaveLength(5)

    fireEvent.click(connectButtons[4])

    await waitFor(() => {
      expect(screen.getByText('Local memory node (~/.timneh)')).toBeTruthy()
    })
    expect(screen.getAllByRole('button', { name: 'Sync now' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Disconnect' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Connect' })).toHaveLength(4)
  })

  it('opens credentials dialog when auto-connect needs a token and transitions row on submit', async () => {
    const liveConnections: ContextConnectionSummary[] = []
    callRuntimeRpcMock.mockImplementation(
      async (_target, method: string, params: Record<string, unknown>) => {
        if (method === 'contextAdapters.listConnections') {
          return { connections: [...liveConnections] }
        }
        if (method === 'contextAdapters.listPendingApprovals') {
          return { approvals: [] }
        }
        if (method === 'contextAdapters.connectConnector') {
          if (params.mode === 'auto') {
            const needs: ContextConnectConnectorResult = {
              status: 'needs_credentials',
              connectorId: 'slack',
              oauthAvailable: false,
              reason: 'Enter a Slack user or bot OAuth token (xoxp-... or xoxb-...).'
            }
            return needs
          }
          const connected: ContextConnectionSummary = {
            connectorId: 'slack',
            displayName: 'Slack',
            accountId: 'T123',
            accountLabel: String(params.accountLabel ?? 'Acme Slack'),
            status: 'connected',
            capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true },
            indexedItemCount: 44,
            lastSyncedAt: SYNC_TIME
          }
          liveConnections.push(connected)
          const ok: ContextConnectConnectorResult = {
            status: 'connected',
            connection: connected
          }
          return ok
        }
        return {}
      }
    )

    render(<UnifiedContextConnectorsSection hostScope={hostScope} />, {
      wrapper: ConfirmationDialogProvider
    })

    const connectButtons = await screen.findAllByRole('button', { name: 'Connect' })
    // Order: Gmail(0), GitHub(1), Linear(2), Slack(3), Timneh(4)
    fireEvent.click(connectButtons[3])

    const dialogHeading = await screen.findByText('Connect Slack history (read-only token)')
    expect(dialogHeading).toBeTruthy()

    const tokenInput = screen.getByLabelText('OAuth token')
    fireEvent.change(tokenInput, { target: { value: 'xoxp-test-token-123' } })

    const labelInput = screen.getByLabelText('Account label (optional)')
    fireEvent.change(labelInput, { target: { value: 'Acme Workspace' } })

    const dialogConnectButtons = screen.getAllByRole('button', { name: 'Connect' })
    const submitButton = dialogConnectButtons.at(-1)
    if (!submitButton) {
      throw new Error('Expected dialog Connect submit button')
    }
    fireEvent.click(submitButton)

    await waitFor(() => {
      expect(screen.getByText('Acme Workspace')).toBeTruthy()
    })
    expect(screen.getByText('44 items indexed')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Sync now' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Disconnect' })).toHaveLength(1)
  })
  it('asks before signing this computer out, and only then', async () => {
    const [gmail, github] = CONNECTIONS
    callRuntimeRpcMock.mockImplementation(async (_target, method: string) =>
      method === 'contextAdapters.listConnections'
        ? { connections: [gmail, { ...github, hostSignIn: true }] }
        : { approvals: [] }
    )
    render(<UnifiedContextConnectorsSection hostScope={hostScope} />, {
      wrapper: ConfirmationDialogProvider
    })
    const disconnects = () =>
      callRuntimeRpcMock.mock.calls
        .filter(([, method]) => method === 'contextAdapters.disconnectConnector')
        .map(([, , params]) => params)

    const [vaultRow, hostRow] = await screen.findAllByRole('button', { name: 'Disconnect' })
    fireEvent.click(hostRow!)
    await screen.findByText(/Every bot, terminal, and app here that uses it stops/)
    expect(disconnects()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() =>
      expect(disconnects()).toEqual([
        { connectorId: 'github', accountId: 'acme-org', scope: 'this_computer' }
      ])
    )

    fireEvent.click(vaultRow!)
    await waitFor(() =>
      expect(disconnects()[1]).toEqual({ connectorId: 'gmail', accountId: 'alex@acme.dev' })
    )
  })
})
