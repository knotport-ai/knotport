import type { Bot } from '../../../shared/bot-types'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import { prepareConversationSharedFolder } from './conversation-shared-folder'
import type { ResolvedTurnToolPolicy } from './non-owner-tool-policy'
import type {
  SharedConversationContextSnapshot,
  SharedGroupBotRunnerDeps
} from './shared-group-bot-runner-types'
import type { ConversationMemoryScopeContext } from './shared-group-bot-turn-prompt'

/** Where the bot keeps this conversation's notes and files; only its owner's own turns are told. */
export async function readRunMemoryScope(args: {
  bot: Bot
  claimed: ClaimedAgentRunSnapshot
  context: SharedConversationContextSnapshot
  deps: Pick<SharedGroupBotRunnerDeps, 'resolveConversationScope' | 'policyOptions'>
  policy: ResolvedTurnToolPolicy
}): Promise<ConversationMemoryScopeContext | null> {
  const { bot, claimed, context, deps, policy } = args
  if (policy.confined || !deps.resolveConversationScope) {
    return null
  }
  try {
    const scope = await deps.resolveConversationScope({
      conversationId: claimed.conversation_id,
      conversationKind: context.kind,
      scopeId: context.scopeId,
      title: context.title,
      projectId: bot.projectId ?? undefined
    })
    if (!scope) {
      return null
    }
    const sharedDir = await prepareConversationSharedFolder({
      conversationId: claimed.conversation_id,
      scopeDir: scope.scopeDir,
      sandboxRoot: deps.policyOptions?.(bot).sandboxRoot
    }).catch(() => null)
    return { ...scope, sharedDir }
  } catch {
    return null
  }
}
