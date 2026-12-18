import { botRefKey } from '@/lib/bot-hosts'
import { useLocalDecisionWrites } from './decision-writes'
import { projectSharedQuestion } from '../../../../../shared/bots/bot-decision-state'
import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { botItemOwnerActionLabel } from '../../../../../shared/bots/bot-item-owner-action'
import type { SharedTaskView } from '../../../../../shared/bots/shared-task-approval'
import type { WriteApprovalRequest } from '../../../../../shared/context-adapters/types'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import { openSharedTask } from './SharedTaskLink'
import {
  decideSharedConnectorApproval,
  useSharedTaskRequests,
  useSharedTaskViewsForChat
} from './shared-task-requests-store'

type Place =
  | { sessionId: string; referencedNumbers?: readonly number[]; anchored?: ReadonlySet<string> }
  | { pendingFor: string | null }

const NO_NUMBERS: readonly number[] = []

export function isLocalOwnerUiBot(bot: Bot): boolean {
  return (
    bot.hostId === 'local' &&
    !bot.remoteBot &&
    !bot.shareViewer &&
    !bot.paused &&
    !('itemsPeopleScope' in bot && bot.itemsPeopleScope)
  )
}

function PendingDecisionRow({
  first,
  count
}: {
  first: SharedTaskView
  count: number
}): React.JSX.Element {
  const t = useTranslate()
  const [unavailable, setUnavailable] = useState(false)

  const review = async (): Promise<void> => {
    // A chat-only mirror has no task of its own. The origin owns the pending question.
    const opened = await openSharedTask(first, 'origin').catch(() => false)
    setUnavailable(!opened)
  }

  return (
    <div className="shrink-0 px-3 pb-2 sm:px-4">
      <button
        type="button"
        className="mx-auto flex h-8 w-full max-w-(--chat-content-max-width) items-center gap-2 rounded-lg bg-agent-question/8 px-2.5 text-xs font-medium whitespace-nowrap text-agent-question-text hover:bg-agent-question/15 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        onClick={() => void review()}
      >
        <BotItemStatusGlyph status="needs_you" size="menu" />
        <span className="truncate" aria-live="polite">
          {t('sharedTask.decisionsNeeded', '{{count}} decisions needed', {
            count,
            defaultValue_one: '{{count}} decision needed'
          })}
        </span>
        <span className="ml-auto inline-flex shrink-0 items-center gap-0.5">
          {unavailable
            ? t('sharedTask.unavailable', 'Task unavailable')
            : t('sharedTask.review', 'Review')}
          <ChevronRight className="size-3.5" aria-hidden />
        </span>
      </button>
    </div>
  )
}

function ConnectorApprovalCard({ request }: { request: WriteApprovalRequest }): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [settled, setSettled] = useState<string | null>(null)
  const expired = request.status === 'expired' || settled === 'expired'

  const decide = async (approve: boolean): Promise<void> => {
    if (busy || settled || expired) {
      return
    }
    setBusy(true)
    try {
      const result = await decideSharedConnectorApproval(request.id, request.createdAt, approve)
      setSettled(result.status)
    } catch {
      setSettled('failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      data-connector-approval={request.id}
      className="my-1 flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-status-warning-background/60 px-2.5 py-2 text-xs"
    >
      <span className="shrink-0 rounded-full bg-agent-question/10 px-1.5 py-px text-2xs font-medium text-agent-question-text">
        {botItemOwnerActionLabel('decision', t)}
      </span>
      <div className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">
        <div className="font-medium text-foreground">{request.summary}</div>
        <div className="text-2xs text-muted-foreground">
          {request.connectorId} · {request.action}
          {request.accountId ? ` · ${request.accountId}` : ''}
        </div>
      </div>
      {expired ? (
        <span role="status" className="text-muted-foreground">
          {t('sharedTask.expired', 'Expired')}
        </span>
      ) : settled ? (
        <span role="status" className="text-muted-foreground">
          {settled === 'executed'
            ? t('sharedTask.approved', 'Approved')
            : settled === 'rejected'
              ? t('sharedTask.declined', 'Declined')
              : t('sharedTask.resolved', 'No longer pending')}
        </span>
      ) : (
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => void decide(false)}
          >
            {t('sharedTask.decline', 'Decline')}
          </Button>
          <Button type="button" size="xs" disabled={busy} onClick={() => void decide(true)}>
            {t('sharedTask.approveOnce', 'Approve once')}
          </Button>
        </div>
      )}
    </div>
  )
}

export function usePendingConnectorApprovals(bot?: Bot | null): WriteApprovalRequest[] {
  const { approvals } = useSharedTaskRequests()
  if (bot === null) {
    return []
  }
  if (bot && !isLocalOwnerUiBot(bot)) {
    return []
  }
  return approvals.filter((entry) => entry.status === 'pending' && (!bot || entry.botId === bot.id))
}

export function SharedTaskRequests(place: Place): React.JSX.Element | null {
  const base = useSharedTaskRequests()
  const writes = useLocalDecisionWrites()
  const chatViews = useSharedTaskViewsForChat(
    'sessionId' in place ? place.sessionId : null,
    'sessionId' in place ? (place.referencedNumbers ?? NO_NUMBERS) : NO_NUMBERS
  )

  if ('pendingFor' in place) {
    const visible = base.approvals.filter(
      (entry) =>
        entry.status === 'pending' && (!place.pendingFor || entry.botId === place.pendingFor)
    )
    if (visible.length === 0) {
      return null
    }
    return (
      <div className="space-y-1">
        {visible.map((request) => (
          <ConnectorApprovalCard key={request.id} request={request} />
        ))}
      </div>
    )
  }

  // Handoffs and chat references can point to the same question.
  const seen = new Set<string>()
  let first: SharedTaskView | undefined
  let count = 0
  for (const view of chatViews) {
    const matchesChat =
      view.mirror.chatId === place.sessionId || view.mirror.sessionId === place.sessionId
    const botKey = botRefKey({ hostId: 'local', id: view.origin.botId })
    if (place.anchored?.has(JSON.stringify([view.origin.botId, view.origin.uid]))) {
      continue
    }
    const ask = projectSharedQuestion(view, writes.get(botKey) ?? [])
    if (!matchesChat || !ask?.waiting) {
      continue
    }
    const key = JSON.stringify([botKey, view.origin.uid])
    if (!seen.has(key) && ask.lines.some((line) => !line.answered)) {
      seen.add(key)
      first ??= view
      count++
    }
  }
  return first ? (
    <PendingDecisionRow key={`${first.id}:${first.question?.event}`} first={first} count={count} />
  ) : null
}
