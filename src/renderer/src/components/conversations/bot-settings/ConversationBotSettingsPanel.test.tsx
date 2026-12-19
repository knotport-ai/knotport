// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { Bot, BotAgent } from '../../../../../shared/bot-types'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import type { BotConversationModelPolicy } from '../../../../../shared/bots/bot-model-chain'
import {
  BotIdSchema,
  ConversationIdSchema,
  type ChatSnapshot,
  type GroupBotMemberView,
  type GroupConversationView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import ConversationBotsSidebarPanel from './ConversationBotsSidebarPanel'

const owner = AccountIdSchema.parse('acct_owner')
const peer = AccountIdSchema.parse('acct_peer')
const dmId = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
const groupId = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334402')

type PolicyParams = {
  botId: string
  conversationId: string
  policy?: BotConversationModelPolicy
}
const AGENT_CHOICES: BotAgent[] = ['claude', 'codex', 'gemini', 'cursor', 'opencode', 'pi']
const updateGroupBot = vi.fn()
const callBotRpc = vi.fn<(bot: unknown, method: string, params: PolicyParams) => Promise<unknown>>()
const openBotSettingsPage = vi.fn()
let snapshot: ChatSnapshot = { status: 'off' }
let groups: GroupConversationView[] = []
let agentsAllowed = true
let bots: Bot[] = []

vi.mock('../../people/chat-client-store', () => ({
  getChatClientStore: () => ({
    api: { updateGroupBot },
    subscribe: () => () => {},
    getSnapshot: () => snapshot
  })
}))
vi.mock('../../people/use-people', () => ({
  usePeople: () => ({
    snapshot: {
      kind: 'ready',
      accountId: owner,
      contacts: [{ id: peer, name: 'Mira Chen', handle: '@mira', agentsAllowed }]
    }
  })
}))
vi.mock('../../bots/use-unified-groups', () => ({
  useUnifiedGroups: () => ({ accountId: owner, groups })
}))
vi.mock('@/lib/bot-catalog', () => ({ useBots: () => bots }))
vi.mock('@/lib/bot-hosts', () => ({
  callBotRpc: (bot: unknown, method: string, params: PolicyParams) =>
    callBotRpc(bot, method, params)
}))
vi.mock('../../bots/bot-settings-open', () => ({
  openBotSettingsPage: (...args: unknown[]) => openBotSettingsPage(...args)
}))
vi.mock('../../bots/use-bot-host-label', () => ({ useBotHostLabel: () => null }))
vi.mock('../../../../../shared/execution-host/execution-host', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getLocalExecutionHostLabel: () => 'Local Mac'
}))
vi.mock('../../bots/use-bot-agent-choices', () => ({
  useBotAgentMenu: () => ({
    model: { state: 'settled' },
    choices: AGENT_CHOICES
  })
}))
// The host's real agent menu needs a running host; a select stands in for the picker's choice.
vi.mock('../../bots/BotAgentLaunchPicker', () => ({
  BotAgentLaunchPicker: ({
    value,
    choices,
    onChange
  }: {
    value: { agent: string }
    choices: readonly string[]
    onChange: (setup: { agent: string }) => void
  }) => (
    <select
      aria-label={`Agent ${value.agent}`}
      value={value.agent}
      onChange={(event) => onChange({ agent: event.target.value })}
    >
      {choices.map((agent) => (
        <option key={agent} value={agent}>
          {agent}
        </option>
      ))}
    </select>
  )
}))

function member(
  id: string,
  name: string,
  overrides: Partial<GroupBotMemberView> = {}
): GroupBotMemberView {
  return {
    kind: 'bot',
    botId: BotIdSchema.parse(id),
    displayName: name,
    ownerAccountId: owner,
    invitedByAccountId: owner,
    avatarDescriptor: {
      source: 'generated',
      seed: id,
      style: 'gaze-3d',
      uploadedAsset: null,
      rendererVersion: null,
      version: 1
    },
    membershipState: 'active',
    accessScope: 'participant_conversations',
    mentionableBy: 'members',
    speakingMode: 'when_mentioned',
    agentKind: 'claude',
    hostOnline: true,
    joinedAt: '2026-12-08T18:00:00Z',
    leftAt: null,
    ...overrides
  }
}

function localBot(id: string, name: string, overrides: Partial<Bot> = {}): Bot {
  return makeTestBot({
    id,
    name,
    folderWorkspaceId: `fw-${id}`,
    agent: 'claude',
    launch: { model: 'opus' },
    ...overrides
  })
}

const research = member('bot_research', 'Research desk')
const release = member('bot_release', 'Release notes')

function directChat(botMembers: GroupBotMemberView[], peerActive = true): void {
  snapshot = {
    status: 'ready',
    accountId: owner,
    reachable: true,
    realtimeConnected: true,
    groups: [],
    revision: 1,
    conversationsByPeer: {
      [peer]: {
        id: dmId,
        peerAccountId: peer,
        peerActive,
        botMembers,
        latestSequence: 0,
        deliveredSequence: 0,
        readSequence: 0,
        peerDeliveredSequence: 0,
        peerReadSequence: 0,
        readOutboxSequence: 0,
        unreadCount: 0,
        lastMessage: null,
        updatedAt: '2026-12-08T18:00:00Z'
      }
    }
  }
  useAppStore.setState({
    activeView: 'contact-chat',
    activeContactChat: { accountId: owner, personId: peer },
    activeGroupChat: null
  })
}

function groupChat(botMembers: GroupBotMemberView[], closedAt: string | null = null): void {
  groups = [
    {
      id: groupId,
      kind: 'group',
      title: 'Launch crew',
      groupAvatarAsset: null,
      origin: 'native',
      syncState: 'synced',
      folderWorkspaceId: null,
      speakingMode: 'when_mentioned',
      closedAt,
      closedByAccountId: null,
      members: [],
      botMembers,
      latestSequence: 0,
      deliveredSequence: 0,
      readSequence: 0,
      unreadCount: 0,
      needsYouCount: 0,
      lastMessage: null,
      sidebarOrder: null,
      updatedAt: '2026-12-08T18:00:00Z'
    }
  ]
  useAppStore.setState({
    activeView: 'group-chat',
    activeContactChat: null,
    activeGroupChat: { accountId: owner, conversationId: groupId }
  })
}

/** Policies the bots' computer keeps, answered and saved through the RPC. */
const policies = new Map<string, BotConversationModelPolicy>()
let answersOthers = true

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  policies.clear()
  answersOthers = true
  agentsAllowed = true
  bots = [
    localBot('bot_research', 'Research desk', {
      fallbacks: [{ agent: 'codex' }, { agent: 'gemini' }]
    }),
    localBot('bot_release', 'Release notes', { agent: 'codex', launch: undefined })
  ]
  callBotRpc.mockImplementation(async (_bot: unknown, method: string, params: PolicyParams) => {
    const key = `${params.botId}:${params.conversationId}`
    if (method === 'bots.groupModelPolicy.set' && params.policy) {
      policies.set(key, params.policy)
    }
    return {
      botId: params.botId,
      conversationId: params.conversationId,
      policy: policies.get(key) ?? { mode: 'inherit' },
      answersOthers
    }
  })
})

afterEach(() => {
  cleanup()
  updateGroupBot.mockReset()
  callBotRpc.mockReset()
  openBotSettingsPage.mockReset()
  snapshot = { status: 'off' }
  groups = []
})

function row(name: string): HTMLElement {
  const label = screen.getByText(name, { selector: 'span[title]' })
  const found = label.closest<HTMLElement>('[data-conversation-bot-row]')
  if (!found) {
    throw new Error(`no row for ${name}`)
  }
  return found
}

function lastSet(): BotConversationModelPolicy | undefined {
  const calls = callBotRpc.mock.calls.filter(([, method]) => method === 'bots.groupModelPolicy.set')
  return calls.at(-1)?.[2].policy
}

/** The agents of the last saved allowed list, in order. */
function allowedAgents(): string[] {
  const policy = lastSet()
  return policy?.mode === 'allow' ? policy.setups.map((setup) => setup.agent) : []
}

describe('Conversation Bots tab, People DM', () => {
  it('lists only the owner’s active bots, under a Bot settings header', async () => {
    directChat([
      research,
      { ...release, ownerAccountId: peer },
      member('bot_gone', 'Gone', { membershipState: 'removed' })
    ])
    render(<ConversationBotsSidebarPanel />)
    const panel = screen.getByRole('region', { name: 'Bot settings' })
    expect(within(panel).getByText(/Which bots Mira Chen can mention/)).toBeTruthy()
    expect(screen.getByText('Research desk', { selector: 'span[title]' })).toBeTruthy()
    expect(screen.queryByText('Release notes')).toBeNull()
    expect(screen.queryByText('Gone')).toBeNull()
  })

  it('allows and revokes mentions through the chat, keeping the snapshot as the truth', async () => {
    directChat([{ ...research, mentionableBy: 'owner' }, release])
    render(<ConversationBotsSidebarPanel />)
    const control = screen.getByRole('switch', { name: 'Allow Mira Chen to mention Research desk' })
    expect(control.getAttribute('aria-checked')).toBe('false')
    updateGroupBot.mockResolvedValueOnce({ ok: false })
    fireEvent.click(control)
    expect(await screen.findByRole('alert')).toBeTruthy()
    updateGroupBot.mockResolvedValueOnce({ ok: true })
    await act(async () => {
      fireEvent.click(control)
    })
    expect(updateGroupBot).toHaveBeenLastCalledWith({
      conversationId: dmId,
      botId: research.botId,
      mentionableBy: 'members'
    })
    expect(screen.queryByRole('alert')).toBeNull()
    updateGroupBot.mockResolvedValueOnce({ ok: true })
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: /mention Release notes/ }))
    })
    expect(updateGroupBot).toHaveBeenLastCalledWith({
      conversationId: dmId,
      botId: release.botId,
      mentionableBy: 'owner'
    })
  })

  it('limits new access for a private bot or a contact without agent access, but still revokes', () => {
    agentsAllowed = false
    directChat([{ ...research, mentionableBy: 'owner' }, release])
    const { unmount } = render(<ConversationBotsSidebarPanel />)
    expect(screen.getByText(/“Use my agents” is off/)).toBeTruthy()
    expect(
      screen.getByRole('switch', { name: /mention Research desk/ }).hasAttribute('disabled')
    ).toBe(true)
    expect(
      screen.getByRole('switch', { name: /mention Release notes/ }).hasAttribute('disabled')
    ).toBe(false)
    unmount()
    agentsAllowed = true
    directChat([{ ...research, mentionableBy: 'owner', accessScope: 'private' }])
    render(<ConversationBotsSidebarPanel />)
    expect(screen.getByText('Private bot')).toBeTruthy()
    expect(
      screen.getByRole('switch', { name: /mention Research desk/ }).hasAttribute('disabled')
    ).toBe(true)
  })

  it('summarizes each bot’s model here and switches between Bot default, Pin and Allowed', async () => {
    policies.set(`bot_research:${dmId}`, {
      mode: 'pin',
      setup: { agent: 'codex' },
      allowFallback: false
    })
    directChat([research, release])
    render(<ConversationBotsSidebarPanel />)
    expect(await within(row('Research desk')).findByText('Pinned · Codex')).toBeTruthy()
    expect(await within(row('Release notes')).findByText('Bot default')).toBeTruthy()

    fireEvent.click(within(row('Release notes')).getByRole('button', { expanded: false }))
    const editor = row('Release notes')
    fireEvent.click(within(editor).getByRole('radio', { name: 'Pin to model' }))
    await waitFor(() =>
      expect(lastSet()).toEqual({ mode: 'pin', setup: { agent: 'codex' }, allowFallback: false })
    )
    expect(
      within(editor).getByRole('radio', { name: 'Pin to model' }).getAttribute('aria-checked')
    ).toBe('true')
    expect(within(editor).getByText('Pinned · Codex')).toBeTruthy()

    fireEvent.click(within(editor).getByRole('radio', { name: 'Allowed models' }))
    await waitFor(() => expect(lastSet()).toEqual({ mode: 'allow', setups: [{ agent: 'codex' }] }))
    expect(within(editor).getByText('Allowed · 1')).toBeTruthy()
    expect(within(editor).getByText(/Replies start on the first ready one/)).toBeTruthy()

    fireEvent.click(within(editor).getByRole('radio', { name: 'Bot default' }))
    await waitFor(() => expect(lastSet()).toEqual({ mode: 'inherit' }))
  })

  it('binds the fallback switch to allowFallback, its label to the pinned agent', async () => {
    policies.set(`bot_research:${dmId}`, {
      mode: 'pin',
      setup: { agent: 'codex' },
      allowFallback: false
    })
    directChat([research])
    render(<ConversationBotsSidebarPanel />)
    fireEvent.click(await within(row('Research desk')).findByText('Pinned · Codex'))
    const fallbackSwitch = await screen.findByRole('switch', {
      name: 'Use fallbacks if Codex can’t answer'
    })
    expect(fallbackSwitch.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText('Off: replies here wait for Codex.')).toBeTruthy()
    fireEvent.click(fallbackSwitch)
    await waitFor(() =>
      expect(lastSet()).toEqual({ mode: 'pin', setup: { agent: 'codex' }, allowFallback: true })
    )
    expect(fallbackSwitch.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('On: replies move down this bot’s fallbacks.')).toBeTruthy()

    fireEvent.change(screen.getByRole('combobox', { name: 'Agent codex' }), {
      target: { value: 'gemini' }
    })
    await waitFor(() =>
      expect(lastSet()).toEqual({ mode: 'pin', setup: { agent: 'gemini' }, allowFallback: true })
    )
    expect(
      screen.getByRole('switch', { name: 'Use fallbacks if Gemini can’t answer' })
    ).toBeTruthy()
  })

  it('warns politely when the person’s mentions can’t be answered, and links to the fallbacks', async () => {
    answersOthers = false
    policies.set(`bot_research:${dmId}`, { mode: 'pin', setup: { agent: 'codex' } })
    directChat([research])
    render(<ConversationBotsSidebarPanel />)
    fireEvent.click(await within(row('Research desk')).findByText('Pinned · Codex'))
    expect(await screen.findByText(/Mira Chen’s mentions won’t be answered/)).toBeTruthy()
    expect(screen.getByText('Local to this Mac · Not visible to Mira Chen')).toBeTruthy()
    const shortcut = screen.getByRole('button', { name: /Fallbacks/ })
    expect(within(shortcut).getByText('Claude → Codex → Gemini')).toBeTruthy()
    fireEvent.click(shortcut)
    expect(openBotSettingsPage).toHaveBeenCalledWith('bot_research', 'agent')
  })

  it('keeps an allowed list ordered, unique and at most five', async () => {
    policies.set(`bot_research:${dmId}`, {
      mode: 'allow',
      setups: [{ agent: 'claude' }, { agent: 'codex' }]
    })
    directChat([research])
    render(<ConversationBotsSidebarPanel />)
    fireEvent.click(await within(row('Research desk')).findByText('Allowed · 2'))
    expect(screen.getByRole('button', { name: 'Move Claude up' }).hasAttribute('disabled')).toBe(
      true
    )
    fireEvent.click(screen.getByRole('button', { name: 'Move Codex up' }))
    await waitFor(() =>
      expect(lastSet()).toEqual({
        mode: 'allow',
        setups: [{ agent: 'codex' }, { agent: 'claude' }]
      })
    )
    for (const count of [3, 4, 5]) {
      fireEvent.click(screen.getByRole('button', { name: /Add model/ }))
      await waitFor(() => expect(allowedAgents()).toHaveLength(count))
    }
    expect(new Set(allowedAgents()).size).toBe(5)
    expect(screen.getByRole('button', { name: /Add model/ }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByText('5 of 5')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Codex' }))
    await waitFor(() => expect(allowedAgents()).toHaveLength(4))
  })
})

describe('Conversation Bots tab, Group', () => {
  it('names the members, keeps the same editor, and switches off a closed group', async () => {
    groupChat([research, { ...release, mentionableBy: 'owner' }])
    const { unmount } = render(<ConversationBotsSidebarPanel />)
    expect(screen.getByText(/Which bots members can mention/)).toBeTruthy()
    const off = screen.getByRole('switch', { name: 'Allow members to mention Release notes' })
    expect(off.getAttribute('aria-checked')).toBe('false')
    // A bot members can't mention keeps its quiet Bot default out of the way.
    await within(row('Research desk')).findByText('Bot default')
    expect(within(row('Release notes')).queryByText('Bot default')).toBeNull()
    updateGroupBot.mockResolvedValueOnce({ ok: true })
    await act(async () => {
      fireEvent.click(off)
    })
    expect(updateGroupBot).toHaveBeenLastCalledWith({
      conversationId: groupId,
      botId: release.botId,
      mentionableBy: 'members'
    })

    answersOthers = false
    fireEvent.click(within(row('Research desk')).getByText('Bot default'))
    fireEvent.click(screen.getByRole('radio', { name: 'Pin to model' }))
    expect(await screen.findByText(/Other members’ mentions won’t be answered/)).toBeTruthy()
    expect(screen.getByText('Local to this Mac · Not visible to other members')).toBeTruthy()
    unmount()

    groupChat([research], '2026-12-09T00:00:00Z')
    render(<ConversationBotsSidebarPanel />)
    expect(
      screen.getByRole('switch', { name: /mention Research desk/ }).hasAttribute('disabled')
    ).toBe(true)
  })
})
