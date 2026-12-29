// What waits for the owner on Knotport Network: typed negotiations (`ucp_negotiation`) and Bot
// discussion sign-offs (`discussion_signoff`), newest first. Approving terms signs them with this
// confirmed device and issues the grant; a discussion is approved through its own chat route.
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useNow } from '@/lib/window-activity/use-now'
import { DelegationIdSchema } from '../../../../../shared/conversations/chat-view'
import type { PendingApproval } from '../../../../../shared/network/network-grant-wire'
import { discussionRefusal } from '../../conversations/discussion/use-discussion-decisions'
import { getChatClientStore } from '../../people/chat-client-store'
import { formatGrantError, termsChangedMessage } from './grant-error-message'
import { networkGrantRpc, type NetworkGrantRpc } from './network-grant-rpc'
import { PendingApprovalCard, pendingResourceId, type PendingDecision } from './PendingApprovalCard'
import { useGrantWords } from './use-grant-words'
import { useNetworkAccessChanges, useNetworkSignInKey } from './use-network-access-changes'

export type PendingApprovalsSectionProps = {
  /** Only the requests for this resource, in its Inspector. */
  resourceId?: string
  refreshSignal?: number
  className?: string
  rpc?: Pick<NetworkGrantRpc, 'listPending' | 'approve' | 'decline'>
  onSettled?: () => void
}

/** A click this soon after the list moved by itself was meant for what stood there before. */
const MOVED_HOLD_MS = 1_000

class DiscussionRefusedError extends Error {}

const offerKey = ({ kind, id, version, terms_sha256 }: PendingApproval): string =>
  [kind, id, version, terms_sha256].join(':')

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

/** Each sign-in has its own: a request of one account never shows, or is answered, under another. */
export function PendingApprovalsSection(
  props: PendingApprovalsSectionProps
): React.JSX.Element | null {
  return <SignInPendingApprovals key={useNetworkSignInKey()} {...props} />
}

function SignInPendingApprovals({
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

  const changes = useNetworkAccessChanges()
  const asked = useRef(0)
  const shown = useRef('')
  const movedAt = useRef(0)

  const load = useCallback(
    async (unasked = false) => {
      const ask = ++asked.current
      // Signed out or an older server: there is simply nothing to show.
      const page = await rpc.listPending().catch(() => ({ items: [] }))
      // An answer that a later read overtook could bring back a request already decided.
      if (ask !== asked.current) {
        return
      }
      const pending = resourceId
        ? page.items.filter((item) => pendingResourceId(item) === resourceId)
        : page.items
      const offers = pending.map(offerKey).join()
      if (unasked && offers !== shown.current) {
        movedAt.current = Date.now()
      }
      shown.current = offers
      setItems(pending)
    },
    [resourceId, rpc]
  )

  useEffect(() => {
    void load()
  }, [load, refreshSignal])

  useEffect(() => {
    if (changes > 0) {
      void load(true)
    }
  }, [load, changes])

  if (items.length === 0) {
    return null
  }

  const decide = async (item: PendingApproval, decision: PendingDecision): Promise<void> => {
    if (Date.now() - movedAt.current < MOVED_HOLD_MS) {
      toast(termsChangedMessage(t))
      return
    }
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
          key={offerKey(item)}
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
