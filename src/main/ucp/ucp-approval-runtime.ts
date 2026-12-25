// Follows `ucp_checkout_approval` runs for this computer's bots: each pending checkout becomes a
// Needs you Bot Item through `UcpApprovalBridge`, and the owner's Approve or Decline settles it.
// What a checkout belongs to is kept on disk, so the item's approval card still works after a restart.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { BotId, ConversationId } from '../../shared/conversations/chat-view'
import type { ParsedChatSyncEvent } from '../../shared/conversations/chat-wire'
import type { AccountId } from '../../shared/conversations/people'
import type { CheckoutSession } from '../../shared/ucp/ucp-wire'
import type { UcpApprovalBridge } from './ucp-approval-bridge'
import type { UcpService } from './ucp-service'

export type PendingCheckoutApproval = {
  resourceId: string
  conversationId: ConversationId
  botId: BotId
  requesterAccountId: AccountId
  requesterDisplayName: string
}

export type PendingApprovalStore = {
  read: () => Promise<Record<string, PendingCheckoutApproval>>
  write: (entries: Record<string, PendingCheckoutApproval>) => Promise<void>
}

const MAX_REMEMBERED = 200

function isPendingApproval(value: unknown): value is PendingCheckoutApproval {
  return (
    typeof value === 'object' &&
    value !== null &&
    'resourceId' in value &&
    typeof value.resourceId === 'string' &&
    'conversationId' in value &&
    typeof value.conversationId === 'string' &&
    'botId' in value &&
    typeof value.botId === 'string' &&
    'requesterAccountId' in value &&
    typeof value.requesterAccountId === 'string' &&
    'requesterDisplayName' in value &&
    typeof value.requesterDisplayName === 'string'
  )
}

/** A small JSON file beside the other UCP host state; unreadable means empty, a bad entry is dropped.
 *  A function path is resolved on each use, so creating the store resolves no app path. */
export function createFilePendingApprovalStore(
  path: string | (() => string)
): PendingApprovalStore {
  const filePath = (): string => (typeof path === 'string' ? path : path())
  return {
    read: async () => {
      try {
        const parsed: unknown = JSON.parse(await readFile(filePath(), 'utf8'))
        const entries: Record<string, PendingCheckoutApproval> = {}
        if (parsed && typeof parsed === 'object') {
          for (const [checkoutId, entry] of Object.entries(parsed)) {
            if (isPendingApproval(entry)) {
              entries[checkoutId] = entry
            }
          }
        }
        return entries
      } catch {
        return {}
      }
    },
    write: async (entries) => {
      const target = filePath()
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      await writeFile(target, JSON.stringify(entries), { encoding: 'utf8', mode: 0o600 })
    }
  }
}

function buyerName(checkout: CheckoutSession): string {
  const buyer = checkout.buyer ?? {}
  for (const key of ['display_name', 'name', 'email']) {
    const value = buyer[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim().slice(0, 80)
    }
  }
  return 'A Knotport Network buyer'
}

export type UcpApprovalFollowerDeps = {
  bridge: Pick<UcpApprovalBridge, 'projectPendingApproval' | 'settleApproval'>
  ownerAccountId: () => AccountId | null
  isLocalBot: (botId: BotId) => boolean
  resolveService: () => Promise<UcpService | null>
  store?: PendingApprovalStore
}

export type UcpApprovalFollower = {
  follow: (event: ParsedChatSyncEvent) => Promise<void>
  resourceOf: (checkoutId: string) => Promise<string | null>
  settle: (args: {
    checkoutId: string
    outcome: 'approved' | 'declined'
    orderId?: string | null
    reason?: string
  }) => Promise<void>
  dispose: () => void
}

let activeFollower: UcpApprovalFollower | null = null

/** The follower of the signed-in People account, if one is running. */
export function currentUcpApprovalFollower(): UcpApprovalFollower | null {
  return activeFollower
}

export function createUcpApprovalFollower(deps: UcpApprovalFollowerDeps): UcpApprovalFollower {
  // Read on first use, so making a follower touches no file.
  let loading: Promise<Map<string, PendingCheckoutApproval>> | null = null
  const entries = (): Promise<Map<string, PendingCheckoutApproval>> =>
    (loading ??= (deps.store?.read() ?? Promise.resolve({})).then(
      (saved) => new Map(Object.entries(saved)),
      () => new Map()
    ))
  // Writes go out in order, and one failed write does not stop the next.
  let writing: Promise<void> = Promise.resolve()
  const persist = async (): Promise<void> => {
    const remembered = await entries()
    while (remembered.size > MAX_REMEMBERED) {
      const oldest = remembered.keys().next().value
      if (oldest === undefined) {
        break
      }
      remembered.delete(oldest)
    }
    const snapshot = Object.fromEntries(remembered)
    const write = writing.then(() => deps.store?.write(snapshot))
    writing = write.catch(() => undefined)
    await write
  }

  const follower: UcpApprovalFollower = {
    follow: async (event) => {
      if (event.kind !== 'agent_run.queued') {
        return
      }
      const run = event.run
      const owner = deps.ownerAccountId()
      if (
        run.trigger_kind !== 'ucp_checkout_approval' ||
        !run.resource_id ||
        !run.checkout_id ||
        !owner ||
        run.owner_account_id !== owner ||
        !deps.isLocalBot(run.bot_id)
      ) {
        return
      }
      const service = await deps.resolveService()
      if (!service) {
        return
      }
      const { checkout } = await service.network().getCheckout(run.resource_id, run.checkout_id)
      // Only a checkout still waiting for the owner becomes a question.
      if (checkout.owner_approval_state !== 'pending') {
        return
      }
      const title = await service
        .getResource(run.resource_id)
        .then((resource) => resource.title)
        .catch(() => run.resource_id ?? 'Knotport Network resource')
      const pending: PendingCheckoutApproval = {
        resourceId: run.resource_id,
        conversationId: run.conversation_id,
        botId: run.bot_id,
        requesterAccountId: run.requester_account_id,
        requesterDisplayName: buyerName(checkout)
      }
      const remembered = await entries()
      remembered.set(run.checkout_id, pending)
      await persist()
      await deps.bridge.projectPendingApproval({
        ...pending,
        resourceTitle: title,
        checkoutId: run.checkout_id,
        negotiationId: run.negotiation_id ?? checkout.negotiation_id,
        originMessageId: run.trigger_message_id,
        currency: checkout.currency,
        totalMinor: checkout.total_minor,
        lineItems: checkout.line_items
      })
    },
    resourceOf: async (checkoutId) => (await entries()).get(checkoutId)?.resourceId ?? null,
    settle: async ({ checkoutId, outcome, orderId, reason }) => {
      const remembered = await entries()
      const pending = remembered.get(checkoutId)
      if (!pending) {
        return
      }
      await deps.bridge.settleApproval({
        checkoutId,
        conversationId: pending.conversationId,
        botId: pending.botId,
        requesterAccountId: pending.requesterAccountId,
        requesterDisplayName: pending.requesterDisplayName,
        outcome,
        orderId: orderId ?? null,
        ...(reason ? { reason } : {})
      })
      remembered.delete(checkoutId)
      await persist()
    },
    dispose: () => {
      if (activeFollower === follower) {
        activeFollower = null
      }
    }
  }
  activeFollower = follower
  return follower
}
