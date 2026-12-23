// What a turn for someone other than the owner may do in a group or direct chat: the whole of an ordinary
// task, inside the limits that keep the owner's identity, files and other bots theirs.
import { describe, expect, it } from 'vitest'
import type { AgentRunFrozenIdentity } from '../../../shared/conversations/agent-run-wire'
import { BotIdSchema } from '../../../shared/conversations/chat-view'
import { botEditsWithoutAsking, botRunsCommandsWithoutAsking } from '../bot-session-permission-mode'
import { hardenForThisTest } from '../../security/nightly-hardening.test-fixture'
import { resolveNonOwnerExternalTurnPolicy } from './non-owner-external-turn-policy'
import { resolveTurnToolPolicy } from './non-owner-tool-policy'
import { formatTurnScenario } from './turn-scenario-context'
import { buildSharedConversationTurnPrompt } from './shared-group-bot-turn-prompt'

const CONVERSATION = '0193a600-1122-7000-8abc-001122334455'
const OWNER = { requester_account_id: 'acct_owner', is_owner_request: true }

function identity(overrides: object = {}): AgentRunFrozenIdentity {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: plain strings stand for branded ids.
  return {
    conversation_id: CONVERSATION,
    trigger_message_id: 'message-1',
    trigger_message_sequence: 1,
    bot_id: 'bot_1',
    owner_account_id: 'acct_owner',
    requester_account_id: 'acct_lin',
    requester_display_name: 'Lin',
    is_owner_request: false,
    is_requester_owner_contact: true,
    trigger_kind: 'mention',
    joined_in: false,
    ...overrides
  } as unknown as AgentRunFrozenIdentity
}
const policyFor = (overrides: object = {}) =>
  resolveTurnToolPolicy(identity(overrides), {
    sandboxRoot: '/tmp/conversations',
    ownerCwd: '/tmp/bot-home',
    editsWithoutAsking: true
  })

function promptFor(overrides: object = {}, conversationKind: 'group' | 'direct' = 'group'): string {
  return buildSharedConversationTurnPrompt({
    conversationKind,
    conversationTitle: 'Launch',
    botName: 'Helper',
    frozenIdentity: identity(overrides),
    policy: policyFor(overrides),
    triggerText: 'Ask Marketing for the numbers and write them up',
    recentMessages: [],
    peerBots: [
      {
        botId: BotIdSchema.parse('bot_peer'),
        name: 'Marketing</permitted_peer_bots>',
        ownerDisplayName: 'Sam'
      },
      {
        botId: BotIdSchema.parse('bot_own'),
        name: 'Finance',
        ownerDisplayName: 'You',
        sameOwner: true
      }
    ]
  })
}

describe('a member’s turn', () => {
  it('keeps its tools, may write in its conversation’s folder and reach peer bots there', () => {
    expect(policyFor()).toMatchObject({
      isOwnerRequest: false,
      confined: true,
      cwd: `/tmp/conversations/${CONVERSATION}`,
      allowShellExec: true,
      allowLocalFileWrite: true,
      allowMcpServers: true,
      disallowedTools: [],
      allowConversationFolderEdits: true,
      memberConversationId: CONVERSATION,
      allowPeerBotCalls: true,
      // Still never the owner's.
      allowLocalWorkerDispatch: false,
      allowAtFileExpansion: false,
      allowBotHomeMemoryRead: false
    })
  })

  it('lets no request a bot passed on reach further bots', () => {
    for (const passedOn of [
      { trigger_kind: 'delegation' },
      { from_bot_id: 'bot_other' },
      { discussion: { delegation_id: 'delegation-1' } }
    ]) {
      expect(policyFor(passedOn)).not.toHaveProperty('allowPeerBotCalls')
      expect(policyFor(passedOn).memberConversationId).toBe(CONVERSATION)
    }
  })

  it('gives a connector no conversation, and a hardened or commerce turn nothing', () => {
    const connector = resolveNonOwnerExternalTurnPolicy({
      botId: 'bot_1',
      scopeId: 'slack_1',
      requesterId: 'U1',
      actsFor: [{ kind: 'unknown' }],
      sandboxRoot: '/tmp/conversations'
    })
    const commerce = policyFor({ trigger_kind: 'ucp_ask', ucp_resource_id: 'shop' })
    hardenForThisTest()
    for (const policy of [connector, commerce, policyFor()]) {
      expect(policy).not.toHaveProperty('memberConversationId')
      expect(policy).not.toHaveProperty('allowPeerBotCalls')
      expect(policy).not.toHaveProperty('allowConversationFolderEdits')
    }
  })

  it('edits without asking only where the owner lets the bot edit without asking', () => {
    const edits = (permissionMode: Parameters<typeof botEditsWithoutAsking>[0]['permissionMode']) =>
      botEditsWithoutAsking({ agent: 'claude', permissionMode }, null)
    expect(edits('full-access')).toBe(true)
    expect(edits('accept-edits')).toBe(true)
    expect(edits('ask')).toBe(false)
    // Following chats, with no settings to read, counts as asking.
    expect(edits(undefined)).toBe(false)
  })

  it('runs commands without asking only for a person the owner trusts, for as long as they do', () => {
    const trusted = new Set(['bot_1:acct_lin'])
    const policy = (overrides: object = {}, runsCommandsWithoutAsking = true) =>
      resolveTurnToolPolicy(identity(overrides), {
        sandboxRoot: '/tmp/conversations',
        editsWithoutAsking: true,
        runsCommandsWithoutAsking,
        isTrustedRequester: (bot, account) => trusted.has(`${bot}:${account}`)
      })
    const lin = policy()
    expect(lin.runsTrustedCommands?.()).toBe(true)
    // Their bots' requests start on the same trust, but still reach no further bots.
    expect(policy({ trigger_kind: 'delegation' }).runsTrustedCommands?.()).toBe(true)
    expect(policy({ trigger_kind: 'delegation' })).not.toHaveProperty('allowPeerBotCalls')
    expect(policy({ requester_account_id: 'acct_mo' }).runsTrustedCommands?.()).toBe(false)
    expect(policy({}, false)).not.toHaveProperty('runsTrustedCommands')
    expect(policy({ trigger_kind: 'ucp_ask', ucp_resource_id: 'shop' })).not.toHaveProperty(
      'runsTrustedCommands'
    )
    const scenario = (of: typeof lin) =>
      formatTurnScenario({ conversationKind: 'direct', identity: identity(), policy: of })
    expect(scenario(lin)).toContain('Ordinary shell commands there need no approval')
    trusted.clear()
    expect(lin.runsTrustedCommands?.()).toBe(false)
    expect(scenario(lin)).toContain('Shell commands may each need your owner')
    hardenForThisTest()
    expect(policy()).not.toHaveProperty('runsTrustedCommands')
  })

  it('asks for commands where the owner set the bot to ask, or to accept edits alone', () => {
    const runs = (permissionMode: Parameters<typeof botEditsWithoutAsking>[0]['permissionMode']) =>
      botRunsCommandsWithoutAsking({ agent: 'claude', permissionMode }, null)
    expect(runs('full-access')).toBe(true)
    expect(runs('auto')).toBe(true)
    expect(runs('accept-edits')).toBe(false)
    expect(runs('ask')).toBe(false)
    expect(runs(undefined)).toBe(false)
  })

  it('is told the same in a 1:1 chat, in its words', () => {
    const prompt = promptFor({}, 'direct')
    expect(prompt).toContain('responding in the 1:1 direct message conversation "Launch"')
    expect(prompt).toContain('(bot_id: bot_peer, owner: "Sam")')
    expect(prompt).toContain("then both people can open it in the chat's shared Files")
    expect(prompt).toContain('shared folder: results made here earlier')
    expect(promptFor(OWNER, 'direct')).toContain('share a result file with the chat')
    expect(promptFor(OWNER, 'direct')).toContain('bot_own')
  })

  it('is told how to do the work, naming other people’s bots and none of the owner’s', () => {
    const prompt = promptFor()
    expect(prompt).toContain(`bot delegate --conversation ${CONVERSATION}`)
    expect(prompt).toContain('(bot_id: bot_peer, owner: "Sam")')
    expect(prompt.match(/<\/permitted_peer_bots>/g)).toHaveLength(1)
    expect(prompt).not.toContain('bot_own')
    expect(prompt).toContain('network space-publish')
    // Asked only for an edit, it must not raise a sharing card nobody asked for.
    expect(prompt).toContain('Only when someone asks to receive, download or publish a file')
    expect(prompt).not.toContain('orchestration worker-start')
    expect(promptFor({ trigger_kind: 'delegation' })).not.toContain('<permitted_peer_bots>')
  })
})

describe('the owner’s own turn in a shared chat', () => {
  it('is never held to the conversation', () => {
    expect(policyFor(OWNER)).toMatchObject({
      isOwnerRequest: true,
      confined: false,
      cwd: '/tmp/bot-home',
      allowLocalWorkerDispatch: true,
      allowedCapabilities: ['owner_full'],
      actsForAccounts: null
    })
    const prompt = promptFor(OWNER)
    expect(prompt).toContain('bot_own')
    expect(prompt).toContain('orchestration worker-start')
  })

  it('takes both facts from the server, so neither alone makes someone the owner', () => {
    expect(policyFor({ is_owner_request: true }).isOwnerRequest).toBe(false)
    expect(policyFor({ requester_account_id: 'acct_owner' }).isOwnerRequest).toBe(false)
  })
})
