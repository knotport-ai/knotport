// Gives a discussion turn the desktop's chat, items file and local bots.
import type { Bot } from '../../../shared/bot-types'
import { DelegationIdSchema } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { ChatService } from '../../people/chat/chat-service'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { resolveDesktopBotDisplayName } from '../shared-groups/desktop-shared-group-bot-context'
import { createRuntimeDiscussionLedger } from '../shared-groups/people-bot-items-port'
import { consultLocalBot, discussionSpecialists } from './discussion-consult'
import type { DiscussionsPort } from './discussion-ports'
import { readDiscussionTranscript } from './discussion-transcript'

export function createDesktopDiscussionsPort(deps: {
  chat: ChatService
  cancelAgentRun: (runId: string) => Promise<unknown>
  listBots: () => readonly Bot[]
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
    specialists: (envoyBotId) =>
      discussionSpecialists(deps.listBots(), envoyBotId).map(({ id, name }) => ({ id, name })),
    consult: async ({ specialistBotId, question, signal }) => {
      const runtime = deps.getRuntime()
      // Read again at the moment of asking, so a bot just turned off is never asked.
      const specialist = deps.listBots().find(({ id }) => id === specialistBotId)
      return runtime && specialist && discussionSpecialists([specialist], '').length > 0
        ? consultLocalBot({ runtime, specialist, question, signal })
        : { outcome: 'no_answer', deniedPrompts: 0 }
    },
    conclude: ({ delegationId, resultText }) =>
      deps.chat.delegations.discussion.close({
        delegationId: DelegationIdSchema.parse(delegationId),
        outcome: 'concluded',
        resultText
      }),
    cancelRun: deps.cancelAgentRun
  }
}
