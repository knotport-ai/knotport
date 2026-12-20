// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  withBotOfferAnswer,
  type BotOfferAnswer,
  type BotOfferAnswerUpdate
} from '../../../../shared/bots/bot-offer-answers'
import type { Bot } from '../../../../shared/bot-types'
import type { ConnectorGroup } from '../../../../shared/bots/bot-connector-offer'
import { NativeChatBotKickoffContext } from './native-chat-bot-kickoff-view'
import { ConnectorOfferGroup } from './ConnectorOfferGroup'

const state = vi.hoisted((): { answers: BotOfferAnswer[]; installed: boolean; fresh: boolean } => ({
  answers: [],
  installed: false,
  fresh: true
}))
const apple = vi.hoisted(() => ({ calendar: true, reminders: false, granted: false }))
const bot: Bot = {
  id: 'b',
  hostId: 'local',
  name: 'Ada',
  folder: 'ada',
  folderWorkspaceId: 'fw',
  agent: 'claude',
  avatar: null,
  paused: false,
  members: [],
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  slack: { appId: 'a', teamId: 't' },
  linear: { workspaceId: 'w', workspaceName: 'Team' },
  github: null,
  createdAt: 1,
  updatedAt: 1,
  chatSessionId: 'chat'
}
vi.mock('@/lib/bot-catalog', () => ({
  useBotHostConnectorStatus: () => 'ok',
  useCardBot: () => ({ bot: { ...bot, offerAnswers: state.answers }, ref: bot }),
  updateBot: async (_ref: unknown, { offerAnswer }: { offerAnswer: BotOfferAnswerUpdate }) => {
    state.answers = withBotOfferAnswer(state.answers, offerAnswer)
  }
}))
vi.mock('@/lib/bot-hosts', () => ({
  botTarget: () => ({ kind: 'local' }),
  callBotRpc: async (_bot: unknown, method: string, args?: { source: string }) =>
    method === 'bots.apple.access'
      ? {
          authorization: (args?.source === 'apple-calendar' ? apple.calendar : apple.reminders)
            ? 'fullAccess'
            : 'writeOnly',
          granted: args?.source === 'apple-calendar' || apple.granted
        }
      : { bots: [bot], connectorStatus: 'ok' }
}))
vi.mock('../bots/bot-host-capability', () => ({ botHostTakes: () => true }))
vi.mock('@/lib/bot-slack-state', () => ({
  useBotSlackSnapshot: () => ({ status: 'ready', slack: {} }),
  refreshBotSlack: async () => ({ status: 'ready', slack: {} }),
  slackTeamState: () => ({ state: 'installed', teamName: 'Team' })
}))
vi.mock('@/lib/bot-linear-state', () => {
  const view = (installed: boolean) => ({
    status: 'ready',
    linear: { workspaces: [{ installed, workspaceId: 'w', name: 'Team' }] }
  })
  return {
    useBotLinear: () => view(state.installed),
    refreshBotLinear: async () => view(state.fresh)
  }
})
vi.mock('@/lib/bot-github-state', () => ({ useBotGitHubRead: () => null }))
vi.mock('../bots/google/google-connect-client', () => ({ useGoogleHost: () => null }))
const group: ConnectorGroup = {
  offerGroupId: 'group',
  sessionId: 'chat',
  requiredConnectorIds: ['slack', 'linear'],
  continuationLabel: 'Review issues',
  continuationPrompt: 'Review the team backlog.'
}
const send = vi.fn(async () => true)
const view = {
  live: false,
  bot,
  send,
  sendBlockedReason: () => undefined,
  sessionId: 'chat',
  firstScreen: null,
  firstKickoffId: null
}
function card() {
  return (
    <NativeChatBotKickoffContext.Provider value={view}>
      <ConnectorOfferGroup
        bot={bot}
        group={group}
        offer={{ botId: 'b', source: 'slack', workspace: 'Team', group }}
        renderCard={(entry) => entry.source}
        fallback="Fallback"
      />
    </NativeChatBotKickoffContext.Provider>
  )
}
afterEach(() => {
  cleanup()
  state.answers = []
  state.installed = false
  state.fresh = true
  send.mockClear()
})
it('waits for both verified links and claims once across windows, repeat clicks and reload', async () => {
  const first = render(card())
  expect(screen.getByText('1 of 2 connectors ready')).toBeTruthy()
  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true)
  state.installed = true
  first.rerender(card())
  render(card())
  expect(send).not.toHaveBeenCalled()
  const buttons = screen.getAllByRole('button')
  for (const button of buttons) {
    fireEvent.click(button)
    fireEvent.click(button)
  }
  await waitFor(() =>
    expect(send).toHaveBeenCalledExactlyOnceWith(group.continuationPrompt, 'continuation')
  )
  cleanup()
  render(card())
  expect(screen.queryByRole('button')).toBeNull()
  expect(send).toHaveBeenCalledTimes(1)
})
it('returns the claim when the link disappears before send', async () => {
  state.installed = true
  state.fresh = false
  render(card())
  fireEvent.click(screen.getByRole('button'))
  await waitFor(() => expect(state.answers).toEqual([{ cardId: 'connector-continuation:group' }]))
  expect(send).not.toHaveBeenCalled()
})

it('does not send into a different chat if the original view closes during verification', async () => {
  state.installed = true
  const active = render(card())
  fireEvent.click(screen.getByRole('button'))
  active.unmount()
  await waitFor(() => expect(state.answers).toEqual([{ cardId: 'connector-continuation:group' }]))
  expect(send).not.toHaveBeenCalled()
})

it('needs both Apple grants and Full Access, rechecking on focus and before send', async () => {
  const both: ConnectorGroup = {
    ...group,
    requiredConnectorIds: ['apple-calendar', 'apple-reminders']
  }
  render(
    <NativeChatBotKickoffContext.Provider value={view}>
      <ConnectorOfferGroup
        bot={bot}
        group={both}
        offer={{ botId: 'b', source: 'apple-calendar', group: both }}
        renderCard={(entry) => entry.source}
        fallback="Fallback"
      />
    </NativeChatBotKickoffContext.Provider>
  )
  await screen.findByText('1 of 2 connectors ready')
  apple.reminders = true
  fireEvent.focus(window)
  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true)
  apple.granted = true
  fireEvent.focus(window)
  await waitFor(() => expect(screen.getByRole('button').hasAttribute('disabled')).toBe(false))
  expect(send).not.toHaveBeenCalled()
  apple.calendar = false
  fireEvent.click(screen.getByRole('button'))
  await waitFor(() => expect(state.answers).toEqual([{ cardId: 'connector-continuation:group' }]))
  expect(send).not.toHaveBeenCalled()
  fireEvent.focus(window)
  await screen.findByText('1 of 2 connectors ready')
})
