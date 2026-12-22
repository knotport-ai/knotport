import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { ConnectorAsker } from '../../shared/connector-asker-contract'
import type { ExternalConversationLink } from '../../shared/connectors/external-conversation-link'
import { botConversations } from './bot-conversations'
import {
  UnsupportedConfinedBotAgentError,
  applyBotSessionStartConfinement
} from './shared-groups/non-owner-confinement-enforcement'
import type { ResolvedTurnToolPolicy } from './shared-groups/non-owner-tool-policy'
import { startBotShareSession } from './team-share/bot-share-session-start'
import { answerConversation } from '../external-conversations/external-conversation-answer'
import type { ExternalConversationHost } from '../external-conversations/external-conversation-host'
import type { ExternalConversationLinkStore } from '../external-conversations/external-conversation-links'
import { hardenForThisTest } from '../security/nightly-hardening.test-fixture'

function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-1',
    name: 'Helper',
    hostId: 'local',
    folder: 'helper',
    folderWorkspaceId: 'folder-helper',
    agent: 'codex',
    avatar: null,
    paused: false,
    permissionMode: 'full-access',
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'home-chat-1',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('non-owner external connector & team-shared bot confinement (P0-4)', () => {
  it('holds non-owner Slack, Linear, and GitHub thread requests to their asker without cutting off tools', async () => {
    const bot = makeBot({ agent: 'claude' })
    const starts: { actsFor: unknown[]; policy: ResolvedTurnToolPolicy | undefined }[] = []
    const ensureChat = vi.fn(async () => 'owner-home-chat')
    const convs = botConversations({
      bots: { enabled: () => true, list: () => [bot] },
      ensureChat,
      startSession: async (_bot, actsFor, turnPolicy) => {
        starts.push({ actsFor, policy: turnPolicy })
        return `session-${starts.length}`
      },
      botWork: { pullRequests: async () => [] }
    })

    for (const source of ['slack', 'linear', 'github'] as const) {
      await convs.open(
        { kind: 'bot', botId: bot.id },
        {
          key: { source, externalId: `W1:T1:${source}` },
          asker: ConnectorAsker.parse({
            userId: `U-${source}-member`,
            role: 'member',
            place: { kind: 'public_channel', id: 'C1' },
            text: 'run shell command',
            context: []
          })
        }
      )
    }

    expect(starts).toHaveLength(3)
    for (const entry of starts) {
      expect(entry.policy).toBeDefined()
      expect(entry.policy?.confined).toBe(true)
      expect(entry.policy?.isOwnerRequest).toBe(false)
      // Held to the asker, with the tools left to the model; the host still starts no worker for it.
      expect(entry.policy?.allowShellExec).toBe(true)
      expect(entry.policy?.allowLocalFileRead).toBe(true)
      expect(entry.policy?.allowMcpServers).toBe(true)
      expect(entry.policy?.disallowedTools).toEqual([])
      expect(entry.policy?.allowLocalWorkerDispatch).toBe(false)
      expect(entry.policy?.cwd).toContain('shared-sandboxes')
    }
    expect(ensureChat).not.toHaveBeenCalled()
  })

  it('does not route non-owner bot-chat DMs into the owner unconfined Home Chat', async () => {
    const bot = makeBot({ agent: 'codex' })
    const ensureChat = vi.fn(async () => 'owner-home-chat')
    const startSession = vi.fn(
      async (_bot: Bot, _actsFor: unknown[], _turnPolicy?: ResolvedTurnToolPolicy) =>
        'confined-dm-session'
    )
    const convs = botConversations({
      bots: { enabled: () => true, list: () => [bot] },
      ensureChat,
      startSession,
      botWork: { pullRequests: async () => [] }
    })

    const nonOwnerDm = await convs.open(
      { kind: 'bot-chat', botId: bot.id },
      {
        key: { source: 'slack', externalId: 'T1:D1:member' },
        asker: ConnectorAsker.parse({
          userId: 'U-member',
          role: 'member',
          place: { kind: 'direct_message', id: 'D1' },
          text: 'hello',
          context: []
        })
      }
    )
    expect(nonOwnerDm.sessionId).toBe('confined-dm-session')
    expect(ensureChat).not.toHaveBeenCalled()
    expect(startSession).toHaveBeenCalledTimes(1)
    expect(startSession.mock.calls[0]?.[2]?.confined).toBe(true)

    const ownerDm = await convs.open(
      { kind: 'bot-chat', botId: bot.id },
      {
        key: { source: 'slack', externalId: 'T1:D1:owner' },
        asker: ConnectorAsker.parse({
          userId: 'U-owner',
          role: 'owner',
          place: { kind: 'direct_message', id: 'D1' },
          text: 'hello',
          context: []
        })
      }
    )
    expect(ownerDm.sessionId).toBe('owner-home-chat')
    expect(ensureChat).toHaveBeenCalledTimes(1)
  })

  it('under Nightly hardening, fails closed when a non-owner triggers a confined session on an unsupported backend (e.g. pi/gemini)', async () => {
    hardenForThisTest()
    const bot = makeBot({ agent: 'gemini' })
    const convs = botConversations({
      bots: { enabled: () => true, list: () => [bot] },
      ensureChat: async () => 'owner-home',
      startSession: async (target, _actsFor, turnPolicy) => {
        await applyBotSessionStartConfinement(target.agent, 'sess-1', {
          confined: true,
          turnPolicy
        })
        return 'sess-1'
      },
      botWork: { pullRequests: async () => [] }
    })

    await expect(
      convs.open(
        { kind: 'bot', botId: bot.id },
        {
          key: { source: 'linear', externalId: 'W1:ISS-1' },
          asker: ConnectorAsker.parse({
            userId: 'U-member',
            role: 'member',
            place: { kind: 'issue', id: 'ISS-1' },
            text: 'delete files',
            context: []
          })
        }
      )
    ).rejects.toBeInstanceOf(UnsupportedConfinedBotAgentError)
  })

  it('under Nightly hardening, confines Team-Shared Bot sessions for non-owner teammates and fails closed on unsupported agents', async () => {
    hardenForThisTest()
    const bot = makeBot({ agent: 'pi' })
    const runtime = {
      bots: { list: () => [bot] },
      getOrchestrationDb: () => ({ recordBotConversationActsFor: vi.fn() }),
      requireStore: () => ({ getSettings: () => ({}) }),
      setSessionConfinementPolicy: vi.fn()
    } as never

    await expect(
      startBotShareSession(runtime, bot, {
        kind: 'bot-share',
        botId: bot.id,
        accountId: 'acc-teammate',
        viewsOwnerList: true
      })
    ).rejects.toBeInstanceOf(UnsupportedConfinedBotAgentError)
  })
})

describe('external-conversation-answer owner-only execution approval guard (P0-4)', () => {
  function makeLink(botId?: string): ExternalConversationLink {
    return {
      source: 'slack',
      externalId: 'T1:C1:123',
      paneKey: 'pane-1',
      sessionId: 'sess-1',
      agent: 'codex',
      createdAt: 1,
      ...(botId ? { bot: { kind: 'bot', botId } } : {})
    }
  }

  function makeStore(link: ExternalConversationLink): ExternalConversationLinkStore {
    return {
      getRepos: () => [],
      getAllWorktreeMeta: () => ({}),
      getAllWorktreeMetaForHost: () => ({}),
      getFolderWorkspaces: () => [
        {
          id: 'folder-helper',
          name: 'Helper',
          path: '/tmp/helper',
          externalConversations: [link]
        }
      ],
      getFolderWorkspace: () => ({
        id: 'folder-helper',
        name: 'Helper',
        path: '/tmp/helper',
        externalConversations: [link]
      }),
      getWorktreeMeta: () => undefined,
      updateWorktreeMeta: () => {},
      updateFolderWorkspace: () => {}
    } as unknown as ExternalConversationLinkStore
  }

  function makeApprovalHost(kind: 'approval' | 'question' = 'approval') {
    const respondToPrompt = vi.fn(async () => ({ ok: true as const }))
    const item =
      kind === 'approval'
        ? {
            itemId: 'prompt-1',
            revision: 1,
            body: {
              kind: 'approval' as const,
              displayName: 'Bash',
              title: 'Run shell command',
              options: [{ id: 'allow', label: 'Allow' }]
            }
          }
        : {
            itemId: 'prompt-1',
            revision: 1,
            body: {
              kind: 'question' as const,
              questions: [
                {
                  id: 'q1',
                  question: 'Which format?',
                  multiSelect: false,
                  options: [{ id: 'opt-1', label: 'JSON' }]
                }
              ]
            }
          }
    const chat = {
      currentWork: vi.fn(async () => ({
        actionablePrompts: () => [item]
      })),
      respondToPrompt,
      deps: { store: { getConversation: () => ({ currentFence: 1 }) } }
    }
    const host: ExternalConversationHost = {
      bots: {
        refusal: () => null,
        open: async () => {
          throw new Error('unused')
        },
        workLinks: async () => []
      },
      chat: {
        current: () => chat as never
      } as never
    }
    return { host, respondToPrompt }
  }

  it('rejects non-owner in-thread tool/shell approval clicks without forwarding to the agent', async () => {
    const link = makeLink('bot-1')
    const { host, respondToPrompt } = makeApprovalHost('approval')
    const controller = new AbortController()

    // Case 1: Thread acts for a non-owner member
    const memberResult = await answerConversation(
      host,
      { store: makeStore(link), actsForOf: () => 'member:U-teammate', events: null },
      { source: 'slack', externalId: link.externalId },
      { promptId: 'prompt-1', optionId: 'allow', signal: controller.signal }
    )
    expect(memberResult).toEqual({ outcome: 'refused', reason: 'owner_approval_required' })

    // Case 2: Thread actsFor is unknown/unverified (fail closed for Bot links)
    const unknownResult = await answerConversation(
      host,
      { store: makeStore(link), actsForOf: () => undefined, events: null },
      { source: 'slack', externalId: link.externalId },
      { promptId: 'prompt-1', optionId: 'allow', signal: controller.signal }
    )
    expect(unknownResult).toEqual({ outcome: 'refused', reason: 'owner_approval_required' })

    // Case 3: Explicit non-owner responder role even on an owner thread
    const spoofedClick = await answerConversation(
      host,
      { store: makeStore(link), actsForOf: () => 'owner', events: null },
      { source: 'slack', externalId: link.externalId },
      {
        promptId: 'prompt-1',
        optionId: 'allow',
        answeredByRole: 'member',
        signal: controller.signal
      }
    )
    expect(spoofedClick).toEqual({ outcome: 'refused', reason: 'owner_approval_required' })
    expect(respondToPrompt).not.toHaveBeenCalled()
  })

  it('allows verified owner approvals and non-approval clarification questions', async () => {
    const link = makeLink('bot-1')
    const { host, respondToPrompt } = makeApprovalHost('approval')
    const controller = new AbortController()

    const ownerResult = await answerConversation(
      host,
      { store: makeStore(link), actsForOf: () => 'owner', events: null },
      { source: 'slack', externalId: link.externalId },
      { promptId: 'prompt-1', optionId: 'allow', signal: controller.signal }
    )
    expect(ownerResult).toEqual({ outcome: 'accepted' })
    expect(respondToPrompt).toHaveBeenCalledTimes(1)

    const { host: qHost, respondToPrompt: qRespond } = makeApprovalHost('question')
    const qResult = await answerConversation(
      qHost,
      { store: makeStore(link), actsForOf: () => 'member:U-teammate', events: null },
      { source: 'slack', externalId: link.externalId },
      { promptId: 'prompt-1', optionId: '1', signal: controller.signal }
    )
    expect(qResult).toEqual({ outcome: 'accepted' })
    expect(qRespond).toHaveBeenCalledTimes(1)
  })
})
