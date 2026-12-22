// The chat folder a bot's turn works in on this computer, with its notes and its Project's consensus.
import type { AccountId } from '../../../shared/conversations/people'
import { copyConsensusToScope } from '../../collab/collab-preamble'
import {
  ensureAccountConversationScope,
  readConversationScopeMemory
} from '../../conversations/conversation-scope'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { SharedGroupBotRunnerDeps } from './shared-group-bot-runner-types'
import type { ConversationMemoryScopeContext } from './shared-group-bot-turn-prompt'

type ScopeRequest = Parameters<NonNullable<SharedGroupBotRunnerDeps['resolveConversationScope']>>[0]

export async function resolveDesktopBotConversationScope(
  runtime: KnotportRuntimeService | null,
  accountId: AccountId,
  { conversationId, conversationKind, scopeId, title, projectId }: ScopeRequest
): Promise<ConversationMemoryScopeContext> {
  const { scopeDir, memoryFilePath, filesDir } = await ensureAccountConversationScope(accountId, {
    kind: conversationKind === 'group' ? 'group' : 'people',
    scopeId: scopeId ?? conversationId,
    title
  })
  return {
    scopeDir,
    memoryFilePath,
    filesDir,
    existingMemory: await readConversationScopeMemory(memoryFilePath),
    ...(runtime && projectId
      ? { consensusFilePath: copyConsensusToScope(runtime, projectId, scopeDir) }
      : {})
  }
}
