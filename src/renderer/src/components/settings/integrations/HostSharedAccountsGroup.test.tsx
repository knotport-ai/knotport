// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type {
  ContextConnectConnectorResult,
  ContextConnectionSummary
} from '../../../../../shared/context-adapters/types'
import { CONNECTIONS } from './connections-pane.test-fixture'
import {
  fakeHost,
  openAccount,
  pickFromMenu,
  renderConnections
} from './connections-page-test-harness'

let host = fakeHost()
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (target: unknown, method: string, params?: Record<string, unknown>) =>
    host.call(target, method, params)
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

beforeEach(() => {
  host = fakeHost()
})
afterEach(cleanup)

const NOBODY = { 'contextAdapters.listAccountUsage': { accounts: [] } }
const accounts = async (): Promise<HTMLElement> => {
  const card = (await screen.findByText('Host shared accounts')).closest('section')
  if (!card) {
    throw new Error('No accounts group')
  }
  return card
}

describe('host shared accounts', () => {
  it('links problems to existing account actions without moving other providers', async () => {
    host = fakeHost({
      'contextAdapters.listConnections': {
        connections: [{ ...CONNECTIONS[0]!, status: 'needs_reauth' }, ...CONNECTIONS.slice(2)]
      }
    })
    renderConnections()
    const attention = (await screen.findByText('Needs attention')).closest('section')
    const action = screen.getByRole('button', { name: 'Reconnect' })
    fireEvent.click(attention!.querySelector('button')!)
    expect(document.activeElement).toBe(action)
    fireEvent.click(action)
    await waitFor(() =>
      expect(host.calls('contextAdapters.connectConnector')).toEqual([
        { connectorId: 'gmail', mode: 'auto' }
      ])
    )
  })

  it('offers Connect, and one plain icon, for each service without an account', async () => {
    host = fakeHost({ ...NOBODY, 'contextAdapters.listConnections': { connections: [] } })
    renderConnections()
    const group = await accounts()
    const connects = within(group).getAllByRole('button', { name: 'Connect' })
    expect(connects).toHaveLength(5)
    // Connect alone says the service is signed out; the only icon is the spinner waiting for its turn.
    const icons = connects.flatMap((button) => [...button.querySelectorAll('svg')])
    expect(icons.every((icon) => icon.closest('[data-button-layer="busy"][aria-hidden]'))).toBe(
      true
    )
    expect(within(group).queryByText('Disconnected')).toBeNull()
    expect(within(group).getAllByRole('button', { name: /^Who can use/ })).toHaveLength(5)
    const badges = group.querySelectorAll('[data-integration-icon-badge]')
    expect(badges).toHaveLength(5)
    for (const badge of badges) {
      expect(badge.className).toContain('size-5')
      expect(badge.className).not.toContain('ring-1')
      expect(badge.querySelector('img,svg')).not.toBeNull()
    }
  })

  it('names each account, where it is signed in, and who uses it', async () => {
    renderConnections()
    const group = within(await accounts())
    expect(await group.findAllByText('Google')).toHaveLength(2)
    expect(group.getByText(/alex@example.com · 342 items indexed/)).toBeTruthy()
    expect(group.getAllByText('This computer')).toHaveLength(3)
    expect(group.getAllByText('Knotport only')).toHaveLength(1)
    expect(await group.findByText('2 bots · 1 agent')).toBeTruthy()
  })

  it('syncs the account whose menu was used', async () => {
    renderConnections()
    const menus = await screen.findAllByRole('button', { name: 'More actions for Google' })
    await pickFromMenu(menus[1]!, 'Sync now')
    await waitFor(() =>
      expect(host.calls('contextAdapters.syncConnector')).toEqual([
        { connectorId: 'gmail', accountId: 'team@example.com' }
      ])
    )
  })

  it('opens and closes who uses an account', async () => {
    renderConnections()
    await openAccount('Linear')
    const toggle = screen.getByRole('button', { name: 'Who can use Linear' })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(await screen.findByRole('listitem', { name: 'Release Bot, Read' })).toBeTruthy()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
  })
})

describe('connecting', () => {
  const connected = (
    connectorId: 'timneh' | 'slack',
    accountLabel: string
  ): ContextConnectionSummary => ({
    connectorId,
    displayName: connectorId,
    accountId: 'default',
    accountLabel,
    status: 'connected',
    capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true },
    indexedItemCount: 44
  })
  /** A host with no accounts until `answer` says one is connected. */
  const emptyHost = (
    answer: (params: Record<string, unknown>) => ContextConnectConnectorResult
  ): void => {
    const live: ContextConnectionSummary[] = []
    host = fakeHost({
      ...NOBODY,
      'contextAdapters.listConnections': () => ({ connections: [...live] }),
      'contextAdapters.connectConnector': (params: Record<string, unknown>) => {
        const result = answer(params)
        if (result.status === 'connected') {
          live.push(result.connection)
        }
        return result
      }
    })
  }
  const connectButton = async (index: number): Promise<HTMLElement> => {
    const buttons = await within(await accounts()).findAllByRole('button', { name: 'Connect' })
    return buttons[index]!
  }

  it('connects in one press when the host needs nothing more', async () => {
    emptyHost(() => ({ status: 'connected', connection: connected('timneh', 'Local memory node') }))
    renderConnections()
    fireEvent.click(await connectButton(4))
    expect(await screen.findByText(/Local memory node/)).toBeTruthy()
    expect(host.calls('contextAdapters.connectConnector')).toEqual([
      { connectorId: 'timneh', mode: 'auto' }
    ])
    expect(within(await accounts()).getAllByRole('button', { name: 'Connect' })).toHaveLength(4)
  })

  it('asks for a key when the host needs one', async () => {
    emptyHost(({ mode, accountLabel }) =>
      mode === 'auto'
        ? {
            status: 'needs_credentials',
            connectorId: 'slack',
            oauthAvailable: false,
            reason: 'Enter a Slack user or bot OAuth token.'
          }
        : { status: 'connected', connection: connected('slack', String(accountLabel)) }
    )
    renderConnections()
    fireEvent.click(await connectButton(3))
    await screen.findByText('Connect Slack history (read-only token)')
    fireEvent.change(screen.getByLabelText('OAuth token'), { target: { value: 'xoxp-example' } })
    fireEvent.change(screen.getByLabelText('Account label (optional)'), {
      target: { value: 'Example workspace' }
    })
    const submit = screen.getAllByRole('button', { name: 'Connect' }).at(-1)
    fireEvent.click(submit!)
    expect(await screen.findByText(/Example workspace · 44 items indexed/)).toBeTruthy()
    expect(host.calls('contextAdapters.connectConnector')[1]).toEqual({
      connectorId: 'slack',
      mode: 'token',
      accessToken: 'xoxp-example',
      accountLabel: 'Example workspace'
    })
  })
})
