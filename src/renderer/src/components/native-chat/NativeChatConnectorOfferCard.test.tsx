// @vitest-environment happy-dom
import type * as RuntimeModule from '@/lib/bot-hosts'
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ComposioSetupChatCard } from '../bots/composio/ComposioSetupChatCard'
import { NativeChatConnectorOfferCard } from './NativeChatConnectorOfferCard'

const state = vi.hoisted(() => ({
  githubReady: false,
  start: vi.fn(),
  grant: vi.fn(async () => ({})),
  connect: vi.fn(async () => ({}))
}))

it.each([
  ['apple-calendar', 'Apple Calendar'],
  ['apple-reminders', 'Apple Reminders']
] as const)('keeps the compact chat offer for %s', async (source, service) => {
  state.grant.mockResolvedValue({ authorization: 'notDetermined', granted: false })
  try {
    render(
      <NativeChatConnectorOfferCard
        offer={{ botId: 'bot', source }}
        messageId="offer"
        fallback=""
      />
    )
    const connect = await screen.findByRole('button', { name: `Connect ${service}` })
    expect(connect.classList.contains('w-full')).toBe(true)
    expect(connect.classList.contains('rounded-full')).toBe(true)
    expect(connect.closest('[data-connector-card]')?.classList.contains('rounded-[20px]')).toBe(
      true
    )
  } finally {
    state.grant.mockResolvedValue({})
  }
})

vi.mock('@/lib/bot-catalog', () => ({
  refreshBotHost: vi.fn(),
  useBots: () => [{ id: 'bot', name: 'Test bot', hostId: 'local' }],
  useCardBot: () => ({
    bot: { id: 'bot', hostId: 'local', name: 'Test bot', github: null, slack: null }
  })
}))
vi.mock('@/lib/bot-github-state', () => ({
  useBotGitHub: () =>
    state.githubReady ? { status: 'ready', github: { installations: [] } } : { status: 'off' }
}))
vi.mock('@/lib/bot-slack-state', () => ({ useBotSlack: () => ({ status: 'loading' }) }))
vi.mock('../bots/knotport-cloud-signed-out', () => ({ useKnotportCloudNeedsSignIn: () => false }))
vi.mock('../bots/github/GhSignedOutLine', () => ({ useGhSignedOutHost: () => null }))
vi.mock('../bots/ConnectorSetupDialogs', () => ({
  useConnectorSetup: () => ({ start: state.start, dialogs: null })
}))
vi.mock('./NativeChatOfferActions', () => ({
  useNativeChatOffer: () => ({}),
  NativeChatOfferActions: ({ children }: { children: React.ReactNode }) => children
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  state.githubReady = false
})

it('hides a previously saved GitHub setup offer while the connector is off', () => {
  const { container, rerender } = render(
    <NativeChatConnectorOfferCard
      offer={{ botId: 'bot', source: 'github' }}
      messageId="offer"
      fallback="Open Knotport to connect GitHub."
    />
  )
  expect(container.textContent).toBe('')
  state.githubReady = true
  rerender(
    <NativeChatConnectorOfferCard
      offer={{ botId: 'bot', source: 'github' }}
      messageId="offer"
      fallback="Open Knotport to connect GitHub."
    />
  )
  expect(
    screen.getByRole('button', { name: 'Connect GitHub' }).closest('[data-connector-card]')
  ).toBeTruthy()
})

it('keeps a Slack setup offer visible while GitHub is off', () => {
  render(
    <NativeChatConnectorOfferCard
      offer={{ botId: 'bot', source: 'slack' }}
      messageId="offer"
      fallback="Open Knotport to connect Slack."
    />
  )
  expect(screen.getByRole('button', { name: 'Connect Slack' })).toBeTruthy()
})
vi.mock('@/lib/bot-hosts', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeModule>()),
  callBotRpc: state.grant
}))
vi.mock('../bots/google/google-connect-client', () => ({
  useGoogleHost: () => ({ status: 'loading' })
}))
vi.mock('../bots/google/use-google-sign-in', () => ({
  useGoogleSignIn: () => ({ state: { kind: 'idle' } })
}))
vi.mock('../bots/google/use-google-new-app', () => ({ useGoogleNewApp: () => ({}) }))
vi.mock('../bots/google/use-turn-on-bot-google', () => ({ useTurnOnBotGoogle: () => vi.fn() }))
vi.mock('../settings/host-scope/use-host-setting', () => ({
  useSettingsHostLabel: () => 'Computer'
}))
vi.mock('../settings/mcp-servers/use-mcp-servers', () => ({
  useStableMcpTarget: (target: unknown) => target,
  useMcpServers: () => ({
    list: {
      servers: [{ id: 'managed', name: 'Notes', agentsOff: [], workspaces: { later: true } }]
    },
    reload: vi.fn()
  })
}))
vi.mock('../bots/composio/composio-client', () => ({
  useComposioBot: () => ({ status: { key: 'ok' } }),
  readComposioApp: async () => ({ signIn: 'oauth' }),
  connectComposioApp: state.connect
}))

it.each(['Cancel', 'Escape'])('restores focus on %s without setup', async (how) => {
  render(
    <NativeChatConnectorOfferCard
      offer={{ botId: 'bot', source: 'slack' }}
      messageId="test"
      fallback=""
    />
  )
  const trigger = screen.getByRole('button', { name: 'Connect Slack' })
  trigger.focus()
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog')
  if (how === 'Cancel') {
    fireEvent.click(screen.getByRole('button', { name: how }))
  } else {
    fireEvent.keyDown(dialog, { key: 'Escape' })
  }
  await waitFor(() => expect(document.activeElement === trigger).toBe(true))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(state.start).not.toHaveBeenCalled()
})

it.each(['github', 'slack', 'linear', 'google', 'mcp', 'composio'] as const)(
  'starts %s only after Continue',
  async (source) => {
    state.githubReady = true
    render(
      source === 'composio' ? (
        <ComposioSetupChatCard
          card={{ card: 'connect', botId: 'bot', app: { slug: 'notes', name: 'Notes' } }}
          fallback=""
        />
      ) : (
        <NativeChatConnectorOfferCard
          offer={{ botId: 'bot', source, ...(source === 'mcp' ? { serverId: 'managed' } : {}) }}
          messageId="test"
          fallback=""
        />
      )
    )
    fireEvent.click(screen.getByRole('button', { name: /^Connect / }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(state.start).not.toHaveBeenCalled()
    expect(state.grant).not.toHaveBeenCalled()
    expect(state.connect).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    if (source === 'mcp') {
      expect(state.grant).toHaveBeenCalledWith(expect.anything(), 'bots.tools.setHostMcpServers', {
        botId: 'bot',
        enabled: true,
        serverId: 'managed',
        serverName: 'Notes'
      })
    } else if (source === 'composio') {
      expect(state.connect).toHaveBeenCalledWith(expect.anything(), 'notes', { name: 'Notes' })
    } else {
      expect(state.start.mock.calls[0]?.[0]).toBe(source)
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  }
)
