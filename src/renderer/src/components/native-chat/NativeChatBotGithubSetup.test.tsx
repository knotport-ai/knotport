// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { SessionOptionDescriptor } from '../../../../shared/native-chat/input/native-chat-session-options'
import { useAppStore } from '@/store'
import { openBotSettings } from '@/components/bots/bot-settings-open'
import { NativeChatBotGithubSetup } from './NativeChatBotGithubSetup'

vi.mock('@/app-shell/platform/user-agent-platform', () => ({ isMacUserAgent: () => true }))
vi.mock('@/app-shell/platform/web-client-location', () => ({ isLocalDesktopHost: () => true }))
vi.mock('@/components/bots/bot-settings-open', () => ({ openBotSettings: vi.fn() }))

const hostPolicy = vi.hoisted(() => ({ capability: 'unsupported' }))
vi.mock('@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability', () => ({
  useStructuredAgentSessionHostCapabilityState: () => hostPolicy.capability
}))

const bot: Bot = {
  id: 'bot',
  name: 'Fixture',
  hostId: 'local',
  folder: 'fixture-bot',
  folderWorkspaceId: 'fixture-workspace',
  agent: 'codex',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'home',
  projectId: 'project',
  createdAt: 1,
  updatedAt: 1
}

const permission = (currentValue: string): SessionOptionDescriptor[] => [
  {
    id: 'permissionMode',
    label: 'Permission mode',
    kind: { type: 'select', choices: [], currentValue },
    transport: 'agent-session',
    valueSource: 'applied',
    settable: true
  }
]

const props = {
  bot,
  sessionId: 'home',
  agent: 'codex',
  target: { kind: 'local' as const },
  options: permission('full-access')
}

beforeEach(() => {
  hostPolicy.capability = 'unsupported'
  useAppStore.setState({
    projects: [
      {
        id: 'project',
        displayName: 'Fixture project',
        badgeColor: '',
        sourceRepoIds: ['repo'],
        createdAt: 1,
        updatedAt: 1
      }
    ],
    repos: [
      {
        id: 'repo',
        displayName: 'Fixture',
        path: '/fixture/repo',
        badgeColor: '',
        addedAt: 1,
        gitRemoteIdentity: {
          canonicalKey: 'github.com/fixture/repo',
          remoteName: 'origin',
          remoteUrl: 'https://github.com/fixture/repo'
        }
      }
    ]
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useAppStore.setState({ projects: [], repos: [] })
})

it('points an eligible owner to the repository choice and offers project chat as an option', () => {
  render(<NativeChatBotGithubSetup {...props} />)
  expect(screen.getByText(/Project → GitHub issues in Bot settings/)).toBeTruthy()
  expect(screen.getByText(/use the repository’s project chat/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Open Bot settings' }))
  expect(openBotSettings).toHaveBeenCalledWith(bot.id)
})

it('omits broker setup when the local host supports ordinary owner execution', () => {
  hostPolicy.capability = 'supported'
  render(<NativeChatBotGithubSetup {...props} />)
  expect(screen.queryByRole('button', { name: 'Open Bot settings' })).toBeNull()
})

it('does not show a setup prompt for Off, other chats, remote hosts or unavailable repositories', () => {
  const selected = {
    ...bot,
    projectGitHubIssueRepo: { projectId: 'project', repoId: 'repo', repository: 'fixture/repo' }
  }
  const { rerender } = render(
    <NativeChatBotGithubSetup {...props} bot={{ ...bot, projectGitHubIssueRepo: null }} />
  )
  for (const changes of [
    { bot: selected },
    { sessionId: 'teammate-home' },
    { agent: 'claude' },
    { target: { kind: 'environment' as const, environmentId: 'paired' } },
    { options: permission('ask') },
    { bot: { ...bot, projectId: 'different-project' } }
  ]) {
    expect(screen.queryByRole('button', { name: 'Open Bot settings' })).toBeNull()
    rerender(<NativeChatBotGithubSetup {...props} {...changes} />)
  }
  expect(screen.queryByRole('button', { name: 'Open Bot settings' })).toBeNull()
})
