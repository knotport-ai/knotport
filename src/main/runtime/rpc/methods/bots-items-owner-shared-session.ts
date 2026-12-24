// The hidden session behind one of the owner's bots' shared runs, for the read-only view on this
// computer and the owner's own paired phone.
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { isBackgroundSharedBotSession } from '../../../../shared/bots/bot-group'
import type { SharedBotSession } from '../../../../shared/bots/shared-bot-session'
import { BotItemsOwnerSharedSession } from '../../../../shared/rpc-contract/bots-items-params'
import { sharedBotRunSessionId } from '../../../bots/shared-groups/shared-bot-run-sessions'
import { readAgentSessionRecordStore } from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import { defineMethod, type RpcContext } from '../core'
import { assertVerifiedLocalOwnerOrOwnPhone, isLocalOwnerLinkBot } from './shared-task-views'

/** The run's session: as this session of the app knows it, which is all a Private Mode turn leaves, else
 *  as this computer recorded it, which outlives a restart. */
function runSessionId(context: RpcContext, runId: string, botId: string): string | null {
  const live = sharedBotRunSessionId(runId, botId)
  if (live) {
    return live
  }
  const run = context.runtime.getOrchestrationDb().getSharedBotRun(runId)
  return run?.botId === botId ? run.sessionId : null
}

export const BOT_ITEMS_OWNER_SHARED_SESSION = defineMethod({
  name: 'bots.items.owner.sharedSession',
  permission: 'workspace',
  share: 'not-shared',
  params: BotItemsOwnerSharedSession,
  handler: ({ botId, runId, sessionId }, context): { session: SharedBotSession | null } => {
    assertVerifiedLocalOwnerOrOwnPhone(context, 'inspect a shared session')
    const bot = context.runtime.bots.list().find((entry) => entry.id === botId)
    const id = runId ? runSessionId(context, runId, botId) : (sessionId ?? null)
    if (!bot || !isLocalOwnerLinkBot(bot) || !id || !isBackgroundSharedBotSession(id)) {
      return { session: null }
    }
    const record = readAgentSessionRecordStore()?.getRecord(id)
    // A shared session runs in its bot's own home, so one kept elsewhere is another bot's.
    if (record?.location.workspaceId !== folderWorkspaceKey(bot.folderWorkspaceId)) {
      return { session: null }
    }
    return { session: { sessionId: id, agent: record.provider } }
  }
})
