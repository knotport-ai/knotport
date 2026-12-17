import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { botItemOwnerActionLabel } from '../../../../../shared/bots/bot-item-owner-action'
import type {
  SharedTaskView,
  TaskQuestionLine,
  TaskQuestionSnapshot
} from '../../../../../shared/bots/shared-task-approval'
import type { WriteApprovalRequest } from '../../../../../shared/context-adapters/types'
import { BotItemActivityCard, BotItemActorAvatar } from './BotItemActivityCard'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import { openSharedTask, SharedTaskLink } from './SharedTaskLink'
import {
  answerSharedTaskQuestion,
  decideSharedConnectorApproval,
  useSharedTaskRequests,
  useSharedTaskViewsForChat
} from './shared-task-requests-store'

type Place =
  | { sessionId: string; referencedNumbers?: readonly number[] }
  | { itemUid: string; bot: Bot }
  | { pendingFor: string | null }

const NO_NUMBERS: readonly number[] = []

function isLocalOwnerUiBot(bot: Bot): boolean {
  return (
    bot.hostId === 'local' &&
    !bot.remoteBot &&
    !bot.shareViewer &&
    !bot.paused &&
    !('itemsPeopleScope' in bot && bot.itemsPeopleScope)
  )
}

function QuestionLineControls({
  view,
  ask,
  lineIndex,
  line
}: {
  view: SharedTaskView
  ask: TaskQuestionSnapshot
  lineIndex: number
  line: TaskQuestionLine
}): React.JSX.Element {
  const t = useTranslate()
  const [text, setText] = useState('')
  const [picked, setPicked] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  const reply = [
    ...picked.map((index) => line.options[index]?.label ?? '').filter(Boolean),
    text.trim()
  ]
    .filter(Boolean)
    .join(', ')

  const submit = async (optionIndex?: number): Promise<void> => {
    if (busy || !ask.waiting || line.answered) {
      return
    }
    setBusy(true)
    setError(false)
    try {
      await answerSharedTaskQuestion({
        itemUid: view.origin.uid,
        event: ask.event,
        line: lineIndex,
        ...(optionIndex === undefined ? { text: reply } : { option: optionIndex })
      })
      setText('')
      setPicked([])
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="text-[13px] font-medium text-foreground [overflow-wrap:anywhere]">
        {ask.lines.length > 1 ? `${lineIndex + 1}. ${line.question}` : line.question}
      </div>
      {line.answered ? (
        <div role="status" className="text-xs text-muted-foreground">
          {line.answerText
            ? t('sharedTask.answeredWith', 'Answered · {{answer}}', { answer: line.answerText })
            : t('sharedTask.answered', 'Answered')}
        </div>
      ) : !ask.waiting ? (
        <div role="status" className="text-xs text-muted-foreground">
          {ask.ended === 'replaced'
            ? t('bots.items.ask.replacedByNewer', 'Replaced by a newer question')
            : t('sharedTask.resolved', 'No longer pending')}
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            if (reply) {
              void submit()
            }
          }}
        >
          {line.options.map((option, index) => (
            <Button
              key={option.label}
              type="button"
              variant={option.recommended && !line.multi ? 'default' : 'outline'}
              size="sm"
              title={option.detail}
              disabled={busy}
              aria-pressed={line.multi ? picked.includes(index) : undefined}
              onClick={() => {
                if (line.multi) {
                  setPicked((previous) =>
                    previous.includes(index)
                      ? previous.filter((entry) => entry !== index)
                      : [...previous, index]
                  )
                } else {
                  void submit(index)
                }
              }}
            >
              {option.label}
            </Button>
          ))}
          <input
            className="h-7 min-w-28 flex-1 rounded-md border border-border bg-background/80 px-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            aria-label={line.question}
            placeholder={t('sharedTask.replyPlaceholder', 'Reply…')}
            value={text}
            maxLength={4000}
            onChange={(event) => setText(event.target.value)}
            disabled={busy}
          />
          <Button type="submit" size="sm" disabled={busy || !reply || reply.length > 4000}>
            {t('sharedTask.reply', 'Reply')}
          </Button>
          {error ? (
            <span role="alert" className="w-full text-xs text-destructive">
              {t('sharedTask.checkTask', 'This request changed. Check the original task.')}
            </span>
          ) : null}
        </form>
      )}
    </div>
  )
}

function RequestStatusPill({ ask }: { ask: TaskQuestionSnapshot }): React.JSX.Element {
  const t = useTranslate()
  if (ask.waiting) {
    return (
      <span className="shrink-0 rounded-full bg-agent-question/10 px-1.5 py-px text-2xs font-medium text-agent-question-text">
        {ask.intent
          ? botItemOwnerActionLabel(ask.intent, t)
          : t('bots.items.status.needsYou', 'Needs you')}
      </span>
    )
  }
  const allAnswered = ask.lines.length > 0 && ask.lines.every((line) => line.answered)
  return (
    <span className="shrink-0 rounded-full bg-muted px-1.5 py-px text-2xs font-medium text-muted-foreground">
      {allAnswered
        ? t('sharedTask.answered', 'Answered')
        : ask.ended === 'replaced'
          ? t('sharedTask.replaced', 'Replaced')
          : t('sharedTask.resolved', 'No longer pending')}
    </span>
  )
}

function MirroredTaskCard({
  view,
  bot,
  reciprocal
}: {
  view: SharedTaskView
  bot: Bot
  reciprocal: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const label = reciprocal
    ? t('sharedTask.relatedTask', 'Related task')
    : t('sharedTask.originalTask', 'Original task')
  const ask = view.question
  if (!ask) {
    return (
      <div className="py-1">
        <SharedTaskLink view={view} side="origin" labelPrefix={label} />
      </div>
    )
  }
  return (
    <BotItemActivityCard
      tone={ask.waiting ? 'owner-action' : 'bot'}
      name={view.origin.name}
      tag={<RequestStatusPill ask={ask} />}
      at={ask.askedAt}
      avatar={
        <BotItemActorAvatar
          bot={bot}
          actor={{ kind: 'bot', botId: view.origin.botId }}
          name={view.origin.name}
        />
      }
    >
      <div
        data-shared-question={ask.event}
        data-shared-origin-uid={view.origin.uid}
        className="space-y-2 text-sm [overflow-wrap:anywhere]"
      >
        <SharedTaskLink view={view} side="origin" labelPrefix={label} />
        {ask.context ? (
          <p className="text-xs whitespace-pre-line text-muted-foreground">{ask.context}</p>
        ) : null}
        {ask.lines.map((line, lineIndex) => (
          <QuestionLineControls
            key={`${ask.event}:${lineIndex}`}
            view={view}
            ask={ask}
            lineIndex={lineIndex}
            line={line}
          />
        ))}
      </div>
    </BotItemActivityCard>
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
  const t = useTranslate()
  const base = useSharedTaskRequests()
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

  if ('itemUid' in place) {
    if (!isLocalOwnerUiBot(place.bot)) {
      return null
    }
    const mirroredHere = base.tasks.filter(
      (view) => view.mirror.uid === place.itemUid && view.mirror.botId === place.bot.id
    )
    const mirroredElsewhere = base.tasks.filter(
      (view) =>
        view.origin.uid === place.itemUid &&
        view.origin.botId === place.bot.id &&
        Boolean(view.mirror.uid)
    )
    // Keep the incoming question and its controls even when the same pair also links back.
    const incoming = new Set(mirroredHere.map((view) => view.origin.uid))
    const outgoing = new Set(mirroredElsewhere.map((view) => view.mirror.uid))
    if (mirroredHere.length === 0 && mirroredElsewhere.length === 0) {
      return null
    }
    return (
      <>
        {mirroredElsewhere
          .filter((view) => !incoming.has(view.mirror.uid))
          .map((view) => (
            <div key={`back:${view.id}`} className="py-1">
              <SharedTaskLink
                view={view}
                side="mirror"
                labelPrefix={t('sharedTask.mirroredIn', 'Mirrored in')}
              />
            </div>
          ))}
        {mirroredHere.map((view) => (
          <MirroredTaskCard
            key={view.id}
            view={view}
            bot={place.bot}
            reciprocal={outgoing.has(view.origin.uid)}
          />
        ))}
      </>
    )
  }

  // Handoffs and chat references can point to the same question.
  const seen = new Set<string>()
  let first: SharedTaskView | undefined
  let count = 0
  for (const view of chatViews) {
    const matchesChat =
      view.mirror.chatId === place.sessionId || view.mirror.sessionId === place.sessionId
    const ask = view.question
    if (!matchesChat || !ask?.waiting) {
      continue
    }
    const key = `${view.origin.uid}:${ask.event}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    for (const line of ask.lines) {
      if (!line.answered) {
        first ??= view
        count++
      }
    }
  }
  return first ? (
    <PendingDecisionRow key={`${first.id}:${first.question?.event}`} first={first} count={count} />
  ) : null
}
