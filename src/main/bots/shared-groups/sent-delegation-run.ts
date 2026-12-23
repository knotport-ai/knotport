// What the run of another bot says about work one of this computer's bots sent it.
import { OWNER_APPROVAL_STEP_LABEL } from '../../../shared/conversations/agent-run-wire'
import {
  DelegationIdSchema,
  type ConversationId,
  type DelegationId
} from '../../../shared/conversations/chat-view'
import type { ParsedChatSyncEvent } from '../../../shared/conversations/chat-wire'
import type { ChatService } from '../../people/chat/chat-service'
import type { DelegationItemBridge } from './delegation-item-bridge'
import type { SentDelegation, SentDelegationRunPhase } from './sent-delegation-items'

export function sentDelegationRunNews(event: ParsedChatSyncEvent): {
  delegationId: DelegationId
  conversationId: ConversationId
  phase: SentDelegationRunPhase
} | null {
  if (event.kind !== 'agent_run.progress' && event.kind !== 'agent_run.offline') {
    return null
  }
  const run = event.kind === 'agent_run.progress' ? event.progress : event.offline
  const delegationId = DelegationIdSchema.safeParse(run.delegation_id)
  if (!delegationId.success) {
    return null
  }
  const news = { delegationId: delegationId.data, conversationId: run.conversation_id }
  if (event.kind === 'agent_run.offline') {
    return { ...news, phase: 'offline' }
  }
  const { state, step_label: step } = event.progress
  switch (state) {
    case 'offline':
      return { ...news, phase: 'offline' }
    case 'claimed':
    case 'working':
      return { ...news, phase: step === OWNER_APPROVAL_STEP_LABEL ? 'owner-approval' : 'working' }
    // How it ended comes with the delegation's own news.
    case 'completed':
    case 'quiet':
    case 'failed':
    case 'canceled':
    case 'queued':
      return null
  }
}

async function readSentDelegation(
  chat: ChatService,
  conversationId: ConversationId,
  delegationId: DelegationId
): Promise<SentDelegation | null> {
  const listed = await chat.delegations.list({ conversationId, state: 'open' })
  const view = listed.ok ? listed.value.find(({ id }) => id === delegationId) : undefined
  return view
    ? {
        delegation_id: view.id,
        conversation_id: view.conversationId,
        from_kind: view.fromKind,
        from_account_id: view.fromAccountId,
        from_bot_id: view.fromBotId,
        to_account_id: view.toAccountId,
        to_bot_id: view.toBotId,
        state: view.state,
        hasDiscussion: Boolean(view.discussion)
      }
    : null
}

export async function followSentDelegationRun(args: {
  event: ParsedChatSyncEvent
  chat: ChatService
  bridge: DelegationItemBridge
}): Promise<void> {
  const news = sentDelegationRunNews(args.event)
  if (news) {
    await args.bridge.syncSentRun(news.delegationId, news.phase, () =>
      readSentDelegation(args.chat, news.conversationId, news.delegationId)
    )
  }
}
