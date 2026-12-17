// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NativeChatConnectorOfferCard } from './NativeChatConnectorOfferCard'

const state = vi.hoisted(() => ({ githubReady: false }))

vi.mock('@/lib/bot-catalog', () => ({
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
  useConnectorSetup: () => ({ start: vi.fn(), dialogs: null })
}))
vi.mock('./NativeChatOfferActions', () => ({
  useNativeChatOffer: () => ({}),
  NativeChatOfferActions: ({ children }: { children: React.ReactNode }) => children
}))

afterEach(() => {
  cleanup()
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
