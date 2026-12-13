import { expect, it } from 'vitest'
import {
  BotIdSchema,
  ConversationIdSchema,
  type ChatSnapshot
} from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { canAccessSharedBotApproval } from './shared-bot-approval-access'
import {
  respondToSharedBotPendingApproval,
  SharedBotPendingApprovalRegistry,
  type ScopedSharedBotPendingApproval
} from './shared-bot-pending-approvals'

it('refuses foreign or withdrawn approvals and settles an admitted conversation prompt once', async () => {
  const a = AccountIdSchema.parse('account-a')
  const b = AccountIdSchema.parse('account-b')
  const conversationId = ConversationIdSchema.parse('01522547-0000-7000-8000-000000000004')
  const botId = BotIdSchema.parse('existing-bot')
  const registry = new SharedBotPendingApprovalRegistry()
  const entry = {
    sessionId: 'fixture-session',
    promptId: 'fixture-prompt',
    kind: 'non_owner_request',
    ownerAccountId: a,
    botId,
    botName: 'Existing Bot',
    conversationId,
    title: 'Private request',
    createdAt: 0
  } as const
  let settlements = 0
  registry.registerLocalApproval(entry, () => {
    settlements++
  })
  const approval = {
    sessionId: entry.sessionId,
    promptId: entry.promptId,
    decision: 'approve'
  } as const
  let active: typeof b | null = b
  let revision = 1
  let hasPermission = true
  const snapshot = (): ChatSnapshot =>
    active
      ? {
          status: 'ready',
          accountId: active,
          reachable: true,
          realtimeConnected: true,
          revision,
          conversationsByPeer: {
            [b]: {
              id: conversationId,
              peerAccountId: b,
              peerActive: true,
              botMembers: [
                {
                  kind: 'bot',
                  botId,
                  ownerAccountId: a,
                  invitedByAccountId: a,
                  displayName: entry.botName,
                  avatarDescriptor: {
                    source: 'generated',
                    style: 'fixture',
                    seed: 'fixture',
                    rendererVersion: null,
                    uploadedAsset: null,
                    version: 1
                  },
                  agentKind: 'claude',
                  accessScope: 'participant_conversations',
                  mentionableBy: 'members',
                  speakingMode: 'when_mentioned',
                  membershipState: hasPermission ? 'active' : 'removed',
                  hostOnline: true,
                  joinedAt: '',
                  leftAt: null
                }
              ],
              latestSequence: 0,
              deliveredSequence: 0,
              readSequence: 0,
              peerDeliveredSequence: 0,
              peerReadSequence: 0,
              readOutboxSequence: 0,
              unreadCount: 0,
              lastMessage: null,
              updatedAt: ''
            }
          }
        }
      : { status: 'off' }
  const canAccess = (value: ScopedSharedBotPendingApproval) =>
    canAccessSharedBotApproval(snapshot(), active, value, () => false)
  const deps = { registry, canAccess }
  expect(canAccess(entry)).toBe(false)
  expect(await respondToSharedBotPendingApproval(approval, deps)).toEqual({
    ok: false,
    error: 'This approval request is no longer pending.'
  })
  active = a
  hasPermission = false
  expect(canAccess(entry)).toBe(false)
  expect(await respondToSharedBotPendingApproval(approval, deps)).toEqual({
    ok: false,
    error: 'This approval request is no longer pending.'
  })
  active = null
  expect(canAccess(entry)).toBe(false)
  active = a
  revision++
  expect(await respondToSharedBotPendingApproval(approval, deps)).toEqual({
    ok: false,
    error: 'This approval request is no longer pending.'
  })
  expect(settlements).toBe(0)
  hasPermission = true
  expect(canAccess(entry)).toBe(true)
  expect(await respondToSharedBotPendingApproval(approval, deps)).toEqual({ ok: true })
  expect((await respondToSharedBotPendingApproval(approval, deps)).ok).toBe(false)
  expect(settlements).toBe(1)
})
