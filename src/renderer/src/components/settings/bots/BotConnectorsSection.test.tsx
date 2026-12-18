// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { expect, it, afterEach } from 'vitest'
import { BotConnectorList, connectorGroups } from './BotConnectorsSection'
import { googleSetupRoute } from '../../bots/ConnectorSetupDialogs'
import { NativeChatCardFrame } from '../../native-chat/NativeChatCardFrame'

afterEach(cleanup)
it('routes only a confirmed missing app into setup', () => {
  expect(googleSetupRoute({ status: 'failed', error: 'offline' })).toBe('retry')
  expect(googleSetupRoute({ status: 'loading' })).toBe('retry')
  expect(googleSetupRoute({ status: 'update-server' })).toBe('retry')
  expect(
    googleSetupRoute({ status: 'ready', google: { client: null, accounts: [], bots: [] } })
  ).toBe('create')
})
it('puts exceptions before connected accounts and tool servers', () => {
  const title = { service: 'Service', name: null }
  const groups = connectorGroups([
    { kind: 'google', title, key: 'google', needsOwner: false },
    {
      kind: 'app',
      title,
      key: 'app:test',
      needsOwner: false,
      tool: { name: 'test', detail: 'https://example.test', remote: true },
      app: null,
      problem: undefined
    },
    { kind: 'slack', title, key: 'slack', needsOwner: true }
  ])
  expect(groups.map((group) => group.group)).toEqual(['attention', 'connected', 'tools'])
})
it('keeps the shared settings and panel list open and borderless', () => {
  const { container } = render(
    <BotConnectorList title="Connectors" onAdd={null}>
      <button>Slack</button>
    </BotConnectorList>
  )
  const list = container.querySelector('[data-page]')
  expect(list?.classList.contains('bg-surface-raised')).toBe(true)
  expect(list?.className).not.toMatch(/(?:^|\s)(?:border|ring|animate-pulse)\b/)
  expect(screen.getByRole('button', { name: 'Slack' })).toBeTruthy()
})
it('renders a single expandable receipt on the shared connector surface', () => {
  const { container } = render(
    <NativeChatCardFrame connector receipt="Slack">
      Details
    </NativeChatCardFrame>
  )
  expect(container.querySelector('details')?.open).toBe(false)
  expect(container.querySelector('summary')?.textContent).toBe('Slack')
  expect(container.querySelector('[data-connector-card]')?.classList.contains('border')).toBe(false)
})

it('reuses a saved client and lets the owner choose an existing connected account', () => {
  const client = { clientId: 'sample', source: 'imported' as const, savedAt: 1 }
  const account = {
    email: 'alex@example.test',
    status: 'connected' as const,
    services: [],
    connectedAt: 1
  }
  const google = { client, accounts: [], bots: [] }
  expect(googleSetupRoute({ status: 'ready', google })).toBe('sign-in')
  expect(googleSetupRoute({ status: 'ready', google: { ...google, accounts: [account] } })).toBe(
    'accounts'
  )
})

it('uses the standard settings heading and keeps Add alongside the first group', () => {
  const { container } = render(
    <BotConnectorList settingsPage title="Connected" onAdd={() => {}}>
      <button>Slack</button>
    </BotConnectorList>
  )
  expect(container.querySelector('[data-settings-group-heading]')?.textContent).toBe('Connected')
  expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy()
  expect(screen.queryByText('Connectors')).toBeNull()
})
