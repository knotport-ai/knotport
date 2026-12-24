import { AccountIdSchema } from '../../shared/conversations/people'
import type { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import { registerCollaborationHandlers } from '../ipc/collaboration'
import { registerConversationSummaryIpc } from '../ipc/conversation-summary'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { LocalBotGenerationDeps } from '../text-generation/local-bot-generation'
import { CollaborationWorkspaceTargets } from './collaboration-workspace-targets'
import { CollaborationWorkspaceTransport } from './collaboration-workspace-transport'
import type { WithSyncAuth } from './people-account-ops'

export function installDesktopCollaboration(
  account: () => string | null,
  withAuth: WithSyncAuth,
  host: BotHostRegistration,
  runtime: () => KnotportRuntimeService | null,
  listLocalBots: LocalBotGenerationDeps['listLocalBots']
) {
  const verifiedAccount = () => AccountIdSchema.safeParse(account()).data ?? null
  const targets = new CollaborationWorkspaceTargets(getProfileUserDataPath, runtime, host)
  const transport = new CollaborationWorkspaceTransport(
    verifiedAccount,
    withAuth,
    host,
    targets,
    runtime
  )
  const generation: LocalBotGenerationDeps = {
    listLocalBots,
    getRuntime: runtime,
    // A suggestion runs with the same account and shell environment as the bot's own chats.
    get resolvers() {
      return runtime()?.getCommitMessageAgentEnvironmentResolvers()
    },
    getSettings: () => {
      try {
        return runtime()?.requireStore().getSettings() ?? null
      } catch {
        // The runtime has no store until startup finishes.
        return null
      }
    }
  }
  // `/summarize` in People and group chats runs on the same lane as doc suggestions.
  registerConversationSummaryIpc(verifiedAccount, generation)
  return {
    ...registerCollaborationHandlers(withAuth, verifiedAccount, targets, transport, generation),
    transport
  }
}
