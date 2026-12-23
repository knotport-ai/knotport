// Runs this computer's record still calls open though nobody here works on them: it was closed, or lost its
// connection, while they ended. The server's list says which are over; what they left here, their hidden
// session and open item, ends with them.
import type { AgentRunCanceledPayload } from '../../../shared/conversations/agent-run-wire'
import { BotIdSchema, ConversationIdSchema } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import type {
  SharedBotRun,
  SharedRunLedger
} from '../../runtime/orchestration/db/shared-bot-runs/shared-bot-run-store'

/** What of a run is enough to end what it left here. */
export type LeftRun = Pick<
  AgentRunCanceledPayload,
  'run_id' | 'bot_id' | 'conversation_id' | 'owner_account_id'
>

export function leftRunOf(
  run: SharedBotRun,
  ownerAccountId: AccountId
): LeftRun & { sessionId: string | null } {
  return {
    run_id: run.runId,
    bot_id: BotIdSchema.parse(run.botId),
    conversation_id: ConversationIdSchema.parse(run.conversationId),
    owner_account_id: ownerAccountId,
    sessionId: run.sessionId
  }
}

/** The longest a server lets a run live. Past it, a server too old to list its runs is not waited for. */
const RUN_MAX_AGE_MS = 60 * 60_000

type LeftRunDeps = {
  ledger: Pick<SharedRunLedger, 'openSharedBotRuns' | 'getSharedBotRun' | 'moveSharedBotRun'>
  ownerAccountId: string
  isInHand: (runId: string) => boolean
  /** The ids of the conversation's open runs; null when this computer is signed out. */
  listOpenRunIds: (conversationId: string) => Promise<readonly string[] | null>
  /** Ends what the run left on this computer. */
  end: (run: SharedBotRun) => Promise<void>
  onError?: (error: unknown) => void
  now?: () => number
}

async function overOf(
  deps: LeftRunDeps,
  conversationId: string,
  runs: readonly SharedBotRun[]
): Promise<readonly SharedBotRun[]> {
  try {
    const open = await deps.listOpenRunIds(conversationId)
    return open ? runs.filter(({ runId }) => !open.includes(runId)) : []
  } catch (error) {
    if (!(error instanceof ChatRequestError) || error.statusCode !== 404) {
      throw error
    }
    if (error.errorCode !== undefined) {
      // The conversation itself is gone, or this person is no longer in it.
      return runs
    }
    const now = deps.now?.() ?? Date.now()
    return runs.filter(({ claimedAt }) => now - claimedAt > RUN_MAX_AGE_MS)
  }
}

export async function settleLeftSharedRuns(deps: LeftRunDeps): Promise<void> {
  const byConversation = Map.groupBy(
    deps.ledger.openSharedBotRuns(deps.ownerAccountId).filter((run) => !deps.isInHand(run.runId)),
    ({ conversationId }) => conversationId
  )
  for (const [conversationId, runs] of byConversation) {
    try {
      for (const run of await overOf(deps, conversationId, runs)) {
        // It may have been claimed again while the list was read.
        if (
          !deps.isInHand(run.runId) &&
          deps.ledger.getSharedBotRun(run.runId)?.claimedAt === run.claimedAt &&
          deps.ledger.moveSharedBotRun(run.runId, 'ended', 'inferred_end')
        ) {
          await deps.end(run)
        }
      }
    } catch (error) {
      // Another chat's runs are still worth asking about; this one is asked again on the next connect.
      deps.onError?.(error)
    }
  }
}
