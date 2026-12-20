// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installWebPreloadApi } from '@/web/web-preload-api'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { TooltipProvider } from '@/components/ui/tooltip'
import { openBotConnectorPage } from '@/components/bots/bot-connector-page'
import { base, Panel, stub } from '@/components/bots/bot-connectors-host-fixture'
import { webhookSummaryFixture } from '@/components/bots/webhooks/webhook-summary.test-fixture'

const bot = { ...base, googleAccounts: ['alex@example.test'] }
const server = {
  name: 'research-tools',
  detail: 'https://research.example.test/mcp?token=fixture-secret',
  remote: true
}

beforeEach(() => {
  installWebPreloadApi()
  Reflect.set(window.api, 'platform', { get: () => ({ platform: 'darwin' }) })
})

afterEach(() => {
  cleanup()
  openBotConnectorPage(null)
  publishBots([])
  vi.restoreAllMocks()
})

function showPanel(): void {
  render(
    <TooltipProvider>
      <Panel bot={bot} width={320} />
    </TooltipProvider>
  )
}

async function openDetail(name: RegExp) {
  const row = await screen.findByRole('button', { name })
  fireEvent.click(row)
  expect(
    screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)
  ).toEqual(['Connection', 'Access', 'Actions'])
  return {
    row,
    connection: within(screen.getByRole('region', { name: 'Connection' })),
    access: within(screen.getByRole('region', { name: 'Access' })),
    actions: within(screen.getByRole('region', { name: 'Actions' }))
  }
}

function replyToFixtureRequests(): void {
  const { call } = window.api.runtime
  vi.spyOn(window.api.runtime, 'call').mockImplementation(async (request) => {
    if (request.method === 'bots.tools.details') {
      return {
        id: 'fixture',
        ok: true,
        _meta: { runtimeId: 'fixture' },
        result: {
          version: 'fixture',
          server: {
            name: server.name,
            url: 'https://research.example.test/mcp',
            transport: 'http',
            headers: [{ key: 'Authorization', configured: true }]
          }
        }
      }
    }
    return call(request)
  })
}

it.each([
  [/^Google$/, 'Accounts chosen for this bot', 'Authorized Google services', 'Manage accounts…'],
  [/^Slack ·/, 'installed by Carol', 'Who can ask', 'Slack app settings'],
  [/^Linear ·/, 'Workspace authorization', 'Add person', 'Add another workspace'],
  [/^GitHub ·/, 'App installation', 'Repository access', 'Manage on GitHub'],
  [/^Jira$/, 'Held by Composio', 'People', 'Disconnect Jira'],
  [/^Research tools$/, 'Server host', 'People', 'Edit server'],
  [/^Webhooks$/, /1 hook/, /POST to a hook/, 'Add in chat']
])(
  'uses the shared sections for %s and restores row focus',
  async (name, connection, access, action) => {
    stub({
      bots: [bot],
      linearLinked: true,
      composio: true,
      owned: [server],
      webhooks: { hooks: [webhookSummaryFixture({ botId: bot.id })], calls: [] }
    })
    showPanel()
    const detail = await openDetail(name)
    expect(detail.connection.getByText(connection)).toBeTruthy()
    expect(detail.access.getByText(access)).toBeTruthy()
    expect(detail.actions.getByRole('button', { name: action })).toBeTruthy()
    const back = screen.getByRole('button', { name: 'Connectors' })
    expect(document.activeElement).toBe(back)
    fireEvent.click(back)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name })))
  }
)

it('opens the existing MCP editor without displaying URL secrets in the connector details', async () => {
  stub({ bots: [bot], linearLinked: true, composio: false, owned: [server] })
  replyToFixtureRequests()
  showPanel()
  const { actions } = await openDetail(/^Research tools$/)
  expect(screen.queryByText(/fixture-secret/)).toBeNull()
  fireEvent.click(actions.getByRole('button', { name: 'Edit server' }))
  const dialog = await screen.findByRole('dialog')
  expect(await within(dialog).findByDisplayValue('https://research.example.test/mcp')).toBeTruthy()
  expect(within(dialog).getByRole('button', { name: 'Edit details' })).toBeTruthy()
})

it('refreshes GitHub status without starting an account sign-in', async () => {
  stub({ bots: [bot], linearLinked: true, composio: false, ghSignedOut: true })
  const read = vi.spyOn(window.api.runtime, 'call')
  showPanel()
  const { actions, connection } = await openDetail(/^GitHub ·/)
  expect(connection.getByText('GitHub CLI (gh)')).toBeTruthy()
  expect(connection.getByText('gh auth login')).toBeTruthy()
  read.mockClear()
  fireEvent.click(actions.getByRole('button', { name: 'Refresh GitHub status' }))
  expect(read.mock.calls.map(([request]) => request.method)).toContain('bots.github.state')
  expect(read.mock.calls.map(([request]) => request.method)).not.toContain('bots.connect.start')
})

it('isolates uninstalled Slack and offers its setup without bot-wide sharing', async () => {
  const uninstalled = { ...bot, slack: null }
  stub({ bots: [uninstalled], linearLinked: true, composio: false })
  Reflect.set(window.api, 'botSlack', {
    state: async () => ({ ok: true, value: { state: 'not_created' } })
  })
  render(
    <TooltipProvider>
      <Panel bot={uninstalled} width={320} />
    </TooltipProvider>
  )
  const { access, connection } = await openDetail(/^Slack$/)
  expect(connection.getByRole('button', { name: 'Add to Slack' })).toBeTruthy()
  expect(access.queryByText(/Who can ask|Sam Lee|Gmail|How to ask|Posting identity/i)).toBeNull()
})

it('keeps webhook rotation and deletion within the individual hook actions', async () => {
  stub({
    bots: [bot],
    linearLinked: true,
    composio: false,
    webhooks: { hooks: [webhookSummaryFixture({ botId: bot.id })], calls: [] }
  })
  showPanel()
  const { actions } = await openDetail(/^Webhooks$/)
  const hookActions = within(actions.getByRole('region', { name: 'Actions for this hook' }))
  expect(hookActions.getByRole('button', { name: 'Rotate key…' })).toBeTruthy()
  expect(hookActions.getByRole('button', { name: 'Delete hook…' })).toBeTruthy()
  expect(hookActions.queryByRole('button', { name: 'Add in chat' })).toBeNull()
  expect(actions.getByText('Recent calls')).toBeTruthy()
})
