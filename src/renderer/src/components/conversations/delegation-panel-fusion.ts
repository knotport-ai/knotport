// Pure right-panel fusion & deduplication for BotGroupItemsPanel:
// merges chat delegations into `Needs you` / `Working` / `Waiting` / `Done` buckets while
// deduplicating any Bot-targeted delegation that already has a linked `BotItem`
// (`item.links` containing `{ kind: 'delegation', ref: delegation.id }`).
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  discussionAwaitsApprovalBy,
  discussionWaitsOnBot,
  type DiscussionView
} from '../../../../shared/conversations/discussion'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'

export type DelegationPanelBucket = 'needs_you' | 'working' | 'waiting' | 'done'

export type FusedDelegationsResult = {
  /** Non-deduplicated delegations grouped into the 4 right-panel status buckets. */
  buckets: Record<DelegationPanelBucket, DelegationView[]>
  /** Map from `BotItem.uid` -> linked `DelegationView` for enhancing deduplicated BotItem rows. */
  delegationByItemUid: ReadonlyMap<string, DelegationView>
  /** Set of delegation IDs that were absorbed by a linked BotItem. */
  deduplicatedIds: ReadonlySet<string>
  /** Counts to add to `BotGroupPanelHeader` (`needsYou` + `working`). */
  additionalNeedsYou: number
  additionalWorking: number
}

function discussionPanelBucket(
  { fromBotId, fromAccountId, toBotId, toAccountId, state }: DelegationView,
  discussion: DiscussionView,
  viewerAccountId: AccountId
): DelegationPanelBucket {
  switch (discussion.phase) {
    case 'closed':
      return 'done'
    case 'paused': {
      if (discussion.pauseReason === 'approval') {
        const ownsOne = viewerAccountId === fromAccountId || viewerAccountId === toAccountId
        return ownsOne && discussionAwaitsApprovalBy(discussion, viewerAccountId)
          ? 'needs_you'
          : 'waiting'
      }
      const waitsOn = discussionWaitsOnBot(discussion)
      const owner = waitsOn === fromBotId ? fromAccountId : waitsOn === toBotId ? toAccountId : null
      return owner === viewerAccountId ? 'needs_you' : 'waiting'
    }
    case 'active':
      return state === 'requested' && discussion.turnCount === 0 ? 'waiting' : 'working'
  }
}

export function delegationPanelBucket(
  delegation: DelegationView,
  viewerAccountId: AccountId
): DelegationPanelBucket {
  if (
    delegation.state === 'done' ||
    delegation.state === 'declined' ||
    delegation.state === 'withdrawn' ||
    delegation.state === 'failed'
  ) {
    return 'done'
  }
  const { discussion } = delegation
  if (discussion) {
    return discussionPanelBucket(delegation, discussion, viewerAccountId)
  }
  // Needs you: person-targeted request to viewer, or asked-back question awaiting viewer's reply.
  if (
    (delegation.state === 'requested' &&
      delegation.toKind === 'person' &&
      delegation.toAccountId === viewerAccountId) ||
    (delegation.state === 'asked_back' && delegation.fromAccountId === viewerAccountId)
  ) {
    return 'needs_you'
  }
  // Working: viewer accepted it in person, or a Bot accepted and is actively handling it.
  // Unaccepted (`requested`) Bot delegations stay in `waiting` (e.g. offline Bot or pending pickup).
  if (
    delegation.state === 'accepted' &&
    (delegation.toAccountId === viewerAccountId || delegation.toKind === 'bot')
  ) {
    return 'working'
  }
  // Otherwise waiting on someone else.
  return 'waiting'
}

export function fuseDelegationsWithBotItems(
  delegations: readonly DelegationView[],
  botItems: readonly Pick<BotItem, 'uid' | 'links'>[],
  viewerAccountId: AccountId
): FusedDelegationsResult {
  const byDelegationId = new Map<string, DelegationView>()
  for (const d of delegations) {
    byDelegationId.set(d.id, d)
  }

  const delegationByItemUid = new Map<string, DelegationView>()
  const deduplicatedIds = new Set<string>()
  for (const item of botItems) {
    for (const link of item.links) {
      if (link.kind === 'delegation') {
        const matched = byDelegationId.get(link.ref)
        if (matched) {
          delegationByItemUid.set(item.uid, matched)
          deduplicatedIds.add(matched.id)
        }
      }
    }
  }

  const buckets: Record<DelegationPanelBucket, DelegationView[]> = {
    needs_you: [],
    working: [],
    waiting: [],
    done: []
  }
  for (const delegation of delegations) {
    if (deduplicatedIds.has(delegation.id)) {
      continue
    }
    const bucket = delegationPanelBucket(delegation, viewerAccountId)
    buckets[bucket].push(delegation)
  }

  return {
    buckets,
    delegationByItemUid,
    deduplicatedIds,
    additionalNeedsYou: buckets.needs_you.length,
    additionalWorking: buckets.working.length
  }
}
