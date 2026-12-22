import { useLocalDecisionWrites } from './decision-writes'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type { ChatTask } from '../../../../../shared/bots/bot-chat-tasks'
import { botItemOwnerActionLabel } from '../../../../../shared/bots/bot-item-owner-action'
import type { BotItemStatusGlyphKind } from '../../../../../shared/bots/bot-item-status-glyphs'
import type { WriteApprovalRequest } from '../../../../../shared/context-adapters/types'
import { writeApprovalDetails } from '../../../../../shared/context-adapters/write-approval-details'
import { useBotOwnChatTree } from '../use-bot-chat-tree'
import { chatNeedsYouEntries, chatSharedAsks, type ChatNeedsYouEntry } from './chat-needs-you'
import { PendingDecisionPill } from './PendingDecisionPill'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import {
  decideSharedConnectorApproval,
  useSharedTaskRequests,
  useSharedTaskViewsForChat
} from './shared-task-requests-store'

type ChatPlace = {
  sessionId: string
  /** The chat's bot: its own items that wait on the owner join the other bots' asks. */
  bot?: Bot | null
  /** False where the chat runs on another computer: the other bots' asks are this computer's. */
  shared?: boolean
  referencedNumbers?: readonly number[]
}

type Place = ChatPlace | { pendingFor: string | null }

const SHOWN_DETAILS = 4
const NO_NUMBERS: readonly number[] = []
const NO_TASKS: readonly ChatTask[] = []
const NO_ASKS: readonly ChatNeedsYouEntry[] = []

export function isLocalOwnerUiBot(bot: Bot): boolean {
  return (
    bot.hostId === 'local' &&
    !bot.remoteBot &&
    !bot.shareViewer &&
    !bot.paused &&
    !('itemsPeopleScope' in bot && bot.itemsPeopleScope)
  )
}

function connectorApprovalStatus(
  status: string | null,
  t: Translate
): { glyph: BotItemStatusGlyphKind; label: string } {
  switch (status) {
    case null:
      return { glyph: 'needs_you', label: botItemOwnerActionLabel('decision', t) }
    case 'approved':
    case 'executed':
      return { glyph: 'done', label: t('sharedTask.approved', 'Approved') }
    case 'rejected':
      return { glyph: 'canceled', label: t('sharedTask.declined', 'Declined') }
    case 'failed':
      return { glyph: 'failed', label: t('sharedTask.approvalFailed', 'Approval failed') }
    case 'expired':
      return { glyph: 'stale', label: t('sharedTask.expired', 'Expired') }
    default:
      return { glyph: 'stale', label: t('sharedTask.resolved', 'No longer pending') }
  }
}

function ConnectorApprovalCard({ request }: { request: WriteApprovalRequest }): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [settled, setSettled] = useState<string | null>(null)
  const status = request.status === 'expired' ? 'expired' : settled
  const { glyph, label } = connectorApprovalStatus(status, t)
  // The account is on the line above.
  const details = writeApprovalDetails({ ...request, accountId: undefined }, t).slice(
    0,
    SHOWN_DETAILS
  )

  const decide = async (approve: boolean): Promise<void> => {
    if (busy || status !== null) {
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
      className="grid grid-cols-[1rem_minmax(0,1fr)] items-start gap-x-1.5 rounded-lg px-1.5 py-1.5 text-xs hover:bg-foreground/5 focus-within:bg-foreground/5"
    >
      <span className="mt-0.5 inline-flex size-4 items-center justify-center">
        <BotItemStatusGlyph status={glyph} label={label} />
      </span>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <div className="font-medium leading-4.5 text-foreground">{request.summary}</div>
        <div className="text-2xs leading-4 text-muted-foreground">
          {[request.requesterLabel, request.connectorId, request.accountId]
            .filter(Boolean)
            .join(' · ')}
        </div>
        {details.length > 0 ? (
          <dl className="mt-0.5 text-2xs leading-4">
            {details.map((detail) => (
              <div key={detail.field} className="flex gap-1.5">
                <dt className="shrink-0 text-muted-foreground">{detail.label}</dt>
                <dd className="line-clamp-3 min-w-0 text-foreground">{detail.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
      <span role="status" className="sr-only">
        {status === null ? null : label}
      </span>
      {status === null ? (
        <div className="col-start-2 mt-1 flex items-center justify-end gap-1">
          <Button
            type="button"
            size="xs"
            variant="ghost-muted"
            disabled={busy}
            onClick={() => void decide(false)}
          >
            {t('sharedTask.decline', 'Decline')}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={busy}
            onClick={() => void decide(true)}
          >
            {t('sharedTask.approveOnce', 'Approve once')}
          </Button>
        </div>
      ) : null}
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
  if ('pendingFor' in place) {
    return <ConnectorApprovals pendingFor={place.pendingFor} />
  }
  return place.shared === false ? (
    <ChatNeedsYou bot={place.bot ?? null} sessionId={place.sessionId} shared={NO_ASKS} />
  ) : (
    <ChatSharedAsks {...place} />
  )
}

function ConnectorApprovals({
  pendingFor
}: {
  pendingFor: string | null
}): React.JSX.Element | null {
  const base = useSharedTaskRequests()
  const visible = base.approvals.filter(
    (entry) => entry.status === 'pending' && (!pendingFor || entry.botId === pendingFor)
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

/** The other bots' asks waiting in this chat, read from this computer's host. */
function ChatSharedAsks({
  sessionId,
  bot,
  referencedNumbers
}: ChatPlace): React.JSX.Element | null {
  const writes = useLocalDecisionWrites()
  const views = useSharedTaskViewsForChat(sessionId, referencedNumbers ?? NO_NUMBERS)
  return (
    <ChatNeedsYou
      bot={bot ?? null}
      sessionId={sessionId}
      shared={chatSharedAsks(views, sessionId, writes)}
    />
  )
}

/** Everything the chat waits on the owner for, as one pill: its bot's own Needs you items (Decide,
 *  Verify, Ready for your acceptance) and the other bots' asks, each item once. */
function ChatNeedsYou({
  bot,
  sessionId,
  shared
}: {
  bot: Bot | null
  sessionId: string
  shared: readonly ChatNeedsYouEntry[]
}): React.JSX.Element | null {
  const { chats } = useBotOwnChatTree(bot)
  // A /clear moved the chat to a new session; its row keeps the first one's id.
  const chat = chats.find(
    (entry) => entry.chatId === sessionId || entry.liveSessionId === sessionId
  )
  const entries = chatNeedsYouEntries(bot, chat?.tasks ?? NO_TASKS, shared)
  return entries.length > 0 ? <PendingDecisionPill entries={entries} /> : null
}
