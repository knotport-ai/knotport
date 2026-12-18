import { useDecisionWrites } from './decision-writes'
import { projectSharedQuestion } from '../../../../../shared/bots/bot-decision-state'
import { useContext } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { botItemOwnerActionLabel } from '../../../../../shared/bots/bot-item-owner-action'
import type {
  SharedTaskView,
  TaskQuestionSnapshot
} from '../../../../../shared/bots/shared-task-approval'
import { BotAvatar } from '../BotAvatar'
import { BotItemActivityCard, BotItemDirectory } from './BotItemActivityCard'
import { mirroredText, QuestionLineControls } from './QuestionLineControls'
import { SharedTaskLink } from './SharedTaskLink'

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

export function MirroredTaskCard({
  view,
  reciprocal
}: {
  view: SharedTaskView
  reciprocal: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const { origin } = view
  const peer = useContext(BotItemDirectory).get(origin.botId)
  const label = reciprocal
    ? t('sharedTask.relatedTask', 'Related task')
    : t('sharedTask.originalTask', 'Original task')
  const writes = useDecisionWrites({ id: origin.botId, hostId: 'local' })
  const ask = projectSharedQuestion(view, writes)
  if (!ask) {
    return null
  }
  const { words, attachments } = mirroredText(ask.context)
  // The verified local endpoint carries the face while the host catalog is still loading.
  const avatar = peer ?? {
    id: origin.botId,
    name: origin.name,
    hostId: 'local' as const,
    avatar: origin.avatar ?? null
  }
  return (
    <BotItemActivityCard
      tone={ask.waiting ? 'owner-action' : 'bot'}
      name={view.origin.name}
      tag={
        ask.lines.length && ask.lines.every((line) => line.answered) ? undefined : (
          <RequestStatusPill ask={ask} />
        )
      }
      at={ask.askedAt}
      avatar={<BotAvatar bot={avatar} className="size-5 text-2xs" />}
    >
      <div
        data-shared-question={ask.event}
        data-shared-origin-uid={view.origin.uid}
        className="space-y-2 text-sm [overflow-wrap:anywhere]"
      >
        <SharedTaskLink view={view} side="origin" labelPrefix={label} />
        {words ? (
          <p className="text-[13px] leading-5 whitespace-pre-line text-muted-foreground">{words}</p>
        ) : null}
        {attachments}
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
