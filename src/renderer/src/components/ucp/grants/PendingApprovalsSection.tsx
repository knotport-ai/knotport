// What waits for the owner on Knotport Network: typed negotiations (`ucp_negotiation`) and Bot
// discussion sign-offs (`discussion_signoff`), newest first. Approving terms signs them with this
// confirmed device and issues the grant; a discussion is approved through its own chat route.
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useNow } from '@/lib/window-activity/use-now'
import { DelegationIdSchema } from '../../../../../shared/conversations/chat-view'
import type { PendingApproval } from '../../../../../shared/network/network-grant-wire'
import { discussionRefusal } from '../../conversations/discussion/use-discussion-decisions'
import { getChatClientStore } from '../../people/chat-client-store'
import { formatGrantError } from './grant-error-message'
import { networkGrantRpc, type NetworkGrantRpc } from './network-grant-rpc'
import { PendingApprovalCard, pendingResourceId, type PendingDecision } from './PendingApprovalCard'
import { useGrantWords } from './use-grant-words'

export type PendingApprovalsSectionProps = {
  /** Only the requests for this resource, in its Inspector. */
  resourceId?: string
  refreshSignal?: number
  className?: string
  rpc?: Pick<NetworkGrantRpc, 'listPending' | 'approve' | 'decline'>
  onSettled?: () => void
}

class DiscussionRefusedError extends Error {}

/** The final draft named by `terms_sha256` is the one approved; a newer draft is refused. */
async function approveDiscussion(item: PendingApproval, t: Translate): Promise<void> {
  const api = getChatClientStore().api
  if (!api) {
    throw new DiscussionRefusedError(
      t('people.discussion.failed', "Couldn't change the discussion. Try again.")
    )
  }
  const result = await api.approveDiscussion({
    delegationId: DelegationIdSchema.parse(item.id),
    expectedVersion: item.version,
    ...(item.terms_sha256 ? { finalDraftSha256: item.terms_sha256 } : {}),
    ...(item.discussion?.final_draft_version !== undefined
      ? { finalDraftVersion: item.discussion.final_draft_version }
      : {})
  })
  if (!result.ok) {
    throw new DiscussionRefusedError(discussionRefusal(result.error, t) ?? '')
  }
}

export function PendingApprovalsSection({
  resourceId,
  refreshSignal = 0,
  className,
  rpc = networkGrantRpc,
  onSettled
}: PendingApprovalsSectionProps): React.JSX.Element | null {
  const t = useTranslate()
  const words = useGrantWords()
  const nowMs = useNow(60_000)
  const [items, setItems] = useState<PendingApproval[]>([])
  const [busy, setBusy] = useState<{ id: string; kind: PendingDecision['kind'] } | null>(null)

  const load = useCallback(async () => {
    try {
      const page = await rpc.listPending()
      setItems(
        resourceId
          ? page.items.filter((item) => pendingResourceId(item) === resourceId)
          : page.items
      )
    } catch {
      // Signed out or an older server: there is simply nothing to show.
      setItems([])
    }
  }, [resourceId, rpc])

  useEffect(() => {
    void load()
  }, [load, refreshSignal])

  if (items.length === 0) {
    return null
  }

  const decide = async (item: PendingApproval, decision: PendingDecision): Promise<void> => {
    setBusy({ id: item.id, kind: decision.kind })
    try {
      if (decision.kind === 'approve_discussion') {
        await approveDiscussion(item, t)
      } else {
        const owner = pendingResourceId(item)
        if (!owner) {
          throw new Error(t('ucp.pending.noResource', 'This request does not name its resource.'))
        }
        // The card's version and digest go along, so a newer offer is refused, never answered.
        const pins = { expectedVersion: item.version, termsSha256: item.terms_sha256 }
        await (decision.kind === 'approve'
          ? rpc.approve(owner, item.id, pins, decision.presets)
          : rpc.decline(owner, item.id, pins))
      }
      toast.success(
        decision.kind === 'decline'
          ? t('ucp.pending.declined', 'Request declined')
          : t('ucp.pending.approved', 'Approved')
      )
      await load()
      onSettled?.()
    } catch (err) {
      if (err instanceof DiscussionRefusedError) {
        if (err.message) {
          toast(err.message)
        }
        await load()
        return
      }
      toast.error(formatGrantError(err, t))
      // A refusal often means the offer moved on; show the current one before another decision.
      await load()
    } finally {
      setBusy(null)
    }
  }

  return (
    <section data-pending-approvals="" className={cn('flex flex-col gap-1.5', className)}>
      <h3 className="pb-0.5 text-xs font-medium text-muted-foreground">
        {t('ucp.pending.title', 'Waiting for you')}
        <span className="ml-1.5 tabular-nums">{items.length}</span>
      </h3>
      {items.map((item) => (
        <PendingApprovalCard
          key={`${item.kind}:${item.id}`}
          item={item}
          words={words}
          nowMs={nowMs}
          busy={busy?.id === item.id ? busy.kind : null}
          onDecide={(decision) => void decide(item, decision)}
        />
      ))}
    </section>
  )
}
