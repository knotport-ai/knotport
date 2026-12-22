// @vitest-environment happy-dom
import type * as RuntimeModule from '@/lib/bot-hosts'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, it, afterEach, vi } from 'vitest'
import {
  APPLE_SOURCES,
  type AppleAccessRequest,
  type AppleSource,
  type AppleStatus
} from '../../../../../shared/bots/apple-events'
import { BotConnectorsSection, connectorGroups } from './BotConnectorsSection'
import { BotConnectorList } from './BotConnectorList'
import { googleSetupRoute } from '../../bots/ConnectorSetupDialogs'
import { NativeChatCardFrame } from '../../native-chat/NativeChatCardFrame'
import { ConfirmationDialogProvider } from '../../dismiss/confirmation/confirmation-dialog'
import { fixtureCos } from '@/component-fixtures/fixture-bot-panel'
import { openBotConnectorPage } from '@/components/bots/bot-connector-page'

const status = vi.hoisted(
  (): {
    apple: Map<AppleSource, AppleStatus>
    actions: AppleAccessRequest[]
    unread: Set<AppleSource>
  } => ({
    apple: new Map(),
    actions: [],
    unread: new Set()
  })
)

vi.mock('@/lib/bot-hosts', async (original) => ({
  ...(await original<typeof RuntimeModule>()),
  callBotRpc: async (_bot: unknown, method: string, request: AppleAccessRequest) => {
    if (method !== 'bots.apple.access') {
      return {}
    }
    if (status.unread.has(request.source)) {
      throw new Error('Could not read Mac permission')
    }
    const current = status.apple.get(request.source) ?? {
      authorization: 'notDetermined',
      granted: false
    }
    if (request.action !== 'status') {
      status.actions.push(request)
    }
    if (request.action === 'disconnect') {
      current.granted = false
    }
    return { ...current }
  }
}))
vi.mock('@/components/bots/bot-connector-entries', () => ({
  useBotConnectorInventory: () => ({
    entries: [
      { kind: 'google', key: 'google', title: { service: 'Google', name: null }, needsOwner: false }
    ],
    unresolved: []
  })
}))
vi.mock('@/components/bots/google/google-connect-client', () => ({
  useGoogleHost: () => ({
    status: 'ready',
    google: {
      client: null,
      accounts: [{ email: 'alex@example.test', status: 'connected', services: [], connectedAt: 1 }],
      bots: []
    }
  })
}))
vi.mock('@/components/bots/AddConnectorButton', () => ({
  AddConnectorButton: ({ trigger }: { trigger: () => React.ReactNode }) => trigger()
}))
vi.mock('@/components/bots/webhooks/use-webhooks-connector', () => ({
  useWebhooksConnector: () => 'available'
}))
vi.mock('@/components/bots/BotCloudSignInNotice', () => ({ BotCloudSignInNotice: () => null }))

afterEach(() => {
  cleanup()
  openBotConnectorPage(null)
  status.apple.clear()
  status.actions.length = 0
  status.unread.clear()
  vi.unstubAllGlobals()
})

const bot = { ...fixtureCos, google: true, googleAccounts: ['alex@example.test'] }

function renderPanel(platform = 'darwin') {
  vi.stubGlobal('api', { platform: { get: () => ({ platform }) } })
  return render(
    <ConfirmationDialogProvider>
      <BotConnectorsSection bot={bot} />
    </ConfirmationDialogProvider>
  )
}

it('lists unconnected Apple services under On this Mac as standard connector rows', async () => {
  status.apple.set('apple-reminders', { authorization: 'denied', granted: false })
  const { container } = renderPanel()
  const calendar = await screen.findByRole('button', { name: 'Apple Calendar' })
  const reminders = screen.getByRole('button', { name: 'Open System Settings · Apple Reminders' })
  const google = screen.getByRole('button', { name: 'Google' })
  const local = screen.getByRole('heading', { name: 'On this Mac' })
  expect(google.compareDocumentPosition(local)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  expect(local.compareDocumentPosition(calendar)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  expect(local.compareDocumentPosition(reminders)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  const googleRow = google.closest('.group\\/header')
  expect(googleRow).toBeTruthy()
  for (const name of [
    calendar,
    reminders,
    await screen.findByRole('button', { name: 'Selected Folders' }),
    await screen.findByRole('button', { name: 'Apple Contacts' })
  ]) {
    const row = name.closest('.group\\/header')
    expect(row?.className).toBe(googleRow?.className)
    // Only a row that opens something ends in a chevron; a fix ends on the same edge without one.
    expect(row?.querySelector('.lucide-chevron-right') !== null).toBe(name !== reminders)
  }
  expect(container.querySelector('[data-connector-card]')).toBeNull()
  expect(screen.queryByRole('button', { name: /^Connect( Apple)?$/ })).toBeNull()

  calendar.focus()
  fireEvent.click(calendar)
  const dialog = screen.getByRole('dialog', { name: 'Apple Calendar' })
  expect(status.actions).toEqual([])
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(document.activeElement).toBe(calendar))

  fireEvent.click(reminders)
  expect(status.actions).toEqual([{ botId: bot.id, source: 'apple-reminders', action: 'settings' }])
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('lists a granted Apple service with Google and revokes only the bot grant on disconnect', async () => {
  status.apple.set('apple-calendar', { authorization: 'fullAccess', granted: true })
  renderPanel()
  const calendar = await screen.findByRole('button', { name: 'Apple Calendar' })
  const local = screen.getByRole('heading', { name: 'On this Mac' })
  expect(calendar.compareDocumentPosition(local)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  fireEvent.click(calendar)
  const connection = within(screen.getByRole('region', { name: 'Connection' }))
  expect(connection.getByText('Mac permission').nextElementSibling?.textContent).toBe('Full Access')
  expect(connection.getByText('Bot access').nextElementSibling?.textContent).toBe(
    'Connected for this session'
  )
  expect(screen.getByRole('region', { name: 'Access' }).textContent).toContain(
    'Personal · This Mac · Ask before changes'
  )
  fireEvent.click(
    within(screen.getByRole('region', { name: 'Actions' })).getByRole('button', {
      name: 'Disconnect this bot'
    })
  )
  expect(status.actions).toEqual([
    { botId: bot.id, source: 'apple-calendar', action: 'disconnect' }
  ])
  expect(await screen.findByText('Not granted')).toBeTruthy()
  const moved = screen.getByRole('button', { name: 'Apple Calendar' })
  expect(screen.getByRole('heading', { name: 'On this Mac' }).compareDocumentPosition(moved)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING
  )
  expect(status.apple.get('apple-calendar')).toEqual({
    authorization: 'fullAccess',
    granted: false
  })
})

it('names reminder lists and keeps the Mac permission separate when authorization changes', async () => {
  status.apple.set('apple-reminders', { authorization: 'fullAccess', granted: true })
  renderPanel()
  const row = await screen.findByRole('button', { name: 'Apple Reminders' })
  fireEvent.click(row)
  expect(
    within(screen.getByRole('region', { name: 'Access' })).getByText('Reminder lists')
  ).toBeTruthy()
  status.apple.set('apple-reminders', { authorization: 'writeOnly', granted: false })
  fireEvent(window, new Event('focus'))
  const connection = within(screen.getByRole('region', { name: 'Connection' }))
  await waitFor(() =>
    expect(connection.getByText('Mac permission').nextElementSibling?.textContent).toContain(
      'Write-only access cannot read reminders.'
    )
  )
  expect(connection.getByText('Not granted')).toBeTruthy()
  fireEvent.keyDown(screen.getByRole('button', { name: 'Connectors' }), { key: 'Escape' })
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Apple Reminders' }))
  )
})

it('gives a failed Mac permission read a retry without hiding the connector', async () => {
  status.unread.add('apple-calendar')
  renderPanel()
  const retry = await screen.findByRole('button', { name: 'Try again' })
  expect(screen.getByRole('heading', { name: 'Needs attention' })).toBeTruthy()
  status.unread.delete('apple-calendar')
  fireEvent.click(retry)
  await waitFor(() => {
    const calendar = screen.getByRole('button', { name: 'Apple Calendar' })
    expect(calendar.closest('.group\\/header')?.textContent).toContain('Permission not requested')
    expect(screen.queryByRole('heading', { name: 'Needs attention' })).toBeNull()
  })
})

it.each(['darwin', 'linux'])(
  'omits the local group when Apple access is unsupported on %s',
  async (platform) => {
    for (const source of APPLE_SOURCES) {
      status.apple.set(source, { authorization: 'unsupported', granted: false })
    }
    renderPanel(platform)
    await screen.findByRole('button', { name: 'Google' })
    expect(screen.queryByRole('heading', { name: 'On this Mac' })).toBeNull()
  }
)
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

it('uses the standard settings heading and keeps Add beside Connectors', () => {
  const { container } = render(
    <BotConnectorList connectors settingsPage title="Connectors" onAdd={() => {}}>
      <button>Slack</button>
    </BotConnectorList>
  )
  expect(container.querySelector('[data-settings-group-heading]')?.textContent).toBe('Connectors')
  expect(screen.getByRole('button', { name: 'Add connector' })).toBeTruthy()
})
