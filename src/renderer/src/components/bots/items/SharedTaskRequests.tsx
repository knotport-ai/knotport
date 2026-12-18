import { useLocalDecisionWrites } from './decision-writes'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type { ChatTask } from '../../../../../shared/bots/bot-chat-tasks'
import { botItemOwnerActionLabel } from '../../../../../shared/bots/bot-item-owner-action'
import type { WriteApprovalRequest } from '../../../../../shared/context-adapters/types'
import { useBotOwnChatTree } from '../use-bot-chat-tree'
import { chatNeedsYouEntries, chatSharedAsks, type ChatNeedsYouEntry } from './chat-needs-you'
import { PendingDecisionPill } from './PendingDecisionPill'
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
      className="my-1 flex flex-wrap items-center gap-2 rounded-lg bg-status-warning-background px-2.5 py-2 text-xs"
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
