// Pure right-panel fusion & deduplication for BotGroupItemsPanel:
// merges chat delegations into `Needs you` / `Working` / `Waiting` / `Done` buckets while
// deduplicating any Bot-targeted delegation that already has a linked `BotItem`
// (`item.links` containing `{ kind: 'delegation', ref: delegation.id }`).
import type { BotItemGroups } from '../../../../shared/bots/bot-item-groups'
import type { BotItem, BotItemStatus } from '../../../../shared/bots/bot-items'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  discussionAwaitsAnswerBy,
  discussionAwaitsApprovalBy,
  discussionWaitsOnBot,
  type DiscussionView
} from '../../../../shared/conversations/discussion'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { LiveDelegationView } from './conversation-agent-runs'

export type DelegationPanelBucket = 'needs_you' | 'working' | 'waiting' | 'done'

export type FusedDelegationsResult = {
  /** Non-deduplicated delegations grouped into the 4 right-panel status buckets. */
  buckets: Record<DelegationPanelBucket, DelegationView[]>
  /** Map from `BotItem.uid` -> linked `DelegationView` for enhancing deduplicated BotItem rows. */
  delegationByItemUid: ReadonlyMap<string, LiveDelegationView>
  /** Set of delegation IDs that were absorbed by a linked BotItem. */
  deduplicatedIds: ReadonlySet<string>
  /** Counts to add to `BotGroupPanelHeader` (`needsYou` + `working`). */
  additionalNeedsYou: number
  additionalWorking: number
}

function discussionPanelBucket(
  { fromBotId, fromAccountId, toBotId, toAccountId, state, botWorking }: LiveDelegationView,
  discussion: DiscussionView,
  viewerAccountId: AccountId
): DelegationPanelBucket {
  const ownsOne = viewerAccountId === fromAccountId || viewerAccountId === toAccountId
  if (ownsOne && discussionAwaitsAnswerBy(discussion, viewerAccountId)) {
    return 'needs_you'
  }
  switch (discussion.phase) {
    case 'closed':
      return 'done'
    case 'paused': {
      if (discussion.pauseReason === 'approval') {
        return ownsOne && discussionAwaitsApprovalBy(discussion, viewerAccountId)
          ? 'needs_you'
          : 'waiting'
      }
      const waitsOn = discussionWaitsOnBot(discussion)
      const owner = waitsOn === fromBotId ? fromAccountId : waitsOn === toBotId ? toAccountId : null
      return owner === viewerAccountId ? 'needs_you' : 'waiting'
    }
    case 'active':
      if (discussion.awaitingPersonAccountId) {
        return discussion.awaitingPersonAccountId === viewerAccountId ? 'needs_you' : 'waiting'
      }
      // From revision 2 the initiator's own bot opens, so nothing waits to be picked up.
      if (discussion.revision >= 2) {
        return 'working'
      }
      return state === 'requested' && discussion.turnCount === 0 && !botWorking
        ? 'waiting'
        : 'working'
  }
}

export function delegationPanelBucket(
  delegation: LiveDelegationView,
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
  // Unaccepted (`requested`) Bot delegations stay in `waiting` (e.g. offline Bot or pending pickup),
  // unless the Bot already has a live run on it.
  if (
    (delegation.state === 'accepted' &&
      (delegation.toAccountId === viewerAccountId || delegation.toKind === 'bot')) ||
    (delegation.state === 'requested' && delegation.toKind === 'bot' && delegation.botWorking)
  ) {
    return 'working'
  }
  // Otherwise waiting on someone else.
  return 'waiting'
}

/** The status an item's glyph and name show for a delegation. */
export function delegationItemStatus(
  delegation: LiveDelegationView,
  viewerAccountId: AccountId
): BotItemStatus {
  const bucket = delegationPanelBucket(delegation, viewerAccountId)
  if (bucket !== 'done') {
    return bucket
  }
  const { state } = delegation
  return state === 'declined' || state === 'withdrawn' || state === 'failed' ? 'canceled' : 'done'
}

/** Whether a discussion's own row stands for this item its bot keeps about it. The item holds none of
 *  the discussion's history, so it shows only while it asks its owner something of its own. */
export function discussionSpeaksForItem(
  item: Pick<BotItem, 'links' | 'status'>,
  delegations: ReadonlyMap<string, DelegationView>,
  viewerAccountId: AccountId
): boolean {
  return item.links.some(({ kind, ref }) => {
    const discussion = kind === 'delegation' ? delegations.get(ref)?.discussion : null
    return (
      Boolean(discussion) &&
      (item.status !== 'needs_you' ||
        (discussion?.phase === 'paused' &&
          (discussionAwaitsApprovalBy(discussion, viewerAccountId) ||
            discussionAwaitsAnswerBy(discussion, viewerAccountId))))
    )
  })
}

export function fuseDelegationsWithBotItems(
  delegations: readonly LiveDelegationView[],
  botItems: readonly Pick<BotItem, 'uid' | 'links'>[],
  viewerAccountId: AccountId
): FusedDelegationsResult {
  const byDelegationId = new Map<string, LiveDelegationView>()
  for (const d of delegations) {
    byDelegationId.set(d.id, d)
  }

  const delegationByItemUid = new Map<string, LiveDelegationView>()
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

/** An item that waits on a bot which is working on it right now stands under In progress. */
export function groupsWithLiveDelegations(
  groups: BotItemGroups,
  delegationByItemUid: FusedDelegationsResult['delegationByItemUid']
): BotItemGroups {
  const isLive = ({ uid }: BotItem): boolean => delegationByItemUid.get(uid)?.botWorking === true
  const live = groups.waiting.filter(isLive)
  return live.length === 0
    ? groups
    : {
        ...groups,
        working: [
          ...live.map((item): BotItem => ({ ...item, status: 'working', wait: null })),
          ...groups.working
        ],
        waiting: groups.waiting.filter((item) => !isLive(item))
      }
}
