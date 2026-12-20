// Bounded idempotency tracker for owner-initiated local-first Bot turns so concurrent local
// triggers or cloud `agent_run.queued` relays for the same owner mention never execute twice.
import { createHash } from 'node:crypto'
import type {
  BotId,
  ClientMessageId,
  ConversationId,
  ServerMessageId
} from '../../../shared/conversations/chat-view'
import type { RunHeartbeatController } from './shared-group-bot-heartbeat'
import type { SharedGroupBotItemProjector } from './shared-group-bot-item-projector'
import type {
  BotTurnCallbacks,
  SharedGroupBotRunnerDeps,
  TurnItemState
} from './shared-group-bot-runner-types'

const LOCAL_RUN_NAMESPACE_HEX = '6ba7b8129dad11d180b400c04fd430c8'
const MAX_TRACKED_LOCAL_OWNER_TURNS = 512

export type LocalOwnerTurnResult = {
  clientMessageId: ClientMessageId
  replyText: string
  itemUid: string | null
}

function uuidv5(namespaceHex: string, name: string): string {
  const nsBytes = Buffer.from(namespaceHex, 'hex')
  const nameBytes = Buffer.from(name, 'utf8')
  const hash = createHash('sha1').update(nsBytes).update(nameBytes).digest()
  hash[6] = (hash[6]! & 0x0f) | 0x50
  hash[8] = (hash[8]! & 0x3f) | 0x80
  const hex = hash.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

/** Deterministic UUIDv5 run ID for an owner-initiated local-first Bot turn. */
export function deterministicLocalOwnerRunId(
  conversationId: ConversationId,
  triggerClientMessageId: ClientMessageId,
  botId: BotId
): string {
  return uuidv5(
    LOCAL_RUN_NAMESPACE_HEX,
    `local-owner-run:${conversationId}:${triggerClientMessageId}:${botId}`
  )
}

function turnKey(
  conversationId: ConversationId,
  triggerClientMessageId: ClientMessageId,
  botId: BotId
): string {
  return `${conversationId}:${triggerClientMessageId}:${botId}`
}

export class LocalOwnerTurnTracker {
  private readonly entries = new Map<string, Promise<LocalOwnerTurnResult>>()

  get(
    conversationId: ConversationId,
    triggerClientMessageId: ClientMessageId,
    botId: BotId
  ): Promise<LocalOwnerTurnResult> | undefined {
    return this.entries.get(turnKey(conversationId, triggerClientMessageId, botId))
  }

  has(
    conversationId: ConversationId,
    triggerClientMessageId: ClientMessageId,
    botId: BotId
  ): boolean {
    return this.entries.has(turnKey(conversationId, triggerClientMessageId, botId))
  }

  record(
    conversationId: ConversationId,
    triggerClientMessageId: ClientMessageId,
    botId: BotId,
    promise: Promise<LocalOwnerTurnResult>
  ): void {
    const key = turnKey(conversationId, triggerClientMessageId, botId)
    this.entries.delete(key)
    this.entries.set(key, promise)
    while (this.entries.size > MAX_TRACKED_LOCAL_OWNER_TURNS) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) {
        break
      }
      this.entries.delete(oldest)
    }
  }

  clear(): void {
    this.entries.clear()
  }
}

export async function isDeduplicatedLocalOwnerMention(
  tracker: LocalOwnerTurnTracker,
  deps: Pick<SharedGroupBotRunnerDeps, 'resolveTriggerClientMessageId'>,
  conversationId: ConversationId,
  triggerMessageId: ServerMessageId,
  botId: BotId
): Promise<boolean> {
  if (!deps.resolveTriggerClientMessageId) {
    return false
  }
  const clientMessageId = await deps
    .resolveTriggerClientMessageId(conversationId, triggerMessageId)
    .catch(() => null)
  return Boolean(clientMessageId && tracker.has(conversationId, clientMessageId, botId))
}

export async function settleDuplicateCloudLeaseQuietly(
  deps: Pick<SharedGroupBotRunnerDeps, 'withAuth' | 'api'>,
  runId: string,
  leaseToken: string
): Promise<void> {
  await deps
    .withAuth((auth) => deps.api.completeAgentRun(auth, { runId, leaseToken, outcome: 'quiet' }))
    .catch(() => undefined)
}

export function createSharedBotTurnCallbacks(
  projector: SharedGroupBotItemProjector | null,
  botId: BotId,
  sessionId: string,
  itemState: TurnItemState,
  heartbeat: RunHeartbeatController | null
): BotTurnCallbacks {
  return {
    onStepEvent: (event) => heartbeat?.pushEvent(event),
    onNeedsOwnerApproval: async ({ question, context }) => {
      heartbeat?.pushLabel('Waiting for owner approval')
      const itemUid = await itemState.ensureItemUid()
      if (projector && itemUid) {
        await projector.markNeedsOwner({
          itemUid,
          botId,
          sessionId,
          question,
          context,
          intent: 'decision'
        })
      }
    },
    onWaiting: async ({ waitNote }) => {
      heartbeat?.pushLabel('Checking details')
      const itemUid = await itemState.ensureItemUid()
      if (projector && itemUid) {
        await projector.markWaiting({ itemUid, botId, sessionId, waitNote })
      }
    },
    onResumedWorking: async () => {
      heartbeat?.pushLabel('Working')
      const itemUid = itemState.getItemUid()
      if (projector && itemUid) {
        await projector.markWorking({ itemUid, botId, sessionId })
      }
    }
  }
}

export async function claimAndSettleDuplicateCloudRunQuietly(
  deps: Pick<SharedGroupBotRunnerDeps, 'withAuth' | 'api'>,
  runId: string,
  deviceId: string
): Promise<void> {
  try {
    const claimed = await deps.withAuth((auth) => deps.api.claimAgentRun(auth, { runId, deviceId }))
    if (claimed.status === 'ok') {
      await settleDuplicateCloudLeaseQuietly(deps, claimed.value.run_id, claimed.value.lease_token)
    }
  } catch {
    // Best-effort settlement of a duplicate cloud lease already handled locally.
  }
}
