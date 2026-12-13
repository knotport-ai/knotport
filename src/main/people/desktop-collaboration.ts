import { AccountIdSchema } from '../../shared/conversations/people'
import type { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import { registerCollaborationHandlers } from '../ipc/collaboration'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { CollaborationWorkspaceTargets } from './collaboration-workspace-targets'
import { CollaborationWorkspaceTransport } from './collaboration-workspace-transport'
import type { WithSyncAuth } from './people-account-ops'

export function installDesktopCollaboration(
  account: () => string | null,
  withAuth: WithSyncAuth,
  host: BotHostRegistration,
  runtime: () => KnotportRuntimeService | null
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
  return {
    ...registerCollaborationHandlers(withAuth, verifiedAccount, targets, transport),
    transport
  }
}
