// Gives a discussion turn the desktop's chat and items file.
import { DelegationIdSchema } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { ChatService } from '../../people/chat/chat-service'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { resolveDesktopBotDisplayName } from '../shared-groups/desktop-shared-group-bot-context'
import { createRuntimeDiscussionLedger } from '../shared-groups/people-bot-items-port'
import type { DiscussionsPort } from './discussion-ports'
import { readDiscussionTranscript } from './discussion-transcript'

export function createDesktopDiscussionsPort(deps: {
  chat: ChatService
  cancelAgentRun: (runId: string) => Promise<unknown>
  getRuntime: () => KnotportRuntimeService | null
  resolveAccountName?: (accountId: AccountId) => string | null
}): DiscussionsPort {
  return {
    readTranscript: (claimed) =>
      readDiscussionTranscript({
        chat: deps.chat,
        claimed,
        resolveBotName: (conversationId, botId) =>
          resolveDesktopBotDisplayName(deps.chat, conversationId, botId),
        resolveAccountName: deps.resolveAccountName
      }),
    ledger: createRuntimeDiscussionLedger(deps.getRuntime),
    conclude: ({ delegationId, resultText }) =>
      deps.chat.delegations.discussion.close({
        delegationId: DelegationIdSchema.parse(delegationId),
        outcome: 'concluded',
        resultText
      }),
    signoffTier: async (args) => {
      const read = await deps.chat.delegations.discussion.effectiveSignoff(args)
      return read.ok ? read.value.tier : null
    },
    cancelRun: deps.cancelAgentRun
  }
}
