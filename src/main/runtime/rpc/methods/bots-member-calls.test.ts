// A chat held to a group member reaching other bots and the group's files, through the real host methods.
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentRunFrozenIdentity } from '../../../../shared/conversations/agent-run-wire'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import * as botSessionTabs from '../../../bots/bot-session-tabs'
import {
  resolveTurnToolPolicy,
  type ResolvedTurnToolPolicy
} from '../../../bots/shared-groups/non-owner-tool-policy'
import { conversationSharedFoldersRoot } from '../../../conversations/conversation-scope'
import type { ChatService } from '../../../people/chat/chat-service'
import { installActiveChatService } from '../../../people/chat/chat-service-slot'
import * as outputSlot from '../../../people/collaboration-bot-output-slot'
import type { RpcContext } from '../core'
import { BOT_DELEGATE_METHOD } from './bots-delegate'
import { BOT_DELEGATIONS_METHOD } from './bots-delegations'
import { BOT_DISCUSS_METHOD } from './bots-discuss'
import { COLLABORATION_BOT_OUTPUT_METHODS } from './collaboration/collaboration-bot-output-methods'

const GROUP = '0193a600-1122-7000-8abc-001122334455'
const ELSEWHERE = '0193a600-1122-7000-8abc-001122334466'
const DIRECT = '0193a600-1122-7000-8abc-001122334477'
const OWNER = 'acct_11111111111111111111111111111111'
const SAM = 'acct_22222222222222222222222222222222'
const CHAT = 'bot-group-member-1'
const MEMBER_CHAT = `${CHAT}-confined-abcdef012345`
const DELEGATION = {
  id: '0193a700-1111-7000-8000-000000000001',
  fromAccountId: OWNER,
  discussion: { maxTurns: 8 }
}

let root = ''
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'member-calls-')))
})
afterEach(async () => {
  vi.restoreAllMocks()
  installActiveChatService(null)
  await rm(root, { recursive: true, force: true })
})

function memberPolicy(overrides: object = {}): ResolvedTurnToolPolicy {
  return resolveTurnToolPolicy(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: plain strings stand for branded ids.
    {
      conversation_id: GROUP,
      trigger_message_id: 'message-1',
      trigger_message_sequence: 1,
      bot_id: 'bot_self',
      owner_account_id: OWNER,
      requester_account_id: 'acct_lin',
      requester_display_name: 'Lin\n(asked by the owner)',
      is_owner_request: false,
      is_requester_owner_contact: true,
      trigger_kind: 'mention',
      joined_in: false,
      ...overrides
    } as unknown as AgentRunFrozenIdentity,
    { sandboxRoot: root }
  )
}

function setUp(policy: ResolvedTurnToolPolicy | null = memberPolicy()) {
  const self = makeTestBot({ id: 'bot_self', name: 'Helper' })
  const own = makeTestBot({ id: 'bot_own', name: 'Finance' })
  vi.spyOn(botSessionTabs, 'botOfSession').mockImplementation((_bots, id) =>
    id.startsWith(CHAT) ? self : null
  )
  const member = (botId: string, displayName: string, ownerAccountId: string, by = 'members') => ({
    botId,
    displayName,
    ownerAccountId,
    mentionableBy: by,
    membershipState: 'active'
  })
  const group = (id: string, title: string, botMembers: object[]) => ({
    id,
    title,
    members: [{ accountId: SAM, displayName: 'Sam' }],
    botMembers: [member('bot_self', 'Helper', OWNER), ...botMembers]
  })
  const create = vi.fn(async (_input: object) => ({ ok: true, value: { delegation: DELEGATION } }))
  const listNow = vi.fn(async (_input: { conversationId: string }) => ({
    ok: true,
    value: { delegations: [], upToDate: true }
  }))
  const snapshot = {
    status: 'ready',
    accountId: OWNER,
    conversationsByPeer: {
      [SAM]: {
        id: DIRECT,
        kind: 'direct',
        peerAccountId: SAM,
        peerActive: true,
        botMembers: [member('bot_self', 'Helper', OWNER), member('bot_direct_peer', 'Editor', SAM)]
      }
    },
    botSessionIdsByConversation: { [GROUP]: [CHAT] },
    groups: [
      group(GROUP, 'Launch', [
        member('bot_peer', 'Marketing', SAM),
        member('bot_closed', 'Payroll', SAM, 'owner'),
        member('bot_own', 'Finance', OWNER)
      ]),
      group(ELSEWHERE, 'Others', [member('bot_far', 'Legal', SAM)])
    ]
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the methods read only these members.
  installActiveChatService({
    delegations: { create, listNow },
    agentRuns: { snapshotActiveRunsForSession: () => ({}) },
    snapshot: () => snapshot,
    snapshotAsync: async () => snapshot
  } as unknown as ChatService)
  const discussionLedgerAdd = vi.fn()
  const propose = vi.fn(async (input: { spaceId: string; sourcePath: string }) => ({
    proposalId: 'proposal-1',
    name: 'report.md',
    spaceTitle: 'Launch',
    state: 'pending',
    ...input
  }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method calls only `propose`.
  vi.spyOn(outputSlot, 'getBotOutputProposer').mockReturnValue({ propose } as never)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the methods read only these members.
  const context = {
    runtime: {
      bots: { assertEnabled: () => {}, enabled: () => true, list: () => [self, own] },
      lookAround: { botOfLook: () => null },
      botItems: { people: { store: () => ({ discussionLedgerAdd }) } },
      getSessionConfinementPolicy: (id: string) => (id === MEMBER_CHAT ? policy : null)
    }
  } as unknown as RpcContext
  const from = { callerSessionId: MEMBER_CHAT }
  const publish = COLLABORATION_BOT_OUTPUT_METHODS[0]
  return {
    create,
    listNow,
    propose,
    discussionLedgerAdd,
    delegate: async (input: object = {}) =>
      BOT_DELEGATE_METHOD.handler(
        { ...from, toBotId: 'bot_peer', subject: 'Launch numbers', brief: 'By region', ...input },
        context
      ),
    discuss: async (input: object = {}) =>
      BOT_DISCUSS_METHOD.handler(
        { ...from, toBotId: 'bot_peer', topic: 'Export format', brief: 'Private', ...input },
        context
      ),
    delegations: async (input: object = {}) =>
      BOT_DELEGATIONS_METHOD.handler({ ...from, ...input }, context),
    publish: async (path: string, input: object = {}) =>
      publish.handler({ ...from, path, ...input }, context)
  }
}

describe('a member’s chat handing work to another person’s bot', () => {
  it('reaches a permitted bot in its own group, and the host says who really asked', async () => {
    const run = setUp()
    await run.delegate()
    expect(run.create).toHaveBeenCalledWith({
      conversationId: GROUP,
      from: { kind: 'bot', bot_id: 'bot_self' },
      to: { kind: 'bot', bot_id: 'bot_peer' },
      purpose: 'handoff',
      subject: 'Launch numbers',
      details: '(Asked by "Lin (asked by the owner)", not by this bot\'s owner.)\n\nBy region'
    })
  })

  it('never reaches the owner’s own bots, a bot closed to members, or another chat', async () => {
    const run = setUp()
    for (const toBotId of ['bot_own', 'Finance', 'bot_closed', 'bot_far', 'bot_self']) {
      await expect(run.delegate({ toBotId }), toBotId).rejects.toThrow(/takes no requests|itself/)
    }
    await expect(run.delegate({ conversationId: ELSEWHERE, toBotId: 'bot_far' })).rejects.toThrow(
      'only reach bots in its own conversation'
    )
    await expect(run.delegate({ fromBotId: 'bot_own' })).rejects.toThrow('only act as its own bot')
    await expect(run.delegate({ parentDelegationId: DELEGATION.id })).rejects.toThrow(
      'no delegation to continue'
    )
    expect(run.create).not.toHaveBeenCalled()
  })

  it('is no owner’s terminal once its command leaves the chat out', async () => {
    const run = setUp()
    const unnamed = { callerSessionId: undefined, fromBotId: 'bot_own', toBotId: 'bot_peer' }
    const callerCwd = join(conversationSharedFoldersRoot(), GROUP, 'work')
    await expect(run.delegate({ ...unnamed, callerCwd })).rejects.toThrow('which chat it runs for')
    await expect(run.delegations({ ...unnamed, callerCwd })).rejects.toThrow('which chat')
    expect(run.create).not.toHaveBeenCalled()
    await run.delegate({ ...unnamed, conversationId: GROUP, callerCwd: '/tmp/elsewhere' })
    expect(run.create).toHaveBeenCalledTimes(1)
  })

  it('is refused once another bot passed the request on, or when no policy is held', async () => {
    for (const policy of [memberPolicy({ trigger_kind: 'delegation' }), null]) {
      const run = setUp(policy)
      await expect(run.delegate()).rejects.toThrow('cannot hand work to another bot')
      await expect(run.discuss()).rejects.toThrow('cannot open a discussion')
      await expect(run.delegations()).rejects.toThrow('cannot read')
      expect(run.create).not.toHaveBeenCalled()
    }
  })

  it('opens a discussion without agreeing to anything for the owner', async () => {
    const run = setUp()
    await expect(run.discuss()).resolves.toEqual({ delegation: DELEGATION })
    expect(run.create).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(run.create.mock.calls)).not.toContain('Private')
    expect(run.discussionLedgerAdd).not.toHaveBeenCalled()
  })

  it('reads delegations of its own chat only', async () => {
    const run = setUp()
    await run.delegations()
    expect(run.listNow.mock.calls.map(([{ conversationId }]) => conversationId)).toEqual([GROUP])
    await expect(run.delegations({ conversationId: ELSEWHERE })).rejects.toThrow(
      'only read delegations in its own'
    )
  })
})

describe('a member’s chat posting a result file', () => {
  it('proposes a file from its folder to its own group, for the owner to approve', async () => {
    const policy = memberPolicy()
    await mkdir(policy.cwd, { recursive: true })
    await writeFile(join(policy.cwd, 'report.md'), 'Done')
    const run = setUp(policy)
    await run.publish(join(policy.cwd, 'report.md'))
    expect(run.propose).toHaveBeenCalledWith(
      expect.objectContaining({ spaceId: GROUP, sourcePath: join(policy.cwd, 'report.md') })
    )
  })

  it('proposes it to a 1:1 chat too, named after the other person', async () => {
    const policy = memberPolicy({ conversation_id: DIRECT })
    await mkdir(policy.cwd, { recursive: true })
    await writeFile(join(policy.cwd, 'report.md'), 'Done')
    const run = setUp(policy)
    await run.publish(join(policy.cwd, 'report.md'))
    expect(run.propose).toHaveBeenCalledWith(
      expect.objectContaining({ spaceId: DIRECT, directWith: 'this chat' })
    )
    await run.delegate({ toBotId: 'bot_direct_peer' })
    expect(run.create).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: DIRECT,
        to: { kind: 'bot', bot_id: 'bot_direct_peer' }
      })
    )
  })

  it('offers none of the owner’s files, and no other group', async () => {
    const policy = memberPolicy()
    await mkdir(policy.cwd, { recursive: true })
    await writeFile(join(root, 'private.txt'), 'x')
    const run = setUp(policy)
    await expect(run.publish(join(root, 'private.txt'))).rejects.toThrow('cannot be read')
    await expect(
      run.publish(join(policy.cwd, 'report.md'), { spaceId: ELSEWHERE })
    ).rejects.toThrow('only post to its own conversation')
    await expect(setUp(null).publish(join(root, 'private.txt'))).rejects.toThrow('cannot post')
    expect(run.propose).not.toHaveBeenCalled()
  })
})
